#!/usr/bin/env node
"use strict";
/*
 * process.js — everything measurable, so the model only reads and judges.
 *
 *   node scripts/process.js build  <handle|profile-url>
 *       Locks the raw rows to the pinned Actor's output, then writes
 *       work/engagers.json: the digest the model reads.
 *
 *   node scripts/process.js render <handle|profile-url> [--redact]
 *       Validates work/judgments.json against the digest, ranks the leads,
 *       merges any email lookups and writes card.html and leads.csv.
 *       --redact writes card.redacted.html with initials in place of names
 *       and no profile links, for sharing.
 *
 * Shared flag: --dir <folder>
 * Exit codes: 2 usage, 5 no rows, 6 schema lock or invalid judgments.
 */

const fs = require("fs");
const path = require("path");
const apify = require("./lib/apify.js");
const { ACTORS, profileKey, parseHandle, paths } = require("./lib/playbook.js");
const { EXIT, ScriptError } = apify;

const USAGE =
  "Usage:\n" +
  "  node scripts/process.js build  <handle|profile-url> [--dir <folder>]\n" +
  "  node scripts/process.js render <handle|profile-url> [--dir <folder>] [--redact]";

// --- Schema lock -------------------------------------------------------------
// Each row type lists the fields this skill reads and the type each must have.
// A row from any other source fails here, before anything is built on it.

const isString = (v) => typeof v === "string" && v.length > 0;
const isText = (v) => v === null || typeof v === "string";
const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
const isBoolean = (v) => typeof v === "boolean";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const present = () => true; // the key must exist; null is a legal value
const isAuthor = (v) => isObject(v) && ["name", "headline", "username", "profileUrl", "id"].every((key) => key in v);

const ROW_SHAPES = {
  post: {
    id: isString,
    postUrl: isString,
    shareUrn: present,
    text: isText,
    postedAt: isText,
    author: isAuthor,
    isRepost: isBoolean,
    commentsPostId: isString,
    commentsCount: isNumber,
    commentsScraped: isNumber,
    repostsCount: isNumber,
    totalReactionCount: isNumber,
    sourceProfile: isString,
  },
  comment: {
    id: isString,
    postId: isString,
    commentUrl: isText,
    text: isText,
    createdAt: isText,
    author: isAuthor,
    replies: Array.isArray,
    repliesCount: isNumber,
    impressionsCount: present,
    totalReactionCount: isNumber,
    sourceProfile: isString,
  },
};

const EMAIL_SHAPE = {
  input: isString,
  inputType: isString,
  found: isBoolean,
  email: isText,
  emailStatus: isText,
  emailScore: present,
  isCatchAll: present,
  linkedinUrl: isText,
  error: isText,
};

function shapeErrors(row, shape, label) {
  if (!isObject(row)) return [`${label}: not an object`];
  const errors = [];
  for (const [field, check] of Object.entries(shape)) {
    if (!(field in row)) errors.push(`${label}: missing "${field}"`);
    else if (!check(row[field])) errors.push(`${label}: "${field}" has the wrong type`);
  }
  return errors;
}

function lockPostRows(rows, handle, file) {
  const errors = [];
  const visit = (row, label) => {
    const type = isObject(row) ? row.type : undefined;
    const shape = ROW_SHAPES[type];
    if (!shape) {
      errors.push(`${label}: type is ${JSON.stringify(type)}, expected "post" or "comment"`);
      return;
    }
    const found = shapeErrors(row, shape, `${label} (${type})`);
    errors.push(...found);
    if (found.length === 0 && profileKey(row.sourceProfile) !== handle) {
      errors.push(`${label}: sourceProfile is ${row.sourceProfile}, expected the profile "${handle}"`);
    }
    if (type === "comment" && Array.isArray(row.replies)) {
      row.replies.forEach((reply, i) => {
        if (!isObject(reply) || reply.type !== "comment") errors.push(`${label} reply ${i}: not a comment row`);
        else visit(reply, `${label} reply ${i}`);
      });
    }
  };
  rows.forEach((row, i) => visit(row, `row ${i}`));
  if (errors.length) throw schemaError(file, ACTORS.posts, errors);
}

