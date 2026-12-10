#!/usr/bin/env node
"use strict";
/*
 * fetch.js — the only place this skill talks to Apify.
 *
 *   node scripts/fetch.js ads   <domain> [--brand "<name>"] [--limit 50] [--platforms meta,google,linkedin,tiktok] [--retry]
 *   node scripts/fetch.js stack <domain> [--sites 6]
 *
 * `ads --retry` searches again only the ad libraries that could not be searched
 * last time and adds what it finds to the rows already saved. It merges, so it
 * has no --print-input form.
 *
 * Shared flags: --dir <folder>  --force  --print-input
 *
 * The two Actors are pinned by ID in lib/playbook.js. The only thing a caller
 * chooses is the competitor and the caps. `--print-input` prints the pinned
 * Actor ID, the exact input and the spend ceiling instead of running, for agents that call Apify
 * through their own connection.
 *
 * Exit codes: 2 usage, 3 no credentials, 4 run failed, 5 no rows, 6 schema.
 */

const fs = require("fs");
const apify = require("./lib/apify.js");
const { ACTORS, PLATFORMS, PLATFORM_LABEL, parseDomain, brandOf, latestReport, paths, hostOf } = require("./lib/playbook.js");
const { EXIT, ScriptError } = apify;

// Listed prices, used for the estimate and the platform spend cap.
// start: the ad Actor's start fee, $0.00005 per GB of its 4 GB of memory.
const PRICE = { ad: 0.0015, search: 0.02, start: 0.0002, site: 0.002 };

const USAGE =
  "Usage:\n" +
  '  node scripts/fetch.js ads   <domain> [--brand "<name>"] [--limit 50] [--platforms meta,google,linkedin,tiktok] [--retry] [--dir <folder>] [--force] [--print-input]\n' +
  "  node scripts/fetch.js stack <domain> [--sites 6] [--dir <folder>] [--force] [--print-input]";

const usd = (n) => `$${n.toFixed(2)}`;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function printInput(actor, input, cap, saveTo) {
  console.log(JSON.stringify({ actorId: actor.id, actorName: actor.name, input, maxTotalChargeUsd: cap, saveRowsTo: saveTo }, null, 2));
}

function platformsFlag(value) {
  if (value === undefined) return PLATFORMS;
  const wanted = String(value).toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = wanted.filter((p) => !PLATFORMS.includes(p));
  if (!wanted.length || unknown.length) {
    throw new ScriptError(EXIT.USAGE, `--platforms takes a comma-separated list from: ${PLATFORMS.join(", ")}.`);
  }
  return PLATFORMS.filter((p) => wanted.includes(p));
}

// What the Actor reported per ad library, kept small: it tells "no ads" from "could not look".
function platformReport(output, platforms) {
  const reported = output && output.platforms && typeof output.platforms === "object" ? output.platforms : {};
  return platforms.map((platform) => {
    // No entry means the run's report could not be read, which says nothing about the library.
    const known = Boolean(reported[platform]);
    const entry = reported[platform] || {};
    const errors = (Array.isArray(entry.errors) ? entry.errors : []).map((e) => (e && e.error) || e);
    if (entry.error) errors.push(entry.error); // the whole library failed, not one search
    const searches = entry.queries && typeof entry.queries === "object" ? Object.values(entry.queries) : [];
    const advertisers = searches.flatMap((q) => (Array.isArray(q.advertisers) ? q.advertisers : []));
    return {
      platform,
      adsFound: Number.isFinite(entry.adsFound) ? entry.adsFound : null,
      totalAvailable: searches.map((q) => q.totalAvailable).find((n) => Number.isFinite(n)) ?? null,
      errors: errors.map((e) => String(e).slice(0, 240)),
      // The library knows the name only as a website, so it has no advertiser to list ads for.
      nameNotFound: known && errors.length === 0 && !advertisers.some((a) => a && !(a.extras && a.extras.isWebsiteSuggestion === true)),
    };
  });
}

