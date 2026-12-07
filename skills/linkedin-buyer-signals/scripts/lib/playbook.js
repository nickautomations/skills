"use strict";
/*
 * playbook.js — what fetch.js and process.js share inside this one skill:
 * the pinned Actors, handle parsing and the run folder layout.
 */

const path = require("path");
const { EXIT, ScriptError } = require("./apify.js");

// The only Actors this skill runs. process.js locks its input to their output.
const ACTORS = {
  posts: { id: "uncZT3BSVASHwhhPZ", name: "capable_cauldron/linkedin-profile-posts-comments-scraper" },
  emails: { id: "O0yfsg8LvW9sOeFEV", name: "capable_cauldron/verified-work-email-finder" },
};

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch (_) {
    return value;
  }
}

// "https://www.linkedin.com/in/Jane-Doe/?x=1" -> "jane-doe"; anything else -> null.
function profileKey(url) {
  const m = String(url || "").match(/linkedin\.com\/in\/([^/?#\s]+)/i);
  return m ? decode(m[1]).toLowerCase() : null;
}

// Accepts a profile URL, linkedin.com/in/<handle> or a bare handle.
function parseHandle(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new ScriptError(EXIT.USAGE, "Missing LinkedIn handle or profile URL.");
  if (/linkedin\.com\/(company|school|showcase|posts|feed|pulse)\//i.test(raw)) {
    throw new ScriptError(
      EXIT.USAGE,
      "This playbook reads a person's profile (linkedin.com/in/<handle>). Company, school and post links are not supported."
    );
  }
  const handle = profileKey(raw) || decode(raw.replace(/^@/, "")).toLowerCase();
  if (!/^[\p{L}\p{N}._%-]{2,100}$/u.test(handle)) {
    throw new ScriptError(EXIT.USAGE, `"${raw}" does not look like a LinkedIn handle or profile URL.`);
  }
  return handle;
}

// Deliverables sit in <dir>; everything the scripts pass to each other sits in <dir>/work.
function paths(handle, dirFlag) {
  const folder = handle.replace(/[^\p{L}\p{N}._-]+/gu, "-");
  const dir = path.resolve(dirFlag || path.join("buyer-signals", folder));
  const work = path.join(dir, "work");
  return {
    dir,
    work,
    postsRaw: path.join(work, "posts.raw.json"),
    postsRun: path.join(work, "posts.run.json"),
    engagers: path.join(work, "engagers.json"),
    judgments: path.join(work, "judgments.json"),
    leads: path.join(work, "leads.json"),
    emailsRaw: path.join(work, "emails.raw.json"),
    emailsRun: path.join(work, "emails.run.json"),
    card: path.join(dir, "card.html"),
    csv: path.join(dir, "leads.csv"),
  };
}

module.exports = { ACTORS, profileKey, parseHandle, paths };