function schemaError(file, actor, errors) {
  return new ScriptError(
    EXIT.SCHEMA,
    `SCHEMA_LOCK: ${file} is not the output of ${actor.name} (${actor.id}).\n` +
      errors
        .slice(0, 8)
        .map((e) => `  - ${e}`)
        .join("\n") +
      (errors.length > 8 ? `\n  ... and ${errors.length - 8} more` : "") +
      "\nThis skill only builds on rows from that Actor. Fetch them with scripts/fetch.js."
  );
}

function lockManifest(file, actor) {
  if (!fs.existsSync(file)) return;
  const manifest = apify.readJson(file);
  const runs = Array.isArray(manifest) ? manifest : [manifest];
  for (const run of runs) {
    if (run.actorId !== actor.id) {
      throw new ScriptError(EXIT.SCHEMA, `SCHEMA_LOCK: ${file} records Actor ${run.actorId}, expected ${actor.id}.`);
    }
  }
}

function readArray(file, what) {
  if (!fs.existsSync(file)) {
    throw new ScriptError(EXIT.USAGE, `${file} is missing. ${what}`);
  }
  let rows;
  try {
    rows = apify.readJson(file);
  } catch (err) {
    throw new ScriptError(EXIT.SCHEMA, `SCHEMA_LOCK: ${file} is not valid JSON (${err.message}).`);
  }
  if (!Array.isArray(rows)) throw new ScriptError(EXIT.SCHEMA, `SCHEMA_LOCK: ${file} must hold a JSON array of rows.`);
  return rows;
}

// --- build ---------------------------------------------------------------------

