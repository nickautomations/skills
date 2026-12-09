#!/usr/bin/env node
"use strict";
/*
 * fetch.js — the only place this skill talks to Apify.
 *
 *   node scripts/fetch.js posts  <handle|profile-url> [--posts 10] [--comments 30]
 *   node scripts/fetch.js emails <handle|profile-url> [--limit 25]
 *
 * Shared flags: --dir <folder>  --force  --print-input
 *
 * The two Actors are pinned by ID in lib/playbook.js. The only thing a caller
 * chooses is the profile and the caps. `--print-input` prints the pinned Actor ID and the
 * exact input instead of running, for agents that call Apify through their own
 * connection.
 *
 * Exit codes: 2 usage, 3 no credentials, 4 run failed, 5 no rows, 6 schema.
 */

const fs = require("fs");
const apify = require("./lib/apify.js");
const { ACTORS, profileKey, parseHandle, paths } = require("./lib/playbook.js");
const { EXIT, ScriptError } = apify;

// Prices per delivered row, used for the estimate and the platform spend cap.
const PRICE = { post: 0.002, comment: 0.002, email: 0.04 };

const USAGE =
  "Usage:\n" +
  "  node scripts/fetch.js posts  <handle|profile-url> [--posts 10] [--comments 30] [--dir <folder>] [--force] [--print-input]\n" +
  "  node scripts/fetch.js emails <handle|profile-url> [--limit 25] [--dir <folder>] [--force] [--print-input]";

function usd(n) {
  return `$${n.toFixed(2)}`;
}

