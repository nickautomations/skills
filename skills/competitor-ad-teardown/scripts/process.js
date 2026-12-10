#!/usr/bin/env node
"use strict";
/*
 * process.js — everything between the raw rows and the deliverables.
 *
 *   node scripts/process.js build  <domain> [--brand "<name>"] [--also "Name A,Name B"]
 *   node scripts/process.js render <domain>
 *
 * Shared flag: --dir <folder>
 *
 * build   locks the ad rows to the pinned Actor's output, keeps the ads that
 *         belong to the competitor, folds repeats into creatives and writes
 *         work/ads.json for the model to read.
 * render  checks work/judgments.json against that digest, locks the landing
 *         page rows when they exist, and writes teardown.html and ads.csv.
 *
 * Exit codes: 2 usage, 5 no rows, 6 schema or judgments.
 */

const crypto = require("crypto");
const fs = require("fs");
const apify = require("./lib/apify.js");
const kit = require("./lib/kit.js");
const { ACTORS, PLATFORMS, PLATFORM_LABEL, hostOf, parseDomain, brandOf, nameKey, isOwnAd, latestReport, paths } = require("./lib/playbook.js");
const { EXIT, ScriptError } = apify;
const { escapeHtml, plural, clip, percent, day } = kit;

const USAGE =
  "Usage:\n" +
  '  node scripts/process.js build  <domain> [--brand "<name>"] [--also "Name A,Name B"] [--dir <folder>]\n' +
  "  node scripts/process.js render <domain> [--dir <folder>]";

// --- The schema lock ---------------------------------------------------------
// Every field the ad Actor writes, with the type it writes it as.

const AD_SHAPE = {
  platform: kit.oneOf(...PLATFORMS),
  adId: kit.isText,
  advertiserId: kit.isText,
  advertiserName: kit.isText,
  format: kit.isString,
  headline: kit.isText,
  body: kit.isText,
  ctaText: kit.isText,
  landingUrls: kit.isTextList,
  imageUrls: kit.isTextList,
  videoUrls: kit.isTextList,
  thumbnailUrl: kit.isText,
  isActive: kit.isFlag,
  firstShownDate: kit.isText,
  lastShownDate: kit.isText,
  daysActive: kit.isCount,
  libraryUrl: kit.isText,
  query: kit.isString,
  extras: kit.isObject,
  scrapedAt: kit.isString,
};

const STACK_SHAPE = {
  website: kit.isString,
  domain: kit.isString,
  status: kit.oneOf("OK", "FAILED"),
  technologies: (v) => Array.isArray(v) && v.every((t) => kit.isObject(t) && kit.isString(t.name) && kit.isTextList(t.categories)),
  technologyNames: kit.isTextList,
  categories: kit.isTextList,
  pagesScanned: kit.isNumber,
  error: kit.isText,
  scrapedAt: kit.isString,
};

function loadAds(p, brandFlag, domain) {
  const rows = kit.readArray(p.adsRaw, `Fetch the ads first: node scripts/fetch.js ads ${domain}`);
  const runs = kit.lockManifest(p.adsRun, ACTORS.ads);
  // Every name the fetches searched for; a retry may have used the company's other name.
  const searched = runs.flatMap((run) => (run.input && Array.isArray(run.input.queries) ? run.input.queries : []));
  const brand = String(brandFlag || searched[0] || brandOf(domain)).trim();
  if (rows.length === 0) {
    throw new ScriptError(EXIT.EMPTY, `NO_ROWS: ${p.adsRaw} holds no ads. No live ads were found that mention "${brand}".`);
  }
  const names = new Set([brand].concat(searched).map(nameKey));
  kit.lockRows(rows, AD_SHAPE, p.adsRaw, ACTORS.ads, (row, label) =>
    names.has(nameKey(row.query)) ? [] : [`${label}: these ads were searched for "${row.query}", not "${brand}"`]
  );
  const report = runs.some((run) => Array.isArray(run.platforms))
    ? PLATFORMS.map((platform) => latestReport(runs, platform)).filter((r) => !r.unknown)
    : null;
  return { rows, brand, searched: [...new Set(searched.filter((name) => nameKey(name) !== nameKey(brand)))], report };
}