// One stable key per person; null when the row carries nothing to identify them.
function authorKey(author) {
  return profileKey(author.profileUrl) || (isString(author.username) ? author.username.toLowerCase() : null) || author.id || author.name || null;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function clip(text, max) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

function build(handle, flags) {
  const p = paths(handle, flags.dir);
  const rows = readArray(p.postsRaw, `Run "node scripts/fetch.js posts ${handle}" first.`);
  if (rows.length === 0) {
    throw new ScriptError(EXIT.EMPTY, `NO_ROWS: no public posts found for "${handle}". Nothing to build.`);
  }
  lockManifest(p.postsRun, ACTORS.posts);
  lockPostRows(rows, handle, p.postsRaw);

  // The profile owner is whoever wrote most of the posts. A profile feed also
  // carries posts written by other people; those and their threads are dropped.
  const postRows = rows.filter((r) => r.type === "post" && !r.isRepost);
  const authorCounts = new Map();
  for (const post of postRows) authorCounts.set(authorKey(post.author), (authorCounts.get(authorKey(post.author)) || 0) + 1);
  const ownerKey = authorCounts.has(handle) ? handle : [...authorCounts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0])[0];
  const ownPosts = postRows.filter((post) => authorKey(post.author) === ownerKey);
  if (ownPosts.length === 0) {
    throw new ScriptError(EXIT.EMPTY, `NO_ROWS: no public posts written by "${handle}" were found. Nothing to build.`);
  }
  const owner = ownPosts[0].author;
  const postIds = new Set(ownPosts.flatMap((post) => [post.id, post.commentsPostId].filter(Boolean)));

  const engagers = new Map();
  const perPost = new Map();
  let ownerComments = 0;
  let unnamedComments = 0;
  const seenComments = new Set();
  const take = (comment, isReply) => {
    if (seenComments.has(comment.id)) return;
    seenComments.add(comment.id);
    const key = authorKey(comment.author);
    if (key === ownerKey) {
      ownerComments += 1;
    } else if (!key || !isString(comment.author.name)) {
      unnamedComments += 1; // nobody to list as a lead
    } else {
      if (!engagers.has(key)) {
        const personUrl = profileKey(comment.author.profileUrl);
        engagers.set(key, {
          key,
          name: comment.author.name,
          headline: comment.author.headline || "",
          profileUrl: personUrl ? `https://www.linkedin.com/in/${encodeURIComponent(personUrl)}` : comment.author.profileUrl || "",
          isPerson: Boolean(personUrl),
          comments: [],
        });
      }
      engagers.get(key).comments.push({
        id: comment.id,
        postId: comment.postId,
        text: clip(comment.text, 600),
        createdAt: comment.createdAt,
        reactions: comment.totalReactionCount,
        isReply,
        url: comment.commentUrl,
      });
      perPost.set(comment.postId, (perPost.get(comment.postId) || 0) + 1);
    }
    for (const reply of comment.replies) take(reply, true);
  };
  for (const row of rows) if (row.type === "comment" && postIds.has(row.postId)) take(row, false);

  const people = [...engagers.values()].map((e) => {
    const byWeight = [...e.comments].sort((a, b) => b.reactions - a.reactions || b.text.length - a.text.length);
    return {
      key: e.key,
      name: e.name,
      headline: clip(e.headline, 220),
      profileUrl: e.profileUrl,
      isPerson: e.isPerson,
      comments: e.comments.length,
      posts: new Set(e.comments.map((c) => c.postId)).size,
      reactionsReceived: e.comments.reduce((sum, c) => sum + c.reactions, 0),
      lastAt: e.comments.map((c) => c.createdAt).filter(Boolean).sort().pop() || null,
      quotes: byWeight.slice(0, 3).map((c) => ({ id: c.id, postId: c.postId, text: clip(c.text, 320) })),
    };
  });
  people.sort((a, b) => b.comments - a.comments || b.reactionsReceived - a.reactionsReceived || a.name.localeCompare(b.name));

  const dates = ownPosts.map((post) => post.postedAt).filter(Boolean).sort();
  const digest = {
    handle,
    owner: { name: owner.name || handle, headline: owner.headline || "", profileUrl: `https://www.linkedin.com/in/${encodeURIComponent(ownerKey)}` },
    window: { firstPostAt: dates[0] || null, lastPostAt: dates[dates.length - 1] || null },
    totals: {
      posts: ownPosts.length,
      postsDroppedOtherAuthor: postRows.length - ownPosts.length,
      commentsOnLinkedIn: ownPosts.reduce((sum, post) => sum + post.commentsCount, 0),
      commentsRead: people.reduce((sum, e) => sum + e.comments, 0),
      ownerComments,
      unnamedComments,
      reactions: ownPosts.reduce((sum, post) => sum + post.totalReactionCount, 0),
      engagers: people.length,
      repeatEngagers: people.filter((e) => e.comments > 1).length,
    },
    posts: ownPosts.map((post) => ({
      id: post.id,
      postedAt: post.postedAt,
      url: post.postUrl,
      excerpt: clip(post.text, 280),
      reactions: post.totalReactionCount,
      commentsOnLinkedIn: post.commentsCount,
      commentsRead: perPost.get(post.id) || perPost.get(post.commentsPostId) || 0,
    })),
    engagers: people,
  };
  apify.writeJson(p.engagers, digest);

  const t = digest.totals;
  console.log(`Schema lock passed: ${rows.length} rows from ${ACTORS.posts.name}.`);
  console.log(
    `${plural(t.posts, "post", "posts")} by ${owner.name || handle}` +
      (dates.length ? ` (${dates[0].slice(0, 10)} to ${dates[dates.length - 1].slice(0, 10)})` : "") +
      `, ${plural(t.commentsRead, "comment", "comments")} by ${plural(t.engagers, "other person", "other people")} ` +
      `(${t.repeatEngagers} commented more than once), ` +
      `${plural(t.ownerComments, "comment", "comments")} by the profile owner left out.`
  );
  console.log(`Wrote ${p.engagers}`);
  if (t.engagers === 0) {
    throw new ScriptError(
      EXIT.EMPTY,
      `NO_ROWS: the posts are public but nobody else has commented on them, so there is no audience to describe for "${handle}".`
    );
  }
}

// --- render --------------------------------------------------------------------

const FITS = ["strong", "possible", "no"];

