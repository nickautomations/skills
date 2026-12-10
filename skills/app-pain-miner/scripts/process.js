#!/usr/bin/env node
"use strict";
/*
 * process.js — everything between the raw rows and the deliverables.
 *
 *   node scripts/process.js build  <app>
 *   node scripts/process.js render <app>
 *
 * <app> is the first app given to fetch.js, written the same way; it names the folder.
 * Shared flag: --dir <folder>
 *
 * build   locks the review rows to the pinned Actor's output, folds repeats and
 *         writes work/reviews.json for the model to read.
 * render  checks work/judgments.json against that digest and writes
 *         pain-matrix.html and reviews.csv.
 *
 * Exit codes: 2 usage, 5 no rows, 6 schema or judgments.
 */

const crypto = require("crypto");
const fs = require("fs");
const apify = require("./lib/apify.js");
const kit = require("./lib/kit.js");
const { ACTORS, MIN_STARS, MAX_STARS, parseApp, paths } = require("./lib/playbook.js");
const { EXIT, ScriptError } = apify;
const { escapeHtml, plural, clip, percent, day } = kit;

const USAGE =
  "Usage:\n" +
  "  node scripts/process.js build  <app> [--dir <folder>]\n" +
  "  node scripts/process.js render <app> [--dir <folder>]\n" +
  "  <app>: the first app given to fetch.js, written the same way.";

// --- The schema lock ---------------------------------------------------------
// Every field the review Actor writes, with the type it writes it as.

const isStars = (v) => Number.isInteger(v) && v >= 1 && v <= 5;

const REVIEW_SHAPE = {
  appId: kit.isString,
  appName: kit.isText,
  developer: kit.isText,
  country: kit.isString,
  reviewId: kit.isString,
  rating: isStars,
  title: kit.isText,
  text: kit.isText,
  author: kit.isText,
  authorUrl: kit.isText,
  appVersion: kit.isText,
  voteSum: kit.isCount,
  voteCount: kit.isCount,
  reviewedAt: kit.isText,
  sortBy: kit.oneOf("mostRecent", "mostHelpful"),
  appStoreUrl: kit.isText,
  scrapedAt: kit.isString,
};

// The per-app summary the Actor writes to its OUTPUT record, as fetch.js saved it.
const APP_SHAPE = {
  appId: kit.isString,
  country: kit.isString,
  appName: kit.isText,
  developer: kit.isText,
  averageRating: kit.isCount,
  ratingCount: kit.isCount,
  currentVersion: kit.isText,
  appStoreUrl: kit.isText,
};

function loadReviews(p, ref) {
  const rows = kit.readArray(p.raw, `Fetch the reviews first: node scripts/fetch.js reviews "${ref}"`);
  const runs = kit.lockManifest(p.run, ACTORS.reviews);
  if (rows.length === 0) throw new ScriptError(EXIT.EMPTY, `NO_ROWS: ${p.raw} holds no reviews.`);
  kit.lockRows(rows, REVIEW_SHAPE, p.raw, ACTORS.reviews, (row, label) =>
    row.rating >= MIN_STARS && row.rating <= MAX_STARS ? [] : [`${label}: a ${row.rating} star review; this skill reads ${MIN_STARS} to ${MAX_STARS} star reviews only`]
  );
  const run = runs[0] || null;
  const store = run && kit.isObject(run.store) ? run.store : { apps: [], messages: [] };
  const summaries = Array.isArray(store.apps) ? store.apps : [];
  const errors = summaries.flatMap((app, i) => kit.shapeErrors(app, APP_SHAPE, `${p.run} store.apps[${i}]`));
  if (errors.length) throw kit.schemaError(p.run, ACTORS.reviews, errors);
  return { rows, run, summaries, messages: Array.isArray(store.messages) ? store.messages.map(String) : [] };
}

// --- From rows to the digest -----------------------------------------------------

// A review's id comes from the review itself, so it keeps its id when the folder is rebuilt
// and judgments written for it stay attached.
function withIds(reviews) {
  const taken = new Set();
  return reviews.map((review) => {
    const hash = crypto.createHash("sha256").update(review.key).digest("hex");
    let length = 6;
    while (taken.has(hash.slice(0, length))) length += 1;
    taken.add(hash.slice(0, length));
    return { id: `r${hash.slice(0, length)}`, ...review };
  });
}

const tally = (values) => {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
};