// --- From rows to creatives ----------------------------------------------------

const MS_PER_DAY = 86400000;

function daysRunning(row) {
  if (Number.isFinite(row.daysActive)) return row.daysActive;
  const from = Date.parse(row.firstShownDate || "");
  const to = Date.parse(row.scrapedAt || "");
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? Math.floor((to - from) / MS_PER_DAY) : null;
}

// "SEE_DETAILS" -> "See details". The ad library's own button type is language-neutral;
// the button text is localised to wherever the library was read from, so it comes second.
function ctaOf(row) {
  const type = typeof row.extras.ctaType === "string" ? row.extras.ctaType : "";
  if (type) return type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, " ");
  return row.ctaText || null;
}

// The page an ad sends people to, without tracking parameters.
function landingOf(row) {
  for (const url of row.landingUrls) {
    try {
      const parsed = new URL(url);
      if (/^https?:$/.test(parsed.protocol)) return `${parsed.origin}${parsed.pathname}`;
    } catch (_) {
      /* try the next one */
    }
  }
  return null;
}

// A creative's id comes from what makes it that creative (its library and its words), so
// it keeps the id when a later fetch adds ads, and judgments written for it stay attached.
function withId(taken) {
  return ({ key, ...creative }) => {
    const hash = crypto.createHash("sha256").update(key).digest("hex");
    let length = 7;
    while (taken.has(hash.slice(0, length))) length += 1;
    taken.add(hash.slice(0, length));
    return { id: `c${hash.slice(0, length)}`, ...creative };
  };
}