// --- ads -------------------------------------------------------------------
async function fetchAds(domain, flags) {
  const p = paths(domain, flags.dir);
  const saved = fs.existsSync(p.adsRaw) && fs.existsSync(p.adsRun) ? [].concat(apify.readJson(p.adsRun)) : [];
  const retry = Boolean(flags.retry);
  if (retry && !saved.length) {
    throw new ScriptError(
      EXIT.USAGE,
      `--retry adds to a fetch this script ran, and ${fs.existsSync(p.adsRaw) ? p.adsRun : p.adsRaw} is missing. Run "node scripts/fetch.js ads ${domain}${fs.existsSync(p.adsRaw) ? " --force" : ""}" to search every ad library.`
    );
  }
  if (retry && flags["print-input"]) {
    throw new ScriptError(
      EXIT.USAGE,
      "--retry merges what it finds into the ads already saved, so it runs through this script only. Run it without --print-input; on exit 3, sign in as references/apify-runtime.md describes."
    );
  }

  const first = saved[0] ? saved[0].input : null;
  const brand = String(flags.brand || (retry && first.queries[0]) || brandOf(domain)).trim();
  if (!brand) throw new ScriptError(EXIT.USAGE, "--brand needs a name.");
  const limit = apify.intFlag(flags.limit, retry ? first.maxAdsPerQuery : 50, 5, 500, "limit");

  // A retry searches the libraries that failed last time, unless --platforms names them.
  let platforms = platformsFlag(flags.platforms);
  if (retry && flags.platforms === undefined) {
    platforms = PLATFORMS.filter((platform) => latestReport(saved, platform).errors.length);
    if (!platforms.length) {
      console.log("SKIP: every ad library was searched last time. Name the ones to search again with --platforms.");
      return;
    }
  }

  const input = {
    queries: [brand],
    platforms,
    country: "ALL",
    maxAdsPerQuery: limit,
    activeStatus: "ACTIVE",
  };
  const cap = apify.capUsd(PRICE.start + platforms.length * (PRICE.search + limit * PRICE.ad));

  if (flags["print-input"]) return printInput(ACTORS.ads, input, cap, p.adsRaw);

  if (!retry && !flags.force && fs.existsSync(p.adsRaw)) {
    const rows = apify.readJson(p.adsRaw);
    console.log(`SKIP: ${p.adsRaw} already holds ${count(rows.length, "row", "rows")}. Pass --force to fetch again (a forced run is charged again).`);
    return;
  }

  const { token, source } = apify.requireToken();
  console.log(`Credentials: ${source}`);
  console.log(
    `Searching ${platforms.map((x) => PLATFORM_LABEL[x]).join(", ")} for live ads that mention "${brand}", up to ${limit} per ad library (at most ${usd(cap)}).`
  );

  const run = await apify.runActor(token, ACTORS.ads.id, input, { maxTotalChargeUsd: cap.toFixed(2) });
  const fresh = await apify.getItems(token, run.defaultDatasetId);
  const report = platformReport(await apify.getRecord(token, run.defaultKeyValueStoreId, "OUTPUT"), platforms);
  const failed = report.filter((r) => r.errors.length);

  // On a retry, a library that answered this time replaces what was saved for it, and an ad
  // that came back again replaces its saved copy.
  const answered = report.filter((r) => !r.errors.length).map((r) => r.platform);
  const adKey = (row) => (row && row.adId ? `${row.platform}|${row.adId}` : null);
  const again = new Set(fresh.map(adKey).filter(Boolean));
  const kept = retry ? apify.readJson(p.adsRaw).filter((row) => !answered.includes(row && row.platform) && !again.has(adKey(row))) : [];
  const rows = kept.concat(fresh);

  if (rows.length === 0) {
    // Nothing is written, so a later run fetches again instead of resuming an empty cache.
    throw new ScriptError(
      EXIT.EMPTY,
      `NO_ROWS: no live ads found that mention "${brand}". The run succeeded and returned nothing.\n` +
        (failed.length
          ? `${failed.map((r) => `UNAVAILABLE: ${PLATFORM_LABEL[r.platform]} could not be searched this time: ${r.errors[0]}`).join("\n")}\nNothing was saved. Run the same command once more to search again.\n`
          : "") +
        `Either the brand runs no ads right now, or it advertises under another name; pass that name with --brand. Run ${run.id}.`
    );
  }

  apify.writeJson(p.adsRaw, rows);
  apify.writeJson(
    p.adsRun,
    (retry ? saved : []).concat({
      actorId: ACTORS.ads.id,
      actorName: ACTORS.ads.name,
      runId: run.id,
      datasetId: run.defaultDatasetId,
      input,
      rows: fresh.length,
      platforms: report,
      finishedAt: run.finishedAt,
    })
  );
  console.log(`${retry ? `Added ${count(fresh.length, "ad", "ads")}; ${rows.length} saved` : `Wrote ${count(rows.length, "ad", "ads")}`} -> ${p.adsRaw}`);
  for (const r of failed) console.log(`UNAVAILABLE: ${PLATFORM_LABEL[r.platform]} could not be searched this time: ${r.errors[0]}`);
  if (failed.length && !retry) console.log(`Search ${failed.length === 1 ? "it" : "them"} once more with: node scripts/fetch.js ads ${domain} --retry`);
}

