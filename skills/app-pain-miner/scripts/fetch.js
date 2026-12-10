#!/usr/bin/env node
"use strict";
/*
 * fetch.js — the only place this skill talks to Apify.
 *
 *   node scripts/fetch.js reviews <app> [<rival> ...] [--reviews 100] [--countries us]
 *
 * Each app is an App Store link, an app id, a bundle id or the app's name; up to
 * four apps in one run. The first app names the run folder. The Actor reads each
 * app's newest 500 reviews per store and returns up to --reviews of the 1 to 3
 * star ones, newest first; it charges only for the reviews it returns.
 *
 * Shared flags: --dir <folder>  --force  --print-input
 *
 * The Actor is pinned by ID in lib/playbook.js. The only things a caller chooses
 * are the apps, the stores and the caps. `--print-input` prints the pinned Actor
 * ID, the exact input and the spend ceiling instead of running, for agents that
 * call Apify through their own connection.
 *
 * Exit codes: 2 usage, 3 no credentials, 4 run failed, 5 no rows, 6 schema.
 */

const fs = require("fs");
const apify = require("./lib/apify.js");
const { ACTORS, MIN_STARS, MAX_STARS, parseApp, paths } = require("./lib/playbook.js");
const { EXIT, ScriptError } = apify;

// Listed price per review returned. The Actor has no start fee.
const PRICE = { review: 0.0002 };
const MAX_APPS = 4;
const MAX_COUNTRIES = 5;

const USAGE =
  "Usage:\n" +
  "  node scripts/fetch.js reviews <app> [<rival> ...] [--reviews 100] [--countries us] [--dir <folder>] [--force] [--print-input]\n" +
  "  <app>: an App Store link, an app id, a bundle id or the app's name (quote names with spaces). Up to 4 apps.";

const usd = (n) => `$${n.toFixed(2)}`;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function printInput(actor, input, cap, saveTo) {
  console.log(JSON.stringify({ actorId: actor.id, actorName: actor.name, input, maxTotalChargeUsd: cap, saveRowsTo: saveTo }, null, 2));
}

function countriesFlag(value) {
  if (value === undefined) return ["us"];
  const codes = String(value)
    .toLowerCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((c) => (c === "uk" ? "gb" : c));
  const bad = codes.filter((c) => !/^[a-z]{2}$/.test(c));
  if (!codes.length || bad.length || codes.length > MAX_COUNTRIES) {
    throw new ScriptError(EXIT.USAGE, `--countries takes up to ${MAX_COUNTRIES} two-letter App Store country codes, comma-separated (us,gb,de).`);
  }
  return [...new Set(codes)];
}

// What the Actor reported about the apps, kept small: it tells "no complaints" from "app not found".
function storeReport(output) {
  const out = output && typeof output === "object" ? output : {};
  const stats = out.stats && typeof out.stats === "object" ? out.stats : {};
  return {
    status: typeof out.status === "string" ? out.status : null,
    apps: (Array.isArray(out.apps) ? out.apps : []).filter((a) => a && typeof a === "object"),
    messages: (Array.isArray(stats.messages) ? stats.messages : []).map((m) => String(m).slice(0, 240)),
  };
}

async function fetchReviews(refs, flags) {
  if (!refs.length) throw new ScriptError(EXIT.USAGE, `Name at least one app.\n${USAGE}`);
  if (refs.length > MAX_APPS) throw new ScriptError(EXIT.USAGE, `Up to ${MAX_APPS} apps per run; ${refs.length} were given.`);
  const apps = refs.map(parseApp);
  const p = paths(apps[0], flags.dir);
  const perStore = apify.intFlag(flags.reviews, 100, 20, 500, "reviews");
  const countries = countriesFlag(flags.countries);

  const input = {
    apps: apps.map((a) => a.raw),
    countries,
    maxReviewsPerCountry: perStore,
    sortBy: "mostRecent",
    minRating: MIN_STARS,
    maxRating: MAX_STARS,
  };
  const cap = apify.capUsd(apps.length * countries.length * perStore * PRICE.review);

  if (flags["print-input"]) return printInput(ACTORS.reviews, input, cap, p.raw);

  if (!flags.force && fs.existsSync(p.raw)) {
    const rows = apify.readJson(p.raw);
    console.log(`SKIP: ${p.raw} already holds ${count(rows.length, "review", "reviews")}. Pass --force to fetch again (a forced run is charged again).`);
    return;
  }

  const { token, source } = apify.requireToken();
  console.log(`Credentials: ${source}`);
  console.log(
    `Reading up to ${perStore} of the newest ${MIN_STARS} to ${MAX_STARS} star reviews per app in the ${countries.map((c) => c.toUpperCase()).join(", ")} App Store` +
      ` for ${count(apps.length, "app", "apps")} (at most ${usd(cap)}).`
  );

  const run = await apify.runActor(token, ACTORS.reviews.id, input, { maxTotalChargeUsd: cap.toFixed(2) });
  const rows = await apify.getItems(token, run.defaultDatasetId);
  const report = storeReport(await apify.getRecord(token, run.defaultKeyValueStoreId, "OUTPUT"));

  if (rows.length === 0) {
    // Nothing is written, so a later run fetches again instead of resuming an empty cache.
    throw new ScriptError(
      EXIT.EMPTY,
      `NO_ROWS: no ${MIN_STARS} to ${MAX_STARS} star reviews found. The run succeeded and returned nothing.\n` +
        (report.messages.length ? `${report.messages.map((m) => `STORE: ${m}`).join("\n")}\n` : "") +
        `Either the apps have no recent low ratings in these stores, or the App Store did not find them; pass each app's App Store link instead of its name. Run ${run.id}.`
    );
  }

  apify.writeJson(p.raw, rows);
  apify.writeJson(p.run, {
    actorId: ACTORS.reviews.id,
    actorName: ACTORS.reviews.name,
    runId: run.id,
    datasetId: run.defaultDatasetId,
    input,
    rows: rows.length,
    store: report,
    finishedAt: run.finishedAt,
  });
  console.log(`Wrote ${count(rows.length, "review", "reviews")} -> ${p.raw}`);
  for (const m of report.messages) console.log(`STORE: ${m}`);
}

async function main() {
  const { flags, positional } = apify.parseArgs(process.argv.slice(2), ["force", "print-input", "help"]);
  const [command, ...refs] = positional;
  if (flags.help || !command) {
    console.log(USAGE);
    if (!flags.help) process.exit(EXIT.USAGE);
    return;
  }
  if (command === "reviews") return fetchReviews(refs, flags);
  throw new ScriptError(EXIT.USAGE, `Unknown command "${command}".\n${USAGE}`);
}

apify.run(main);