function analyse(rows, { domain, brand, also, report }) {
  const own = rows.filter((row) => isOwnAd(row, brand, domain, also));

  // Ads with the same words on the same platform are one creative shown in several variants.
  // An ad library that gives no words (Google) groups by format and landing page instead.
  // An ad with neither is known by its library id, and with no id by its advertiser and first
  // day shown: ads alike in all of those look the same in the digest, so they share a creative.
  const groups = new Map();
  own.forEach((row) => {
    const words = `${nameKey(row.headline)}|${nameKey(row.body)}`;
    const bare = row.adId ? `ad ${row.adId}` : `shown ${day(row.firstShownDate) || "?"} by ${nameKey(row.advertiserName)}`;
    const key = `${row.platform}|${words === "|" ? `${row.format}|${landingOf(row) || bare}` : words}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  const creatives = [...groups.entries()]
    .map(([key, members]) => {
      const lead = members.reduce((best, row) => ((daysRunning(row) ?? -1) > (daysRunning(best) ?? -1) ? row : best), members[0]);
      const landingUrl = members.map(landingOf).find(Boolean) || null;
      return {
        platform: lead.platform,
        format: lead.format,
        headline: lead.headline ? clip(lead.headline, 200) : null,
        body: clip(lead.body, 700),
        cta: ctaOf(lead),
        landingUrl,
        landingHost: landingUrl ? hostOf(landingUrl) : null,
        firstShown: day(lead.firstShownDate) || null,
        daysRunning: daysRunning(lead),
        variants: members.length,
        advertiser: lead.advertiserName,
        libraryUrl: lead.libraryUrl,
        adIds: members.map((row) => row.adId),
        members,
        key,
      };
    })
    .sort((a, b) => (b.daysRunning ?? -1) - (a.daysRunning ?? -1) || b.variants - a.variants || String(a.adIds[0]).localeCompare(String(b.adIds[0])))
    .map(withId(new Set()));

  // Rows are matched to their creative by identity: an ad library may leave adId empty.
  const creativeOfAd = new Map();
  for (const creative of creatives) {
    for (const row of creative.members) creativeOfAd.set(row, creative.id);
    delete creative.members;
  }

  // One line per ad library searched: what it holds, or why it holds nothing.
  const searched = report ? report.map((r) => r.platform) : PLATFORMS.filter((p) => rows.some((row) => row.platform === p));
  const platforms = searched.map((platform) => {
    const found = rows.filter((row) => row.platform === platform).length;
    const mine = own.filter((row) => row.platform === platform);
    const reported = report ? report.find((r) => r.platform === platform) : null;
    const errors = reported ? reported.errors : [];
    let status = "no_ads";
    if (mine.length) status = "ok";
    else if (errors.length) status = "unavailable";
    else if (found) status = "not_matched";
    else if (reported && reported.nameNotFound) status = "name_not_found";
    const formats = {};
    for (const row of mine) formats[row.format] = (formats[row.format] || 0) + 1;
    return {
      platform,
      status,
      ads: mine.length,
      creatives: creatives.filter((c) => c.platform === platform).length,
      formats,
      found,
      totalAvailable: reported ? reported.totalAvailable : null,
      note: errors[0] || null,
    };
  });

  // Advertisers that mention the brand without being it: comparison pages, resellers, rivals.
  const byName = new Map();
  for (const row of rows) {
    if (own.includes(row)) continue;
    const name = row.advertiserName || "Unnamed advertiser";
    const entry = byName.get(name) || { advertiser: name, ads: 0, platforms: new Set() };
    entry.ads += 1;
    entry.platforms.add(row.platform);
    byName.set(name, entry);
  }
  const others = [...byName.values()]
    .map((entry) => ({ advertiser: entry.advertiser, ads: entry.ads, platforms: [...entry.platforms] }))
    .sort((a, b) => b.ads - a.ads || a.advertiser.localeCompare(b.advertiser));

  // The competitor's homepage first, then each site its ads send people to, busiest first.
  const sites = new Map();
  for (const row of own) {
    const url = landingOf(row);
    const host = url ? hostOf(url) : null;
    if (!host) continue;
    const entry = sites.get(host) || { host, ads: 0, urls: new Map() };
    entry.ads += 1;
    entry.urls.set(url, (entry.urls.get(url) || 0) + 1);
    sites.set(host, entry);
  }
  const home = sites.get(domain);
  const landingPages = [{ url: `https://${domain}/`, host: domain, ads: home ? home.ads : 0, homepage: true }].concat(
    [...sites.values()]
      .filter((entry) => entry.host !== domain)
      .sort((a, b) => b.ads - a.ads || a.host.localeCompare(b.host))
      .map((entry) => ({
        url: [...entry.urls.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0],
        host: entry.host,
        ads: entry.ads,
        homepage: false,
      }))
  );

  const formats = {};
  for (const row of own) formats[row.format] = (formats[row.format] || 0) + 1;
  const runs = creatives.map((c) => c.daysRunning).filter((n) => n !== null);

  const digest = {
    domain,
    brand,
    also,
    collectedOn: day(rows.map((row) => row.scrapedAt).sort().pop()),
    totals: {
      adsMentioningBrand: rows.length,
      ownAds: own.length,
      creatives: creatives.length,
      librariesWithAds: platforms.filter((p) => p.status === "ok").length,
      librariesSearched: platforms.length,
      longestRunningDays: runs.length ? Math.max(...runs) : null,
      formats,
    },
    platforms,
    creatives,
    others: others.slice(0, 15),
    otherAdvertisers: others.length,
    landingPages,
  };

  const ads = own.map((row) => ({ row, creativeId: creativeOfAd.get(row) }));
  return { digest, ads, others };
}

// --- build -------------------------------------------------------------------

function alsoFlag(value) {
  return value === undefined ? [] : String(value).split(",").map((s) => s.trim()).filter(Boolean);
}

function build(domain, flags) {
  const p = paths(domain, flags.dir);
  const { rows, brand, searched, report } = loadAds(p, flags.brand, domain);
  // A rebuild (after --retry) keeps the names an earlier build confirmed, unless --also names them afresh.
  const kept = flags.also === undefined && fs.existsSync(p.digest) ? apify.readJson(p.digest).also : null;
  const named = Array.isArray(kept) ? kept.filter((name) => typeof name === "string" && nameKey(name) !== nameKey(brand) && !searched.includes(name)) : alsoFlag(flags.also);
  const also = [...new Set(named.concat(searched))];
  if (Array.isArray(kept) && named.length) console.log(`Also counting ${named.map((n) => `"${n}"`).join(", ")} as the competitor, as the last build did. Pass --also to change that.`);
  const { digest, others } = analyse(rows, { domain, brand, also, report });

  console.log(`Schema lock passed: ${plural(rows.length, "ad", "ads")} from ${ACTORS.ads.name}.`);

  if (digest.totals.ownAds === 0) {
    throw new ScriptError(
      EXIT.EMPTY,
      `NO_ROWS: ${plural(rows.length, "ad mentions", "ads mention")} "${brand}", and none of them come from ${brand} or lead to ${domain}.\n` +
        `Advertisers found: ${others.slice(0, 10).map((o) => `${o.advertiser} (${o.ads})`).join(", ")}.\n` +
        `If one of these is the competitor under another name, run build again with --also "<that name>". Otherwise ${domain} has no live ads in the libraries searched.`
    );
  }

  apify.writeJson(p.digest, digest);
  const t = digest.totals;
  console.log(`${plural(t.ownAds, "ad", "ads")} from ${brand} in ${plural(t.creatives, "creative", "creatives")}, across ${t.librariesWithAds} of ${plural(t.librariesSearched, "ad library", "ad libraries")}.`);
  for (const platform of digest.platforms) {
    if (platform.status === "unavailable") console.log(`${PLATFORM_LABEL[platform.platform]}: could not be searched this run.`);
    if (platform.status === "name_not_found") console.log(`${PLATFORM_LABEL[platform.platform]}: lists no advertiser named "${brand}".`);
    if (platform.status === "not_matched") console.log(`${PLATFORM_LABEL[platform.platform]}: ${plural(platform.found, "ad mentions", "ads mention")} the brand, none from ${brand}.`);
  }
  if (digest.otherAdvertisers) {
    console.log(`${plural(digest.otherAdvertisers, "other advertiser also mentions", "other advertisers also mention")} "${brand}": ${others.slice(0, 5).map((o) => `${o.advertiser} (${o.ads})`).join(", ")}.`);
  }
  console.log(`${plural(digest.landingPages.length, "landing site", "landing sites")} to scan. Digest -> ${p.digest}`);
}

// --- judgments -----------------------------------------------------------------

const within = (max) => (v) => kit.isString(v) && v.trim().length > 0 && v.length <= max;

function checkJudgments(judgments, digest, file) {
  const errors = [];
  if (!within(400)(judgments.positioning)) errors.push('"positioning": one or two sentences, at most 400 characters');

  const angles = Array.isArray(judgments.angles) ? judgments.angles : [];
  const list = Array.isArray(judgments.creatives) ? judgments.creatives : [];
  // Ads that argue nothing (logos, hiring) leave no angle to name.
  const noArgument = list.length > 0 && list.every((entry) => kit.isObject(entry) && entry.angle === null);
  if (angles.length > 6 || (angles.length < 1 && !noArgument)) {
    errors.push('"angles": between 1 and 6 angles, or none when every creative has "angle": null');
  }
  const angleIds = new Set();
  angles.forEach((angle, i) => {
    const label = `angles[${i}]`;
    if (!kit.isObject(angle)) return errors.push(`${label}: not an object`);
    if (!within(40)(angle.id)) errors.push(`${label}: "id" is a short string`);
    else if (angleIds.has(angle.id)) errors.push(`${label}: id "${angle.id}" is used twice`);
    else angleIds.add(angle.id);
    if (!within(60)(angle.label)) errors.push(`${label}: "label" at most 60 characters`);
    if (!within(320)(angle.summary)) errors.push(`${label}: "summary" at most 320 characters`);
    for (const field of ["hook", "offer", "audience"]) {
      if (!within(220)(angle[field])) errors.push(`${label}: "${field}" at most 220 characters`);
    }
  });

  const known = new Map(digest.creatives.map((c) => [c.id, c]));
  const placed = new Map();
  if (!Array.isArray(judgments.creatives)) errors.push('"creatives": a list with one entry per creative in the digest');
  list.forEach((entry, i) => {
    const label = `creatives[${i}]`;
    if (!kit.isObject(entry) || !kit.isString(entry.id)) return errors.push(`${label}: needs an "id"`);
    if (!known.has(entry.id)) return errors.push(`${label}: "${entry.id}" is not a creative in the digest`);
    if (placed.has(entry.id)) return errors.push(`${label}: "${entry.id}" is listed twice`);
    if (entry.angle !== null && !angleIds.has(entry.angle)) return errors.push(`${label}: angle "${entry.angle}" is not one of the angles`);
    placed.set(entry.id, entry.angle);
  });
  for (const id of known.keys()) if (!placed.has(id)) errors.push(`creatives: "${id}" has no entry`);
  for (const id of angleIds) if (![...placed.values()].includes(id)) errors.push(`angles: "${id}" has no creative assigned to it`);

  const takeaways = Array.isArray(judgments.takeaways) ? judgments.takeaways : [];
  if (takeaways.length < 2 || takeaways.length > 5 || !takeaways.every(within(320))) {
    errors.push('"takeaways": 2 to 5 strings, each at most 320 characters');
  }

  if (errors.length) throw kit.judgmentsError(file, errors);
  return { angles, placed, takeaways };
}

// --- render ------------------------------------------------------------------

const label = (platform) => PLATFORM_LABEL[platform] || platform;
const running = (days) => (days === null ? "start date not shown" : `running ${plural(days, "day", "days")}`);
const STATUS_TEXT = {
  ok: "Advertising here",
  no_ads: "No live ads found",
  not_matched: "Mentioned by others only",
  name_not_found: "No advertiser under this name",
  unavailable: "Could not be searched",
};

function formatList(formats) {
  return Object.entries(formats)
    .sort((a, b) => b[1] - a[1])
    .map(([format, n]) => `${n} ${format}`)
    .join(", ");
}

function libraryLink(creative, text) {
  const href = kit.safeHref(creative.libraryUrl);
  return href ? `<a href="${href}" rel="noopener noreferrer">${escapeHtml(text)}</a>` : "";
}

function stackOf(page, stackRows) {
  if (!stackRows) return "Not scanned";
  const row = stackRows.find((r) => hostOf(r.website) === page.host || r.domain === page.host);
  if (!row) return "Not scanned";
  if (row.status !== "OK") return "Could not be read";
  if (!row.technologies.length) return "Nothing recognised";
  const byCategory = new Map();
  for (const tech of row.technologies) {
    const category = tech.categories[0] || "Other";
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category).push(tech.name);
  }
  return [...byCategory.entries()].map(([category, names]) => `<small>${escapeHtml(category)}</small>${escapeHtml(names.join(", "))}`).join("");
}