function count(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function printInput(actor, input, cap, saveTo) {
  console.log(JSON.stringify({ actorId: actor.id, actorName: actor.name, input, maxTotalChargeUsd: cap, saveRowsTo: saveTo }, null, 2));
}

// --- posts -----------------------------------------------------------------
async function fetchPosts(handle, flags) {
  const p = paths(handle, flags.dir);
  const posts = apify.intFlag(flags.posts, 10, 1, 100, "posts");
  const comments = apify.intFlag(flags.comments, 30, 1, 200, "comments");
  const input = {
    profileUrls: [`https://www.linkedin.com/in/${handle}/`],
    maxPostsPerProfile: posts,
    includeReposts: false, // a repost carries the original author's comment thread, not this profile's audience
    scrapeComments: true,
    maxCommentsPerPost: comments,
    commentsSort: "mostRecent",
  };
  const cap = apify.capUsd((posts + posts * comments) * PRICE.post);

  if (flags["print-input"]) return printInput(ACTORS.posts, input, cap, p.postsRaw);

  if (!flags.force && fs.existsSync(p.postsRaw)) {
    const rows = apify.readJson(p.postsRaw);
    console.log(`SKIP: ${p.postsRaw} already holds ${count(rows.length, "row", "rows")}. Pass --force to fetch again (a forced run is charged again).`);
    return;
  }

  const { token, source } = apify.requireToken();
  console.log(`Credentials: ${source}`);
  console.log(`Fetching up to ${posts} posts and ${comments} comments per post for "${handle}" (at most ${usd(cap)}).`);

  const run = await apify.runActor(token, ACTORS.posts.id, input, { maxTotalChargeUsd: cap.toFixed(2) });
  const rows = await apify.getItems(token, run.defaultDatasetId);

  if (rows.length === 0) {
    // Nothing is written, so a later run fetches again instead of resuming an empty cache.
    throw new ScriptError(
      EXIT.EMPTY,
      `NO_ROWS: no public posts found for "${handle}". The run succeeded and returned nothing.\n` +
        "Either the profile has no public posts, the handle is wrong, or LinkedIn limited this request. " +
        `Run ${run.id} — retry once before concluding the profile is empty.`
    );
  }

  apify.writeJson(p.postsRaw, rows);
  apify.writeJson(p.postsRun, {
    actorId: ACTORS.posts.id,
    actorName: ACTORS.posts.name,
    runId: run.id,
    datasetId: run.defaultDatasetId,
    input,
    rows: rows.length,
    finishedAt: run.finishedAt,
  });
  const postCount = rows.filter((r) => r && r.type === "post").length;
  console.log(`Wrote ${rows.length} rows (${postCount} posts, ${rows.length - postCount} comments) -> ${p.postsRaw}`);
}

// --- emails ----------------------------------------------------------------
async function fetchEmails(handle, flags) {
  const p = paths(handle, flags.dir);
  const limit = apify.intFlag(flags.limit, 25, 1, 500, "limit");

  if (!fs.existsSync(p.leads)) {
    throw new ScriptError(EXIT.USAGE, `${p.leads} is missing. Run "node scripts/process.js render ${handle}" first.`);
  }
  // leads.json is already ranked by process.js; take the top `limit` people who fit.
  const ranked = apify.readJson(p.leads).filter((l) => l.fit !== "no" && profileKey(l.profileUrl));
  const wanted = ranked.slice(0, limit);

  // A lookup that ended in an error was never charged and is tried again.
  const rowKey = (row) => profileKey(row.input) || profileKey(row.linkedinUrl);
  const kept = !flags.force && fs.existsSync(p.emailsRaw) ? apify.readJson(p.emailsRaw).filter((row) => row && !row.error) : [];
  const done = new Set(kept.map(rowKey).filter(Boolean));
  const todo = wanted.filter((l) => !done.has(profileKey(l.profileUrl)));

  const input = {
    linkedinUrls: todo.map((l) => `https://www.linkedin.com/in/${profileKey(l.profileUrl)}`),
    onlyValidEmails: true,
    includePersonalEmails: false,
    includeGenericEmails: false,
  };
  const cap = apify.capUsd(todo.length * PRICE.email);

  if (flags["print-input"]) return printInput(ACTORS.emails, input, cap, p.emailsRaw);

  if (todo.length === 0) {
    console.log(
      `SKIP: all ${count(wanted.length, "lead", "leads")} inside the limit of ${limit} already have a lookup in ${p.emailsRaw}. ` +
        `${count(ranked.length, "lead fits", "leads fit")} in total; raise --limit to look up more.`
    );
    return;
  }

  const { token, source } = apify.requireToken();
  console.log(`Credentials: ${source}`);
  console.log(`Looking up work emails for ${count(todo.length, "lead", "leads")} (at most ${usd(cap)}; only verified emails are charged).`);

  const run = await apify.runActor(token, ACTORS.emails.id, input, { maxTotalChargeUsd: cap.toFixed(2) });
  const rows = await apify.getItems(token, run.defaultDatasetId);
  if (rows.length === 0) {
    throw new ScriptError(EXIT.EMPTY, `NO_ROWS: the email lookup returned nothing. Run ${run.id} — retry once.`);
  }

  apify.writeJson(p.emailsRaw, kept.concat(rows));
  const runs = fs.existsSync(p.emailsRun) && !flags.force ? apify.readJson(p.emailsRun) : [];
  runs.push({
    actorId: ACTORS.emails.id,
    actorName: ACTORS.emails.name,
    runId: run.id,
    datasetId: run.defaultDatasetId,
    lookups: todo.length,
    rows: rows.length,
    finishedAt: run.finishedAt,
  });
  apify.writeJson(p.emailsRun, runs);
  const found = rows.filter((r) => r && r.email).length;
  console.log(`Wrote ${count(rows.length, "lookup", "lookups")} (${count(found, "verified email", "verified emails")}, about ${usd(found * PRICE.email)}) -> ${p.emailsRaw}`);
}

// --- main ------------------------------------------------------------------
async function main() {
  const { flags, positional } = apify.parseArgs(process.argv.slice(2), ["force", "print-input", "help"]);
  const [command, target] = positional;
  if (flags.help || !command) {
    console.log(USAGE);
    if (!flags.help) process.exit(EXIT.USAGE);
    return;
  }
  const handle = parseHandle(target);
  if (command === "posts") return fetchPosts(handle, flags);
  if (command === "emails") return fetchEmails(handle, flags);
  throw new ScriptError(EXIT.USAGE, `Unknown command "${command}".\n${USAGE}`);
}

apify.run(main);