function validateJudgments(j, digest, file) {
  const errors = [];
  const fail = (msg) => errors.push(msg);
  if (!isObject(j)) throw new ScriptError(EXIT.SCHEMA, `INVALID_JUDGMENTS: ${file} must hold one JSON object.`);

  if (!isString(j.sellsTo) || j.sellsTo.length > 300) fail(`"sellsTo" must be one sentence (1 to 300 characters) in the user's own terms.`);

  const segments = Array.isArray(j.segments) ? j.segments : [];
  if (segments.length < 1 || segments.length > 6) fail(`"segments" must list 1 to 6 segments.`);
  const segmentIds = new Set();
  segments.forEach((s, i) => {
    if (!isObject(s) || !isString(s.id) || !isString(s.label) || !isString(s.description)) fail(`segments[${i}] needs "id", "label" and "description".`);
    else if (segmentIds.has(s.id)) fail(`segments[${i}] repeats the id "${s.id}".`);
    else segmentIds.add(s.id);
  });

  const known = new Map(digest.engagers.map((e) => [e.key, e]));
  const people = Array.isArray(j.people) ? j.people : [];
  if (!Array.isArray(j.people)) fail(`"people" must be an array with one entry per engager.`);
  const judged = new Set();
  people.forEach((person, i) => {
    const at = `people[${i}]`;
    if (!isObject(person) || !isString(person.key)) return fail(`${at} needs a "key" copied from engagers.json.`);
    if (!known.has(person.key)) return fail(`${at}: "${person.key}" is not an engager key in engagers.json.`);
    if (judged.has(person.key)) return fail(`${at}: "${person.key}" is judged twice.`);
    judged.add(person.key);
    if (!FITS.includes(person.fit)) fail(`${at}: "fit" must be one of ${FITS.join(", ")}.`);
    if (person.fit !== "no") {
      if (!segmentIds.has(person.segment)) fail(`${at}: "segment" must be one of the segment ids.`);
      if (!isString(person.reason) || person.reason.length > 200) fail(`${at}: "reason" must be 1 to 200 characters.`);
    }
    for (const field of ["role", "company"]) {
      if (person[field] !== undefined && person[field] !== null && typeof person[field] !== "string") fail(`${at}: "${field}" must be text or null.`);
    }
  });
  const missing = digest.engagers.filter((e) => !judged.has(e.key));
  if (missing.length) {
    fail(
      `${missing.length} of ${digest.engagers.length} engagers have no judgment yet: ` +
        missing.slice(0, 6).map((e) => e.key).join(", ") +
        (missing.length > 6 ? ", ..." : "")
    );
  }

  const quoteIndex = new Map();
  for (const e of digest.engagers) for (const q of e.quotes) quoteIndex.set(q.id, { ...q, engager: e });
  const themes = Array.isArray(j.themes) ? j.themes : [];
  if (themes.length < 1 || themes.length > 5) fail(`"themes" must list 1 to 5 themes.`);
  themes.forEach((theme, i) => {
    const at = `themes[${i}]`;
    if (!isObject(theme) || !isString(theme.title) || !isString(theme.summary)) return fail(`${at} needs "title" and "summary".`);
    const quotes = Array.isArray(theme.quotes) ? theme.quotes : [];
    if (quotes.length < 1 || quotes.length > 3) fail(`${at}: "quotes" must hold 1 to 3 comment ids from engagers.json.`);
    for (const id of quotes) if (!quoteIndex.has(id)) fail(`${at}: "${id}" is not a quote id in engagers.json.`);
  });

  if (errors.length) {
    throw new ScriptError(
      EXIT.SCHEMA,
      `INVALID_JUDGMENTS: ${file}\n` +
        errors
          .slice(0, 12)
          .map((e) => `  - ${e}`)
          .join("\n") +
        (errors.length > 12 ? `\n  ... and ${errors.length - 12} more` : "")
    );
  }
  return { segments, themes, quoteIndex, judgments: new Map(people.map((person) => [person.key, person])) };
}

function loadEmails(p) {
  if (!fs.existsSync(p.emailsRaw)) return new Map();
  lockManifest(p.emailsRun, ACTORS.emails);
  const rows = readArray(p.emailsRaw, "");
  const errors = rows.flatMap((row, i) => shapeErrors(row, EMAIL_SHAPE, `row ${i}`));
  if (errors.length) throw schemaError(p.emailsRaw, ACTORS.emails, errors);
  const byKey = new Map();
  for (const row of rows) {
    const key = profileKey(row.input) || profileKey(row.linkedinUrl);
    if (key) byKey.set(key, row);
  }
  return byKey;
}

