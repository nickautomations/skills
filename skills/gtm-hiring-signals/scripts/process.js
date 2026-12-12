#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { run, parseArgs, writeJson } = require("./lib/apify.js");
const kit = require("./lib/kit.js");
const { domains, dirFor, usage, load, candidates } = require("./lib/playbook.js");
const { escapeHtml: html, safeHref } = kit;

function family(title) {
  if (/\b(revops|operations|ops)\b/i.test(title)) return "Operations";
  if (/\b(marketing|demand generation)\b/i.test(title)) return "Marketing";
  if (/\bcustomer success\b/i.test(title)) return "Customer success";
  if (/\bpartnerships?\b/i.test(title)) return "Partnerships";
  if (/\b(sales|account executives?|sdrs?|bdrs?|business development)\b/i.test(title)) return "Sales";
  return "Other GTM";
}

function rank(dir, sites) {
  const accounts = load(dir, "accounts", sites);
  const jobs = load(dir, "jobs", sites);
  const emails = candidates(dir, sites);
  const checks = emails.length || fs.existsSync(path.join(dir, "validation.json")) ? load(dir, "validation", sites) : [];
  return sites.map(domain => {
    const company = accounts.find(row => row.domain === domain);
    const postings = new Map();
    for (const job of jobs.filter(j => j.companyInput === domain && j.title && safeHref(j.url))) {
      postings.set([job.ats, job.boardToken, job.jobId].join("/"), job);
    }
    const roles = [...postings.values()].slice(0, 10);
    const families = [...new Set(roles.map(j => family(j.title)))];
    const score = 7 * roles.length + 10 * Math.min(families.length, 3);
    const routes = company ? [...company.contactPages, ...company.linkedin].filter(safeHref) : [];
    const contacts = [];
    for (const candidate of emails.filter(e => e.domain === domain)) {
      const check = checks.find(c => c.normalizedEmail === candidate.email);
      if (check?.hasMx && ["VALID", "RISKY"].includes(check.status)) {
        contacts.push(candidate.email + " (" + candidate.source + ", routing " + check.status + ")");
      }
    }
    const gap = !company ? "No company record returned" : company.missingSteps.length ? "Missing " + company.missingSteps.join(", ") : "";
    return { domain, score, families, roles, contacts, routes, gap };
  }).sort((a, b) => b.score - a.score || a.domain.localeCompare(b.domain));
}

function digest(rows) {
  return rows.map(({ domain, roles }) => ({
    domain, roles: roles.map(j => ({ title: j.title, url: j.url, excerpt: kit.clip(j.description, 3500) })),
  }));
}

function attachHypotheses(rows, file) {
  if (!rows.some(r => r.roles.length)) return;
  const notes = kit.readJudgments(file, "evidence.json");
  const errors = [];
  for (const row of digest(rows)) {
    if (!row.roles.length) continue;
    const note = notes[row.domain];
    const role = row.roles.find(j => j.url === note?.url);
    if (!role || !kit.isString(note.quote) || !note.quote.trim() ||
        !(role.excerpt || role.title).includes(note.quote) ||
        !kit.isString(note.hypothesis) || !note.hypothesis.trim()) {
      errors.push(row.domain + " needs a listed url, an exact quote from that excerpt (title if empty) and a hypothesis.");
    }
  }
  if (errors.length) throw kit.judgmentsError(file, errors);
  for (const row of rows) if (row.roles.length) row.note = notes[row.domain];
}

const link = (url, label) => '<a href="' + safeHref(url) + '">' + html(label) + "</a>";
function panel({ domain, score, roles, note, routes, contacts, families, gap }) {
  const jobs = roles.map(j => "<li>" + link(j.url, j.title) + (j.location ? " · " + html(j.location) : "") + "</li>");
  const evidence = note ? "<p><strong>Hypothesis</strong> · " + html(note.hypothesis) + "</p><blockquote>“" +
    html(note.quote) + "”<footer>" + link(note.url, "Read the posting") + "</footer></blockquote><ul>" + jobs.join("") + "</ul>"
    : "<p>No linked matching postings returned. The job board may be unavailable.</p>";
  const reach = [...routes.map(url => link(url, url)), ...contacts.map(html)];
  return '<p class="eyebrow">' + score + "/100 · " + kit.plural(roles.length, "posting", "postings") +
    " · " + html(families.join(", ")) + "</p><h2>" + html(domain) + "</h2>" + evidence +
    '<p class="note">Contact routes</p><p>' + (reach.join("<br>") || "None returned") + "</p>" +
    (gap ? '<p class="note">' + html(gap) + "</p>" : "");
}

function render(rows, dir) {
  const csv = path.join(dir, "hiring-signals.csv");
  const sheet = path.join(dir, "hiring-signals.html");
  const header = ["domain", "score", "postings", "families", "hypothesis", "quote", "source", "titles", "links", "contact_routes", "email_checks", "gaps"];
  kit.writeCsv(csv, header, rows.map(r => [
    r.domain, r.score, r.roles.length, r.families.join(", "), r.note?.hypothesis, r.note?.quote, r.note?.url,
    r.roles.map(j => j.title).join(" | "), r.roles.map(j => j.url).join(" | "), r.routes.join(" | "),
    r.contacts.join(" | "), [r.gap, r.roles.length ? "" : "No matches or board unavailable"].filter(Boolean).join(" | "),
  ]));
  const intro = "<h1>GTM hiring signals</h1><p>Each matching posting adds 7 points (up to 10 postings). Each role family adds 10 points (up to 3 families). Scores measure the sample only. Check the linked postings before acting.</p>";
  fs.writeFileSync(sheet, kit.sheetPage({
    title: "GTM hiring signals", sheets: [intro, ...rows.map(panel)], css: "main {overflow-wrap:anywhere}",
    foot: "Email checks cover syntax and mail routing. Delivery remains uncertain, especially for catch-all domains and risky addresses.",
  }));
  console.log("Wrote " + csv + " and " + sheet);
}

async function main() {
  const { positional: [step, ...args], flags } = parseArgs(process.argv.slice(2));
  const sites = domains(args);
  const dir = dirFor(sites, flags.dir);
  const rows = rank(dir, sites);
  if (step === "digest") {
    const file = path.join(dir, "evidence.json");
    writeJson(file, digest(rows));
    return console.log("Read " + file);
  }
  if (step !== "render") usage("node scripts/process.js digest|render domain[,domain] [--dir folder]");
  attachHypotheses(rows, path.join(dir, "hypotheses.json"));
  render(rows, dir);
}

run(main);