// --- stack -----------------------------------------------------------------
async function fetchStack(domain, flags) {
  const p = paths(domain, flags.dir);
  const sites = apify.intFlag(flags.sites, 6, 1, 20, "sites");

  if (!fs.existsSync(p.digest)) {
    throw new ScriptError(EXIT.USAGE, `${p.digest} is missing. Run "node scripts/process.js build ${domain}" first.`);
  }
  // The digest lists the competitor's homepage first, then the pages its ads send people to.
  const wanted = (apify.readJson(p.digest).landingPages || []).slice(0, sites);
  // A scan on disk covers the sites it holds; a rebuild after --retry can add sites, and only those are scanned.
  const saved = !flags.force && fs.existsSync(p.stackRaw) ? apify.readJson(p.stackRaw) : null;
  const covered = (page) => Array.isArray(saved) && saved.some((r) => r && (hostOf(r.website) === page.host || r.domain === page.host));
  const pages = wanted.filter((page) => !covered(page));
  const input = { startUrls: pages.map((page) => ({ url: page.url })), maxPagesPerWebsite: 3 };
  const cap = apify.capUsd(pages.length * PRICE.site);

  if (saved && pages.length === 0) {
    console.log(`SKIP: ${p.stackRaw} already covers every landing site in the digest. Pass --force to scan them all again (a forced run is charged again).`);
    return;
  }
  if (flags["print-input"]) return printInput(ACTORS.stack, input, cap, p.stackRaw);

  const { token, source } = apify.requireToken();
  console.log(`Credentials: ${source}`);
  console.log(`Reading the technology behind ${count(pages.length, "landing site", "landing sites")} (at most ${usd(cap)}).`);

  const run = await apify.runActor(token, ACTORS.stack.id, input, { maxTotalChargeUsd: cap.toFixed(2) });
  const rows = await apify.getItems(token, run.defaultDatasetId);
  if (rows.length === 0) {
    throw new ScriptError(EXIT.EMPTY, `NO_ROWS: the landing page scan returned nothing. Run ${run.id} — retry once, then render without it.`);
  }

  const merged = saved ? saved.concat(rows) : rows;
  const earlier = saved && fs.existsSync(p.stackRun) ? [].concat(apify.readJson(p.stackRun)) : [];
  apify.writeJson(p.stackRaw, merged);
  apify.writeJson(p.stackRun, earlier.concat({
    actorId: ACTORS.stack.id,
    actorName: ACTORS.stack.name,
    runId: run.id,
    datasetId: run.defaultDatasetId,
    input,
    rows: rows.length,
    finishedAt: run.finishedAt,
  }));
  const scanned = rows.filter((r) => r && r.status === "OK").length;
  console.log(`${saved ? "Added" : "Wrote"} ${count(rows.length, "site", "sites")} (${scanned} scanned) -> ${p.stackRaw}`);
}

// --- main ------------------------------------------------------------------
async function main() {
  const { flags, positional } = apify.parseArgs(process.argv.slice(2), ["force", "retry", "print-input", "help"]);
  const [command, target] = positional;
  if (flags.help || !command) {
    console.log(USAGE);
    if (!flags.help) process.exit(EXIT.USAGE);
    return;
  }
  const domain = parseDomain(target);
  if (command === "ads") return fetchAds(domain, flags);
  if (command === "stack") return fetchStack(domain, flags);
  throw new ScriptError(EXIT.USAGE, `Unknown command "${command}".\n${USAGE}`);
}

apify.run(main);