function analyse({ rows, run, summaries, messages }) {
  // The same review can only be returned once per app and store; a repeat is a copy.
  const seen = new Set();
  const unique = rows.filter((row) => {
    const key = `${row.appId}|${row.country}|${row.reviewId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Apps in the order the Actor returned them, which is the order they were asked for.
  const appIds = [...new Set(unique.map((row) => row.appId))];
  const reviews = withIds(
    unique
      .slice()
      .sort((a, b) => appIds.indexOf(a.appId) - appIds.indexOf(b.appId) || String(b.reviewedAt || "").localeCompare(String(a.reviewedAt || "")) || a.reviewId.localeCompare(b.reviewId))
      .map((row) => ({ key: `${row.appId}|${row.country}|${row.reviewId}`, row }))
  ).map(({ id, row }) => ({ id, row }));

  const apps = appIds.map((appId) => {
    const mine = reviews.filter((r) => r.row.appId === appId).map((r) => r.row);
    const named = mine.find((row) => row.appName) || mine[0];
    const summary = summaries.find((s) => s.appId === appId) || null;
    const dates = mine.map((row) => day(row.reviewedAt)).filter(Boolean).sort();
    const stars = {};
    for (let s = MIN_STARS; s <= MAX_STARS; s++) stars[s] = mine.filter((row) => row.rating === s).length;
    return {
      appId,
      name: named.appName || `App ${appId}`,
      developer: named.developer || null,
      countries: [...new Set(mine.map((row) => row.country))],
      averageRating: summary ? summary.averageRating : null,
      ratingCount: summary ? summary.ratingCount : null,
      currentVersion: summary ? summary.currentVersion : null,
      appStoreUrl: (summary && summary.appStoreUrl) || named.appStoreUrl || null,
      reviews: mine.length,
      stars,
      versions: tally(mine.map((row) => row.appVersion).filter(Boolean)).slice(0, 5).map(([version, n]) => ({ version, reviews: n })),
      months: tally(mine.map((row) => String(row.reviewedAt || "").slice(0, 7)).filter(Boolean)).sort((a, b) => a[0].localeCompare(b[0])).map(([month, n]) => ({ month, reviews: n })),
      from: dates[0] || null,
      to: dates[dates.length - 1] || null,
    };
  });

  // Apps the App Store found that returned no 1 to 3 star review: a result, kept out of the matrix.
  const quiet = [];
  for (const s of summaries) {
    if (appIds.includes(s.appId) || quiet.some((q) => q.appId === s.appId)) continue;
    quiet.push({ appId: s.appId, name: s.appName, developer: s.developer });
  }

  const input = run && kit.isObject(run.input) ? run.input : {};
  const digest = {
    apps,
    quiet,
    countries: [...new Set(unique.map((row) => row.country))],
    perStore: Number.isInteger(input.maxReviewsPerCountry) ? input.maxReviewsPerCountry : null,
    storeMessages: messages,
    collectedOn: day(unique.map((row) => row.scrapedAt).sort().pop()),
    reviews: reviews.map(({ id, row }) => ({
      id,
      app: row.appId,
      stars: row.rating,
      title: row.title ? clip(row.title, 140) : null,
      text: clip(row.text, 600),
      version: row.appVersion,
      date: day(row.reviewedAt) || null,
      helpful: row.voteSum,
    })),
  };
  return { digest, reviews };
}

// --- build -------------------------------------------------------------------

function folderOf(ref, flags) {
  return paths(parseApp(ref), flags.dir);
}

function build(ref, flags) {
  const p = folderOf(ref, flags);
  const loaded = loadReviews(p, ref);
  const { digest } = analyse(loaded);
  console.log(`Schema lock passed: ${plural(loaded.rows.length, "review", "reviews")} from ${ACTORS.reviews.name}.`);
  apify.writeJson(p.digest, digest);
  for (const app of digest.apps) {
    const s = app.stars;
    console.log(
      `${app.name}${app.developer ? ` by ${app.developer}` : ""} (id ${app.appId}): ${plural(app.reviews, "review", "reviews")} ` +
        `(${s[1]} one star, ${s[2]} two, ${s[3]} three), ${app.from} to ${app.to}.`
    );
  }
  for (const q of digest.quiet) {
    console.log(`${q.name} by ${q.developer} (id ${q.appId}): found, with no ${MIN_STARS} to ${MAX_STARS} star review among its newest reviews.`);
  }
  for (const m of digest.storeMessages) console.log(`STORE: ${m}`);
  console.log(`Digest -> ${p.digest}`);
}

// --- judgments -----------------------------------------------------------------

const within = (max) => (v) => kit.isString(v) && v.trim().length > 0 && v.length <= max;

function checkJudgments(judgments, digest, file) {
  const errors = [];
  if (!within(400)(judgments.positioning)) errors.push('"positioning": one or two sentences, at most 400 characters');

  const themes = Array.isArray(judgments.themes) ? judgments.themes : [];
  if (themes.length < 1 || themes.length > 8) errors.push('"themes": between 1 and 8 themes');
  const themeIds = new Set();
  themes.forEach((theme, i) => {
    const label = `themes[${i}]`;
    if (!kit.isObject(theme)) return errors.push(`${label}: not an object`);
    if (!within(40)(theme.id)) errors.push(`${label}: "id" is a short string`);
    else if (themeIds.has(theme.id)) errors.push(`${label}: id "${theme.id}" is used twice`);
    else themeIds.add(theme.id);
    if (!within(60)(theme.label)) errors.push(`${label}: "label" at most 60 characters`);
    if (!within(320)(theme.summary)) errors.push(`${label}: "summary" at most 320 characters`);
    if (!within(240)(theme.opening)) errors.push(`${label}: "opening" at most 240 characters`);
  });

  const known = new Set(digest.reviews.map((r) => r.id));
  const placed = new Map();
  const map = judgments.reviews;
  if (!kit.isObject(map)) errors.push('"reviews": an object with one entry per review id in the digest');
  else {
    for (const [id, theme] of Object.entries(map)) {
      if (!known.has(id)) errors.push(`reviews: "${id}" is not a review in the digest`);
      else if (theme !== null && !themeIds.has(theme)) errors.push(`reviews: "${id}" points at "${theme}", which is not one of the themes`);
      else placed.set(id, theme);
    }
    const missing = [...known].filter((id) => !(id in map));
    if (missing.length) errors.push(`reviews: ${plural(missing.length, "review has", "reviews have")} no entry, starting with ${missing.slice(0, 5).join(", ")}`);
  }

  themes.forEach((theme, i) => {
    if (!kit.isObject(theme) || !themeIds.has(theme.id)) return;
    if (![...placed.values()].includes(theme.id)) errors.push(`themes[${i}]: no review is placed in "${theme.id}"`);
    else if (placed.get(theme.example) !== theme.id) errors.push(`themes[${i}]: "example" must be the id of a review placed in "${theme.id}"`);
  });

  const takeaways = Array.isArray(judgments.takeaways) ? judgments.takeaways : [];
  if (takeaways.length < 2 || takeaways.length > 5 || !takeaways.every(within(320))) {
    errors.push('"takeaways": 2 to 5 strings, each at most 320 characters');
  }

  if (errors.length) throw kit.judgmentsError(file, errors);
  return { positioning: judgments.positioning, themes, placed, takeaways };
}

// --- render ------------------------------------------------------------------

const MATRIX_CSS = `
  .matrix td.cell { text-align:right; font-variant-numeric:tabular-nums; background:color-mix(in srgb, var(--signal) calc(var(--s) * 55%), transparent); }
  .matrix td.cell b { display:block; font-size:16px; }
  .matrix td.cell span { color:var(--graphite); font-size:12.5px; }
  .matrix th.app { text-align:right; text-transform:none; letter-spacing:0; font:600 13px/1.3 ui-sans-serif, system-ui, sans-serif; color:var(--ink); }
  .apps { display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:12px; }
  .app { background:var(--card); border-radius:18px; padding:18px; }
  .app h3 { margin-bottom:4px; }
  .app p { color:var(--muted); font-size:14px; }
  .app dl { display:grid; grid-template-columns:max-content minmax(0, 1fr); gap:4px 12px; margin:12px 0 0; font-size:14px; }
  .app dt { color:var(--muted); }
  .app dd { margin:0; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
  @media (max-width:720px) { .app dl { grid-template-columns:1fr; gap:0; } .app dd { margin-bottom:8px; } }
`;

// "A", "A and B", "A, B and C"
function listOf(names) {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function stars(n) {
  return `${n} star${n === 1 ? "" : "s"}`;
}

function matrixHtml(digest, verdict) {
  const apps = digest.apps;
  const themeOf = (id) => verdict.placed.get(id);
  const counts = new Map(); // theme -> app -> n
  for (const r of digest.reviews) {
    const theme = themeOf(r.id);
    if (!theme) continue;
    if (!counts.has(theme)) counts.set(theme, new Map());
    counts.get(theme).set(r.app, (counts.get(theme).get(r.app) || 0) + 1);
  }
  const total = (theme) => [...(counts.get(theme) || new Map()).values()].reduce((a, b) => a + b, 0);
  const themes = verdict.themes.slice().sort((a, b) => total(b.id) - total(a.id));
  const byId = new Map(digest.reviews.map((r) => [r.id, r]));
  const appName = new Map(apps.map((a) => [a.appId, a.name]));
  const unplaced = digest.reviews.filter((r) => themeOf(r.id) === null).length;
  const range = (a) => (a.from && a.to ? `${a.from} to ${a.to}` : "dates not shown");

  const head = `
    <h1>Where ${escapeHtml(listOf(apps.map((a) => a.name)))} ${apps.length === 1 ? "lets" : "let"} users down</h1>
    <p class="lede">${escapeHtml(verdict.positioning)}</p>
    <div class="stats">
      ${kit.stat(digest.reviews.length, `${MIN_STARS} to ${MAX_STARS} star reviews read`)}
      ${kit.stat(apps.length, apps.length === 1 ? "app" : "apps compared")}
      ${kit.stat(themes.length, themes.length === 1 ? "complaint theme" : "complaint themes")}
      ${kit.stat(digest.countries.map((c) => c.toUpperCase()).join(", "), "App Store")}
    </div>`;

  const header = apps.map((a) => `<th class="app">${escapeHtml(a.name)}</th>`).join("");
  const body = themes
    .map((theme) => {
      const cells = apps
        .map((a) => {
          const n = (counts.get(theme.id) || new Map()).get(a.appId) || 0;
          const share = percent(n, a.reviews);
          return `<td class="cell" style="--s:${(share / 100).toFixed(2)}"><b>${share}%</b><span>${plural(n, "review", "reviews")}</span></td>`;
        })
        .join("");
      return `
        <tr>
          <td>${escapeHtml(theme.label)}<small>${escapeHtml(theme.summary)}</small></td>${cells}
        </tr>`;
    })
    .join("");

  const matrix = `
    <h2>The complaint matrix</h2>
    <div class="scroll"><table class="matrix">
      <thead><tr><th>Theme</th>${header}</tr></thead>
      <tbody>${body}
      </tbody>
    </table></div>
    <p class="note">Each cell is the share of that app's low-star reviews that raise the theme.${unplaced ? ` ${plural(unplaced, "review names", "reviews name")} no specific problem and ${unplaced === 1 ? "is" : "are"} left out.` : ""}</p>`;

  const openings = `
    <h2>The openings</h2>${themes
      .map((theme) => {
        const example = byId.get(theme.example);
        return `
    <div class="seg">
      <div class="seg-top"><h3>${escapeHtml(theme.label)}</h3><span>${plural(total(theme.id), "review", "reviews")}</span></div>
      <p>${escapeHtml(theme.opening)}</p>
      <blockquote>
        <p>${escapeHtml(clip([example.title, example.text].filter(Boolean).join(" — "), 280))}</p>
        <footer>${escapeHtml(stars(example.stars))} · ${escapeHtml(appName.get(example.app))}${example.version ? ` · version ${escapeHtml(example.version)}` : ""}${example.date ? ` · ${escapeHtml(example.date)}` : ""}</footer>
      </blockquote>
    </div>`;
      })
      .join("")}`;

  const cards = `
    <h2>The apps</h2>
    <div class="apps">${apps
      .map((a) => {
        const href = kit.safeHref(a.appStoreUrl);
        const name = href ? `<a href="${href}" rel="noopener noreferrer">${escapeHtml(a.name)}</a>` : escapeHtml(a.name);
        const versions = a.versions.slice(0, 3).map((v) => `${v.version} (${v.reviews})`).join(", ");
        return `
      <div class="app">
        <h3>${name}</h3>
        <p>${escapeHtml(a.developer || "Developer not shown")}</p>
        <dl>
          <dt>Store rating</dt><dd>${a.averageRating === null ? "—" : `${a.averageRating.toFixed(1)}${a.ratingCount === null ? "" : ` of ${a.ratingCount.toLocaleString("en-US")}`}`}</dd>
          <dt>Low-star reviews read</dt><dd>${a.reviews}</dd>
          <dt>1 · 2 · 3 stars</dt><dd>${a.stars[1]} · ${a.stars[2]} · ${a.stars[3]}</dd>
          <dt>Most complained-about versions</dt><dd>${escapeHtml(versions || "—")}</dd>
          <dt>Reviews dated</dt><dd>${escapeHtml(range(a))}</dd>
        </dl>
      </div>`;
      })
      .join("")}
    </div>`;

  const takeaways = `
    <h2>What to do with this</h2>
    <ul>${verdict.takeaways.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`;

  const scope = digest.perStore ? `up to ${digest.perStore} of the newest ${MIN_STARS} to ${MAX_STARS} star reviews per app` : `the newest ${MIN_STARS} to ${MAX_STARS} star reviews`;
  return kit.sheetPage({
    title: `App pain matrix: ${apps.map((a) => a.name).join(", ")}`,
    sheets: [head, matrix, openings, cards, takeaways],
    foot: `Built from ${scope} in the ${escapeHtml(digest.countries.map((c) => c.toUpperCase()).join(", "))} App Store, collected on ${escapeHtml(digest.collectedOn)}. ${digest.quiet.length ? `${escapeHtml(listOf(digest.quiet.map((q) => q.name)))} had no ${MIN_STARS} to ${MAX_STARS} star review among ${digest.quiet.length === 1 ? "its" : "their"} newest reviews. ` : ""}Reviews show what annoys people enough to write, not how many users an app has.`,
    css: MATRIX_CSS,
  });
}

function render(ref, flags) {
  const p = folderOf(ref, flags);
  if (!fs.existsSync(p.digest)) {
    throw new ScriptError(EXIT.USAGE, `${p.digest} is missing. Run "node scripts/process.js build ${ref}" first.`);
  }
  const saved = apify.readJson(p.digest);
  // Recomputed from the locked rows, so the deliverables never rest on an edited digest.
  const { digest, reviews } = analyse(loadReviews(p, ref));

  // Judgments are written against the digest on disk, so it has to describe the rows on disk.
  const built = new Set((Array.isArray(saved.reviews) ? saved.reviews : []).map((r) => r && r.id));
  if (built.size !== digest.reviews.length || digest.reviews.some((r) => !built.has(r.id))) {
    throw new ScriptError(
      EXIT.USAGE,
      `The saved reviews changed after ${p.digest} was built. Run "node scripts/process.js build ${ref}" again, read the new digest, and bring ${p.judgments} in line with it.`
    );
  }

  const verdict = checkJudgments(kit.readJudgments(p.judgments, p.digest), digest, p.judgments);
  fs.writeFileSync(p.matrix, matrixHtml(digest, verdict), "utf8");

  const themeLabel = new Map(verdict.themes.map((t) => [t.id, t.label]));
  // Reviewer names and profile links stay out of the deliverables.
  kit.writeCsv(
    p.csv,
    ["review_id", "app", "app_id", "store", "stars", "theme", "title", "text", "version", "date", "helpful_votes", "app_store_url"],
    reviews.map(({ id, row }) => [
      id,
      row.appName,
      row.appId,
      row.country.toUpperCase(),
      row.rating,
      themeLabel.get(verdict.placed.get(id)) || "",
      row.title,
      clip(row.text, 4000),
      row.appVersion,
      day(row.reviewedAt),
      row.voteSum,
      row.appStoreUrl,
    ])
  );

  console.log(`Matrix  -> ${p.matrix}`);
  console.log(`Reviews -> ${p.csv} (${plural(reviews.length, "row", "rows")})`);
}

// --- main --------------------------------------------------------------------

async function main() {
  const { flags, positional } = apify.parseArgs(process.argv.slice(2), ["help"]);
  const [command, ref] = positional;
  if (flags.help || !command) {
    console.log(USAGE);
    if (!flags.help) process.exit(EXIT.USAGE);
    return;
  }
  if (command === "build") return build(ref, flags);
  if (command === "render") return render(ref, flags);
  throw new ScriptError(EXIT.USAGE, `Unknown command "${command}".\n${USAGE}`);
}

apify.run(main);