function teardownHtml(digest, verdict, stackRows) {
  const t = digest.totals;
  const angleOf = (creative) => verdict.placed.get(creative.id);
  const angleLabel = new Map(verdict.angles.map((a) => [a.id, a.label]));

  const head = `
    <p class="eyebrow">Competitor ad teardown</p>
    <h1>${escapeHtml(digest.domain)}</h1>
    <p class="lede">${escapeHtml(verdict.positioning)}</p>
    <div class="stats">
      ${kit.stat(t.ownAds, "live ads found")}
      ${kit.stat(t.creatives, "distinct creatives")}
      ${kit.stat(`${t.librariesWithAds} of ${t.librariesSearched}`, "ad libraries with ads")}
      ${kit.stat(t.longestRunningDays === null ? "n/a" : t.longestRunningDays, "days, longest-running ad")}
    </div>`;

  const angles = verdict.angles
    .map((angle) => {
      const members = digest.creatives.filter((c) => angleOf(c) === angle.id);
      const ads = members.reduce((sum, c) => sum + c.variants, 0);
      const share = percent(ads, t.ownAds);
      const example = members[0];
      return { angle, members, ads, share, example };
    })
    .sort((a, b) => b.ads - a.ads)
    .map(
      ({ angle, members, ads, share, example }) => `
    <div class="seg">
      <div class="seg-top"><h3>${escapeHtml(angle.label)}</h3><span>${plural(ads, "ad", "ads")} · ${plural(members.length, "creative", "creatives")} · ${share}%</span></div>
      <div class="bar"><i style="width:${share}%"></i></div>
      <p>${escapeHtml(angle.summary)}</p>
      <dl class="facts">
        <dt>Hook</dt><dd>${escapeHtml(angle.hook)}</dd>
        <dt>Offer</dt><dd>${escapeHtml(angle.offer)}</dd>
        <dt>Aimed at</dt><dd>${escapeHtml(angle.audience)}</dd>
      </dl>
      <blockquote>
        <p>${escapeHtml(clip([example.headline, example.body].filter(Boolean).join(" — "), 260))}</p>
        <footer>${escapeHtml(label(example.platform))} · ${escapeHtml(example.format)} · ${running(example.daysRunning)} ${libraryLink(example, "View the ad")}</footer>
      </blockquote>
    </div>`
    )
    .join("");
  const unplaced = digest.creatives.filter((c) => angleOf(c) === null).length;

  const platformRows = digest.platforms
    .map(
      (p) => `
        <tr>
          <td>${escapeHtml(label(p.platform))}</td>
          <td><span class="pill${p.status === "ok" ? " pill-strong" : ""}">${STATUS_TEXT[p.status]}</span></td>
          <td class="num">${p.ads}</td>
          <td class="num">${p.creatives}</td>
          <td>${escapeHtml(formatList(p.formats)) || "—"}</td>
        </tr>`
    )
    .join("");
  const unavailable = digest.platforms.filter((p) => p.status === "unavailable").map((p) => label(p.platform));
  const others = digest.otherAdvertisers
    ? `<p class="note">${plural(digest.otherAdvertisers, "other advertiser mentions", "other advertisers mention")} “${escapeHtml(digest.brand)}” in their own ads: ${escapeHtml(
        digest.others.slice(0, 6).map((o) => `${o.advertiser} (${o.ads})`).join(", ")
      )}${digest.otherAdvertisers > 6 ? ", and more" : ""}. They are left out of the counts above.</p>`
    : "";

  const longest = digest.creatives
    .slice(0, 8)
    .map(
      (c) => `
        <tr>
          <td>${escapeHtml(clip(c.headline || c.body, 110))}<small>${escapeHtml(angleLabel.get(angleOf(c)) || "No clear angle")}</small></td>
          <td>${escapeHtml(label(c.platform))}<small>${escapeHtml(c.format)}</small></td>
          <td class="num">${c.daysRunning === null ? "—" : plural(c.daysRunning, "day", "days")}</td>
          <td>${escapeHtml(c.cta || "—")}</td>
          <td>${libraryLink(c, "View")}</td>
        </tr>`
    )
    .join("");

  const pages = digest.landingPages
    .map((page) => {
      const href = kit.safeHref(page.url);
      const shown = escapeHtml(page.url.replace(/^https?:\/\//, "").replace(/\/$/, ""));
      return `
        <tr>
          <td>${href ? `<a href="${href}" rel="noopener noreferrer">${shown}</a>` : shown}<small>${page.homepage ? "Homepage" : "Ad landing page"}</small></td>
          <td class="num">${page.ads}</td>
          <td>${stackOf(page, stackRows)}</td>
        </tr>`;
    })
    .join("");

  const sheets = [
    head,
    `
    <h2>The angles they are running</h2>${angles || '<p class="note">No creative here makes an argument for buying, so there are no angles to compare. The sections below still show where the ads run and where they lead.</p>'}
    ${angles && unplaced ? `<p class="note">${plural(unplaced, "creative fits", "creatives fit")} no clear angle and ${unplaced === 1 ? "is" : "are"} left out of the shares above.</p>` : ""}`,
    `
    <h2>Where they advertise</h2>
    <div class="scroll"><table>
      <thead><tr><th>Ad library</th><th>Status</th><th>Ads</th><th>Creatives</th><th>Formats</th></tr></thead>
      <tbody>${platformRows}
      </tbody>
    </table></div>
    ${unavailable.length ? `<p class="note">${escapeHtml(unavailable.join(" and "))} could not be searched on this run, which says nothing about whether they advertise there. Run the teardown again later to fill it in.</p>` : ""}
    ${others}`,
    `
    <h2>Their longest-running ads</h2>
    <div class="scroll"><table>
      <thead><tr><th>Ad</th><th>Where</th><th>Running</th><th>Button</th><th></th></tr></thead>
      <tbody>${longest}
      </tbody>
    </table></div>
    <p class="note">An ad that stays live for months is usually one that keeps paying for itself. Libraries that publish no start date show a dash.</p>`,
    `
    <h2>Where the ads send people</h2>
    <div class="scroll"><table>
      <thead><tr><th>Page</th><th>Ads</th><th>Built with</th></tr></thead>
      <tbody>${pages}
      </tbody>
    </table></div>`,
    `
    <h2>What to take from this</h2>
    <ul>${verdict.takeaways.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`,
  ];

  return kit.sheetPage({
    title: `Ad teardown: ${digest.domain}`,
    sheets,
    foot: `Built from ${plural(t.ownAds, "live ad", "live ads")} collected on ${escapeHtml(digest.collectedOn)}. Ad libraries show what is running, not what it costs or earns.`,
  });
}

function render(domain, flags) {
  const p = paths(domain, flags.dir);
  if (!fs.existsSync(p.digest)) {
    throw new ScriptError(EXIT.USAGE, `${p.digest} is missing. Run "node scripts/process.js build ${domain}" first.`);
  }
  const saved = apify.readJson(p.digest);
  // Recomputed from the locked rows, so the deliverables never rest on an edited digest.
  const { rows, report } = loadAds(p, saved.brand, domain);
  const { digest, ads } = analyse(rows, { domain, brand: saved.brand, also: Array.isArray(saved.also) ? saved.also : [], report });

  // Judgments are written against the digest on disk, so it has to describe the rows on disk.
  const built = (Array.isArray(saved.creatives) ? saved.creatives : []).map((c) => c && c.id);
  if (built.length !== digest.creatives.length || digest.creatives.some((c) => !built.includes(c.id))) {
    throw new ScriptError(
      EXIT.USAGE,
      `The saved ads changed after ${p.digest} was built. Run "node scripts/process.js build ${domain}" again, read the new digest, and bring ${p.judgments} in line with it.`
    );
  }

  const verdict = checkJudgments(kit.readJudgments(p.judgments, p.digest), digest, p.judgments);

  let stackRows = null;
  if (fs.existsSync(p.stackRaw)) {
    stackRows = kit.readArray(p.stackRaw, "");
    kit.lockManifest(p.stackRun, ACTORS.stack);
    kit.lockRows(stackRows, STACK_SHAPE, p.stackRaw, ACTORS.stack);
  }

  fs.writeFileSync(p.teardown, teardownHtml(digest, verdict, stackRows), "utf8");

  const angleLabel = new Map(verdict.angles.map((a) => [a.id, a.label]));
  kit.writeCsv(
    p.csv,
    ["creative_id", "angle", "platform", "format", "headline", "body", "button", "landing_url", "first_shown", "days_running", "active", "library_url", "ad_id", "advertiser"],
    ads.map(({ row, creativeId }) => [
      creativeId,
      angleLabel.get(verdict.placed.get(creativeId)) || "",
      label(row.platform),
      row.format,
      row.headline,
      clip(row.body, 2000),
      ctaOf(row),
      landingOf(row),
      day(row.firstShownDate),
      daysRunning(row),
      row.isActive === null ? "" : row.isActive ? "yes" : "no",
      row.libraryUrl,
      row.adId,
      row.advertiserName,
    ])
  );

  console.log(`Teardown -> ${p.teardown}`);
  console.log(`Ads      -> ${p.csv} (${plural(ads.length, "row", "rows")})`);
  if (!stackRows) console.log("Landing pages were not scanned, so the teardown shows them without their technology.");
}

// --- main --------------------------------------------------------------------

async function main() {
  const { flags, positional } = apify.parseArgs(process.argv.slice(2), ["help"]);
  const [command, target] = positional;
  if (flags.help || !command) {
    console.log(USAGE);
    if (!flags.help) process.exit(EXIT.USAGE);
    return;
  }
  const domain = parseDomain(target);
  if (command === "build") return build(domain, flags);
  if (command === "render") return render(domain, flags);
  throw new ScriptError(EXIT.USAGE, `Unknown command "${command}".\n${USAGE}`);
}

apify.run(main);
