"use strict";

const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { EXIT, run, ScriptError, writeJson } = require("./lib/apify.js");
const kit = require("./lib/kit.js");
const { actors, categories, options } = require("./lib/playbook.js");
const { isString, isText, isTextList, escapeHtml: html } = kit;

const shapes = {
  marketing: {
    website: isString, domain: isString, status: isString, technologies: Array.isArray,
    technologyNames: isTextList, categories: isTextList, pagesScanned: Number.isInteger,
    error: isText, scrapedAt: isString,
  },
  jobs: {
    companyInput: isString, jobId: isString, ats: isString, boardToken: isString,
    url: isText, title: isText, description: isText, postedAt: isText, scrapedAt: isString,
  },
};

function read({ folder, domain }, kind) {
  const file = folder + "/" + kind;
  const actor = actors[kind];
  const manifests = kit.lockManifest(file + ".run.json", actor);
  if (manifests.some(m => m.domain !== domain)) throw kit.schemaError(file, actor, ["Wrong company in run log"]);
  const rows = kit.readArray(file + ".json", "Run fetch.js " + kind + " first.");
  kit.lockRows(rows, shapes[kind], file, actor, (row, label) => {
    if (kind === "jobs") return row.companyInput === domain ? [] : [label + " belongs to another company"];
    if (row.domain !== domain || kit.hostOf(row.website) !== domain) return [label + " belongs to another website"];
    return row.technologies.flatMap((t, i) => kit.shapeErrors(t,
      { name: isString, categories: isTextList, evidence: isString }, label + " tool " + i));
  });
  return rows;
}

function collect(opts) {
  const rows = [];
  const seen = new Set();
  function add(kind, label, source, captured, excerpt) {
    const key = kind === "Job" ? source : label;
    if (seen.has(key)) return;
    seen.add(key);
    const id = createHash("sha256").update(JSON.stringify([label, source, excerpt])).digest("hex").slice(0, 12);
    rows.push({ id, kind, label, source, captured: kit.day(captured), excerpt });
  }

  for (const site of read(opts, "marketing")) {
    if (site.status !== "OK") continue;
    for (const tool of site.technologies) {
      const matched = tool.categories.filter(c => categories.includes(c));
      if (matched.length) add("Homepage", tool.name, "https://" + opts.domain, site.scrapedAt,
        tool.name + " (" + matched.join(", ") + ")");
    }
  }
  for (const job of read(opts, "jobs")) {
    if (!job.title?.trim() || !kit.safeHref(job.url) || !job.description?.trim()) continue;
    add("Job", job.title.trim(), job.url, job.scrapedAt, kit.clip(job.description, 5500));
  }
  if (!rows.length) throw new ScriptError(EXIT.EMPTY,
    "NO_ROWS: no supported homepage tools or linked job descriptions returned. No call brief created.");
  return rows;
}

function questions(rows, folder) {
  const file = folder + "/questions.json";
  const { questions: notes } = kit.readJudgments(file, "evidence.json");
  const count = Math.min(rows.length, 3);
  if (!Array.isArray(notes) || notes.length !== count) throw kit.judgmentsError(file, ["Supply " + count + " questions."]);
  const used = new Set();
  const chosen = notes.map((note, i) => {
    const row = rows.find(r => r.id === note?.id);
    if (!row || used.has(row.id)) throw kit.judgmentsError(file, ["Question " + (i+1) + " needs a distinct id from evidence.json."]);
    used.add(row.id);
    if (!isString(note.quote) || !note.quote.trim() || note.quote.length > 220 ||
        !row.excerpt.includes(note.quote) || (row.kind === "Homepage" && note.quote !== row.excerpt)) {
      throw kit.judgmentsError(file, ["Supply an exact quote from " + row.id + " (whole excerpt for a homepage tool)."]);
    }
    if (!isString(note.hypothesis) || !note.hypothesis.trim() || !isString(note.question) || !note.question.trim().endsWith("?")) {
      throw kit.judgmentsError(file, ["Write a hypothesis and question for " + row.id + "."]);
    }
    return { ...row, quote: note.quote, hypothesis: note.hypothesis, question: note.question };
  });
  if (rows.some(row => !chosen.some(c => c.kind === row.kind))) {
    throw kit.judgmentsError(file, ["Include both homepage and job evidence when available."]);
  }
  return chosen;
}

function render(opts, rows) {
  const chosen = questions(rows, opts.folder);
  const title = "Sales call brief for " + opts.domain;
  const tools = rows.filter(r => r.kind === "Homepage").length;
  const jobs = rows.length - tools;
  const intro = '<p class="eyebrow">Sales call brief</p><h1>' + html(opts.domain) + '</h1><p>' +
    (tools ? kit.plural(tools, "homepage tool", "homepage tools") + " detected. " : "No matching homepage tools returned. ") +
    (jobs ? kit.plural(jobs, "job description", "job descriptions") + " found." : "No linked job descriptions returned.") + "</p>";
  const cards = chosen.map((r, i) => '<div class="seg"><p class="eyebrow">' +
    (i === 0 ? "Ask first" : "Follow up") + '</p><h2>' + html(r.question) +
    '</h2><p><strong>Hypothesis</strong> · ' + html(r.hypothesis) +
    '</p><blockquote>' + (r.kind === "Job" ? "“" + html(r.quote) + "”" : html(r.quote)) +
    '<footer><a href="' + kit.safeHref(r.source) + '">' + html(r.label) + '</a> · ' +
    html(r.kind) + " · Retrieved " + html(r.captured) + "</footer></blockquote></div>");
  const page = kit.sheetPage({ title, sheets: [intro + '<hr>' + cards.join("")],
    foot: "Confirm the workflow on the call. A listing can expire and a homepage tag may be inactive.",
    css: "main {overflow-wrap:anywhere} hr {border:0;border-top:1px solid var(--line);margin:26px 0}" });
  fs.writeFileSync(opts.folder + "/brief.html", page);
  kit.writeCsv(opts.folder + "/evidence.csv",
    ["kind", "label", "source", "retrieved", "evidence", "hypothesis", "question"],
    chosen.map(r => [r.kind, r.label, r.source, r.captured, r.quote, r.hypothesis, r.question]));
  console.log("Wrote brief.html and evidence.csv in " + opts.folder);
}

run(async () => {
  const opts = options(process.argv.slice(2), ["digest", "render"]);
  const rows = collect(opts);
  if (opts.command === "render") return render(opts, rows);
  const path = opts.folder + "/evidence.json";
  writeJson(path, rows);
  console.log("Read " + path + " and write questions.json with " + Math.min(3, rows.length) + " questions.");
});
