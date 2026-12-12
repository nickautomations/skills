"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { run, writeJson } = require("./lib/apify.js");
const kit = require("./lib/kit.js");
const { options, search, threads, read, postRef } = require("./lib/playbook.js");
const { escapeHtml: html, safeHref } = kit;

function sources(opts) {
  const posts = read(search(opts));
  const comments = read(threads(opts, posts));
  // Numeric feed links keep author slugs out of the export.
  const records = posts.map(row => ({
    kind: "post", id: row.id, postId: row.id, date: row.postedAt,
    url: "https://www.linkedin.com/feed/update/urn:li:" + postRef(row.postUrl).kind + ":" + row.id + "/",
    text: row.text,
  }));
  for (const row of comments) {
    records.push({
      kind: "comment", id: row.commentId, postId: row.postId, date: row.createdAt,
      url: row.commentUrl, text: row.text,
    });
  }
  return { posts: posts.length, comments: comments.length, records };
}

function validate(file, records) {
  const { angles } = kit.readJudgments(file, "sources.json");
  if (!Array.isArray(angles) || !angles.length || angles.length > 3) {
    throw kit.judgmentsError(file, ["Write one to three angles."]);
  }
  const errors = [];
  const used = new Set();
  const titles = new Set();
  for (const [i, angle] of angles.entries()) {
    const label = "Angle " + (i + 1);
    if (!["question", "context", "assignment"].every(k => kit.isString(angle?.[k]) && angle[k].trim())) {
      errors.push(label + " needs a question, context and assignment.");
      continue;
    }
    const title = angle.question.trim().toLowerCase();
    if (titles.has(title)) errors.push(label + " repeats a question.");
    titles.add(title);
    const source = records.find(r => r.id === angle.sourceId);
    if (!source || used.has(source.id)) errors.push(label + " needs a distinct sourceId from sources.json.");
    else {
      used.add(source.id);
      angle.source = source;
    }
  }
  if (errors.length) throw kit.judgmentsError(file, errors);
  return angles;
}

function render(opts, sample, angles) {
  const { posts, comments } = sample;
  const headline = '<p class="eyebrow">LinkedIn content brief</p><h1>' + html(opts.topic) +
    '</h1><p class="lede">Questions to explore in your next post. Each idea comes from a small sample of public discussion.</p>' +
    '<div class="stats">' + kit.stat(posts, "Original posts") + kit.stat(comments, "Comments") +
    kit.stat(angles.length, "Ideas") + "</div>";
  const rows = [];
  const ideas = angles.map(({ question, context, assignment, source }, i) => {
    const post = sample.records.find(r => r.id === source.postId);
    const comment = source.kind === "comment" ? source.url : "";
    rows.push([i + 1, question, context, assignment, source.kind, source.date, post.url, comment]);
    const link = '<a href="' + safeHref(post.url) + '">Read the post</a>';
    const thread = comment && comment !== post.url ? ' · <a href="' + safeHref(comment) + '">Read the comment</a>' : "";
    return '<p class="eyebrow">Idea ' + (i + 1) + ' · ' + source.kind + '</p><h2>' + html(question) +
      '</h2><p>' + html(context) + '</p><h3>What to show</h3><p>' + html(assignment) +
      '</p><p class="note">' + link + thread + '</p>';
  });
  const csv = path.join(opts.dir, "ideas.csv");
  const brief = path.join(opts.dir, "content-brief.html");
  kit.writeCsv(csv, ["idea", "question", "context", "assignment", "source_type", "source_date", "post_url", "comment_url"], rows);
  fs.writeFileSync(brief, kit.sheetPage({
    title: "LinkedIn content brief · " + opts.topic,
    sheets: [headline, ...ideas],
    css: "h3 {margin: 16px 0 4px} .note a {color: var(--burnt)} main {overflow-wrap: anywhere}",
    foot: comments ? "Questions are editorial suggestions. Follow each link to check the original context."
      : "No usable comments came back. All ideas come from posts alone.",
  }));
  console.log("Wrote " + brief + " and " + csv);
}

run(async () => {
  const opts = options(process.argv.slice(2), ["build", "render"]);
  const sample = sources(opts);
  if (opts.step === "build") {
    const file = path.join(opts.work, "sources.json");
    writeJson(file, sample);
    console.log("Wrote " + file + " with " + sample.posts + " original posts and " + sample.comments + " comments.");
    return;
  }
  render(opts, sample, validate(path.join(opts.work, "angles.json"), sample.records));
});