const escapeHtml = (value) =>
  String(value === null || value === undefined ? "" : value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

function csvCell(value) {
  let text = String(value === null || value === undefined ? "" : value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // keep spreadsheets from reading a cell as a formula
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function initials(name) {
  const parts = String(name).split(/\s+/).filter((part) => /^\p{L}/u.test(part));
  return parts.length ? parts.slice(0, 2).map((part) => `${[...part][0].toUpperCase()}.`).join(" ") : "—";
}

function percent(part, whole) {
  return whole ? Math.round((part / whole) * 100) : 0;
}

function render(handle, flags) {
  const p = paths(handle, flags.dir);
  if (!fs.existsSync(p.engagers)) throw new ScriptError(EXIT.USAGE, `${p.engagers} is missing. Run "node scripts/process.js build ${handle}" first.`);
  if (!fs.existsSync(p.judgments)) throw new ScriptError(EXIT.USAGE, `${p.judgments} is missing. Write it from engagers.json, then render.`);
  const digest = apify.readJson(p.engagers);
  let rawJudgments;
  try {
    rawJudgments = apify.readJson(p.judgments);
  } catch (err) {
    throw new ScriptError(EXIT.SCHEMA, `INVALID_JUDGMENTS: ${p.judgments} is not valid JSON (${err.message}).`);
  }
  const { segments, themes, quoteIndex, judgments } = validateJudgments(rawJudgments, digest, p.judgments);
  const emails = loadEmails(p);

  // Rank: strong before possible before no, then by how much they engaged.
  const fitRank = { strong: 0, possible: 1, no: 2 };
  const leads = digest.engagers
    .map((e) => {
      const judged = judgments.get(e.key);
      const lookup = e.isPerson ? emails.get(profileKey(e.profileUrl)) : undefined;
      return {
        key: e.key,
        name: e.name,
        headline: e.headline,
        profileUrl: e.profileUrl,
        fit: judged.fit,
        segment: judged.fit === "no" ? "" : judged.segment,
        role: judged.role || (lookup && lookup.title) || "",
        company: judged.company || (lookup && lookup.company) || "",
        reason: judged.reason || "",
        comments: e.comments,
        posts: e.posts,
        reactionsReceived: e.reactionsReceived,
        lastAt: e.lastAt,
        sampleComment: e.quotes[0] ? e.quotes[0].text : "",
        email: lookup && lookup.email ? lookup.email : "",
        emailStatus: lookup ? lookup.emailStatus : "",
      };
    })
    .sort(
      (a, b) =>
        fitRank[a.fit] - fitRank[b.fit] ||
        b.comments - a.comments ||
        b.reactionsReceived - a.reactionsReceived ||
        String(b.lastAt).localeCompare(String(a.lastAt)) ||
        a.name.localeCompare(b.name)
    );
  apify.writeJson(p.leads, leads);

  const fitting = leads.filter((l) => l.fit !== "no");
  const segmentLabel = new Map(segments.map((s) => [s.id, s.label]));

  // leads.csv — everyone who fits, ranked.
  const header = ["rank", "name", "fit", "segment", "role", "company", "headline", "linkedin_url", "comments", "posts_engaged", "last_engaged", "why", "sample_comment", "email", "email_status"];
  const lines = [header.join(",")];
  fitting.forEach((l, i) => {
    lines.push(
      [i + 1, l.name, l.fit, segmentLabel.get(l.segment) || "", l.role, l.company, l.headline, l.profileUrl, l.comments, l.posts, String(l.lastAt || "").slice(0, 10), l.reason, l.sampleComment, l.email, l.emailStatus]
        .map(csvCell)
        .join(",")
    );
  });
  fs.writeFileSync(p.csv, `${lines.join("\n")}\n`, "utf8");

  const model = { digest, segments, themes, quoteIndex, leads, fitting, segmentLabel, sellsTo: rawJudgments.sellsTo, emailsFound: fitting.filter((l) => l.email).length };
  fs.writeFileSync(p.card, cardHtml(model, false), "utf8");
  console.log(`Judgments valid: ${plural(leads.length, "person", "people")} judged, ${fitting.length} fit (${fitting.filter((l) => l.fit === "strong").length} strong).`);
  console.log(`Wrote ${p.card}`);
  console.log(`Wrote ${p.csv} (${plural(fitting.length, "lead", "leads")}${emails.size ? `, ${model.emailsFound} with a verified work email` : ""})`);
  if (flags.redact) {
    const redacted = path.join(p.dir, "card.redacted.html");
    fs.writeFileSync(redacted, cardHtml(model, true), "utf8");
    console.log(`Wrote ${redacted} (initials only, no profile links)`);
  }
}

// --- card.html -------------------------------------------------------------------

function cardHtml(m, redact) {
  const t = m.digest.totals;
  const who = (name) => (redact ? initials(name) : name);
  const strong = m.fitting.filter((l) => l.fit === "strong").length;
  const day = (iso) => String(iso || "").slice(0, 10);
  // A shared copy names nobody: a headline or employer would identify the person as surely as a name.
  const leadByKey = new Map(m.leads.map((l) => [l.key, l]));
  const byline = (engager) => (redact ? m.segmentLabel.get((leadByKey.get(engager.key) || {}).segment) || "" : engager.headline);
  // Commenters address the owner by name, so a shared copy swaps the full name inside quotes too.
  const ownerName = String((m.digest.owner && m.digest.owner.name) || "").trim();
  const quoteText = (text) => (redact && ownerName ? String(text).split(ownerName).join(initials(ownerName)) : text);

  const stats = [
    [t.posts, t.posts === 1 ? "post read" : "posts read"],
    [t.commentsRead, "comments read"],
    [t.engagers, "people engaging"],
    [m.fitting.length, "potential customers"],
    [strong, "strong fit"],
  ]
    .map(([n, label]) => `<div class="stat"><b>${n}</b><span>${escapeHtml(label)}</span></div>`)
    .join("");

  const segmentRows = m.segments
    .map((s) => ({ ...s, count: m.fitting.filter((l) => l.segment === s.id).length }))
    .sort((a, b) => b.count - a.count)
    .map(
      (s) => `<div class="seg">
        <div class="seg-top"><h3>${escapeHtml(s.label)}</h3><span>${s.count} · ${percent(s.count, m.fitting.length)}%</span></div>
        <div class="bar"><i style="width:${percent(s.count, m.fitting.length)}%"></i></div>
        <p>${escapeHtml(s.description)}</p>
      </div>`
    )
    .join("");

  const themeBlocks = m.themes
    .map((theme) => {
      const quotes = theme.quotes
        .map((id) => m.quoteIndex.get(id))
        .map(
          (q) => `<blockquote><p>“${escapeHtml(quoteText(q.text))}”</p><footer>${escapeHtml(who(q.engager.name))}${
            byline(q.engager) ? ` · ${escapeHtml(byline(q.engager))}` : ""
          }</footer></blockquote>`
        )
        .join("");
      return `<article class="theme"><h3>${escapeHtml(theme.title)}</h3><p>${escapeHtml(theme.summary)}</p>${quotes}</article>`;
    })
    .join("");

  const top = m.fitting.slice(0, 10);
  const leadRows = top
    .map((l, i) => {
      const name = redact || !l.profileUrl ? escapeHtml(who(l.name)) : `<a href="${escapeHtml(l.profileUrl)}">${escapeHtml(l.name)}</a>`;
      const roleLine = redact ? l.role || m.segmentLabel.get(l.segment) || "" : [l.role, l.company].filter(Boolean).join(", ") || l.headline;
      return `<tr>
        <td class="num">${i + 1}</td>
        <td><strong>${name}</strong><small>${escapeHtml(roleLine)}</small></td>
        <td><span class="fit fit-${l.fit}">${l.fit}</span></td>
        <td>${escapeHtml(l.reason)}</td>
        <td class="num">${l.comments}</td>
      </tr>`;
    })
    .join("");

  const title = `Who engages with ${who(m.digest.owner.name)}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
  :root { --ground:#edecec; --sheet:#ffffff; --card:#f4f4f5; --ink:#0a0a0a; --graphite:#292c2e; --muted:#6a6b6f; --line:#dfdfe1; --signal:#ff6b35; --burnt:#c43a08; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--ground); color:var(--ink); font:16px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing:antialiased; }
  main { max-width:920px; margin:0 auto; padding:40px 20px 64px; }
  .sheet { background:var(--sheet); border-radius:28px; padding:36px; box-shadow:0 1px 0 #fff inset, 0 18px 40px -24px rgba(10,10,10,.28); }
  .sheet + .sheet { margin-top:20px; }
  .eyebrow { font:500 12px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing:.08em; text-transform:uppercase; color:var(--burnt); margin:0 0 14px; }
  h1 { font-size:clamp(28px, 5vw, 40px); line-height:1.08; letter-spacing:-.02em; margin:0 0 10px; }
  h2 { font-size:22px; letter-spacing:-.01em; margin:0 0 18px; }
  h3 { font-size:17px; margin:0; }
  p { margin:0; }
  .lede { color:var(--muted); max-width:62ch; }
  .stats { display:grid; grid-template-columns:repeat(5, 1fr); gap:10px; margin-top:28px; }
  .stat { background:var(--card); border-radius:18px; padding:16px; }
  .stat b { display:block; font-size:28px; line-height:1.1; letter-spacing:-.02em; }
  .stat span { color:var(--muted); font-size:13px; }
  .seg + .seg { margin-top:20px; }
  .seg-top { display:flex; justify-content:space-between; align-items:baseline; gap:12px; }
  .seg-top span { color:var(--muted); font-size:14px; white-space:nowrap; }
  .bar { height:8px; border-radius:100px; background:var(--card); margin:10px 0; overflow:hidden; }
  .bar i { display:block; height:100%; min-width:8px; border-radius:100px; background:var(--signal); }
  .seg p, .theme > p { color:var(--muted); }
  .theme + .theme { margin-top:26px; padding-top:26px; border-top:1px solid var(--line); }
  .theme h3 { margin-bottom:6px; }
  blockquote { margin:14px 0 0; padding:14px 18px; background:var(--card); border-radius:16px; }
  blockquote p { color:var(--graphite); }
  blockquote footer { margin-top:8px; color:var(--muted); font-size:13px; }
  .scroll { overflow-x:auto; }
  table { width:100%; border-collapse:collapse; font-size:14.5px; }
  th { text-align:left; font:500 12px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing:.06em; text-transform:uppercase; color:var(--muted); padding:0 12px 12px 0; }
  td { padding:14px 12px 14px 0; border-top:1px solid var(--line); vertical-align:top; }
  td small { display:block; color:var(--muted); margin-top:2px; }
  td a { color:inherit; text-decoration-color:var(--line); text-underline-offset:3px; }
  .num { font-variant-numeric:tabular-nums; color:var(--muted); }
  .fit { display:inline-block; padding:3px 10px; border-radius:100px; font-size:12.5px; font-weight:600; background:var(--card); color:var(--graphite); }
  .fit-strong { background:var(--graphite); color:#fff; }
  .note { color:var(--muted); font-size:13.5px; margin-top:16px; }
  .foot { text-align:center; color:var(--muted); font-size:13px; margin-top:28px; }
  .foot a { color:var(--burnt); }
  @media (max-width:720px) { .sheet { padding:24px; border-radius:22px; } .stats { grid-template-columns:repeat(2, 1fr); } }
  @media print { body { background:#fff; } .sheet { box-shadow:none; padding:0 0 24px; } }
</style>
</head>
<body>
<main>
  <section class="sheet">
    <p class="eyebrow">LinkedIn buyer signals</p>
    <h1>${escapeHtml(title)}</h1>
    <p class="lede">Public comments on ${t.posts} ${t.posts === 1 ? "post" : "posts"}${
    m.digest.window.firstPostAt ? ` from ${day(m.digest.window.firstPostAt)} to ${day(m.digest.window.lastPostAt)}` : ""
  }, read for people who fit this description: ${escapeHtml(m.sellsTo)}</p>
    <div class="stats">${stats}</div>
  </section>
  <section class="sheet">
    <h2>Who they are</h2>
    ${segmentRows || '<p class="lede">Nobody in this sample fits the description above.</p>'}
  </section>
  <section class="sheet">
    <h2>What they care about</h2>
    ${themeBlocks}
  </section>
  <section class="sheet">
    <h2>Top ${top.length} of ${m.fitting.length} leads</h2>
    <div class="scroll"><table>
      <thead><tr><th>#</th><th>Person</th><th>Fit</th><th>Why</th><th>Comments</th></tr></thead>
      <tbody>${leadRows}</tbody>
    </table></div>
    <p class="note">${redact ? "This copy shows initials only, with employers and profile links left out." : "The full ranked list is in leads.csv, next to this file."}${
    m.emailsFound ? ` ${m.emailsFound} leads have a verified work email.` : ""
  }</p>
  </section>
  <p class="foot">Built with the LinkedIn buyer signals playbook from <a href="https://www.nickautomations.com/linkedin-buyer-signals">Nick Automations</a>. Counts come from public comments; fit is a judgment, so check a lead before you write to them.</p>
</main>
</body>
</html>
`;
}

// --- main ----------------------------------------------------------------------
async function main() {
  const { flags, positional } = apify.parseArgs(process.argv.slice(2), ["redact", "help"]);
  const [command, target] = positional;
  if (flags.help || !command) {
    console.log(USAGE);
    if (!flags.help) process.exit(EXIT.USAGE);
    return;
  }
  const handle = parseHandle(target);
  if (command === "build") return build(handle, flags);
  if (command === "render") return render(handle, flags);
  throw new ScriptError(EXIT.USAGE, `Unknown command "${command}".\n${USAGE}`);
}

apify.run(main);
