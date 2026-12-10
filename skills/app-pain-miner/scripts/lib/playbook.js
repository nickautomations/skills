"use strict";
/*
 * playbook.js — what fetch.js and process.js share inside this one skill:
 * the pinned Actor, how an app the user names becomes a reference and a
 * folder name, and the run folder layout.
 */

const path = require("path");
const { EXIT, ScriptError } = require("./apify.js");

// The only Actor this skill runs. process.js locks its input to its output.
const ACTORS = {
  reviews: { id: "slnyXBGnGdDUQsdg3", name: "capable_cauldron/app-store-reviews-scraper" },
};

// The review stars this skill reads: the complaints.
const MIN_STARS = 1;
const MAX_STARS = 3;

// The same rules the Actor applies to what it is given.
const ID_IN_URL = /\/id(\d{5,12})(?:[/?#]|$)/;
const BARE_ID = /^(?:id)?(\d{5,12})$/i;
const BUNDLE_ID = /^[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+){2,}$/;

// An App Store link, a numeric id, a bundle id, or an app name. Names are looked up
// by the App Store's own search, which returns its top match.
function parseApp(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new ScriptError(EXIT.USAGE, "Missing the app: an App Store link, an app id, a bundle id or the app's name.");
  if (raw.length > 200) throw new ScriptError(EXIT.USAGE, "That app reference is too long. Pass an App Store link, an app id or the app's name.");
  if (/apple\.com/i.test(raw)) {
    const id = (raw.match(ID_IN_URL) || [])[1];
    if (!id) throw new ScriptError(EXIT.USAGE, `"${raw}" is an Apple link without an app id in it. Pass the app's App Store page (it ends in /id followed by digits).`);
    return { raw, kind: "id", value: id };
  }
  const bare = raw.match(BARE_ID);
  if (bare) return { raw, kind: "id", value: bare[1] };
  if (BUNDLE_ID.test(raw) && !/^www\./i.test(raw)) return { raw, kind: "bundle", value: raw };
  return { raw, kind: "name", value: raw };
}

const kebab = (text) =>
  String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");

// The folder a run lives in, named after the first app the user gave.
function slugOf(app) {
  if (/apple\.com/i.test(app.raw)) {
    const name = (app.raw.match(/\/app\/([^/?#]+)\/id\d/) || [])[1];
    const readable = name ? kebab(decodeURIComponent(name)) : "";
    return readable ? `${readable}-id${app.value}` : `id${app.value}`;
  }
  if (app.kind === "id") return `id${app.value}`;
  return kebab(app.value) || "app";
}

// Deliverables sit in <dir>; everything the scripts pass to each other sits in <dir>/work.
function paths(app, dirFlag) {
  const dir = path.resolve(dirFlag || path.join("app-pain", slugOf(app)));
  const work = path.join(dir, "work");
  return {
    dir,
    work,
    raw: path.join(work, "reviews.raw.json"),
    run: path.join(work, "reviews.run.json"),
    digest: path.join(work, "reviews.json"),
    judgments: path.join(work, "judgments.json"),
    matrix: path.join(dir, "pain-matrix.html"),
    csv: path.join(dir, "reviews.csv"),
  };
}

module.exports = { ACTORS, MIN_STARS, MAX_STARS, parseApp, slugOf, paths };
