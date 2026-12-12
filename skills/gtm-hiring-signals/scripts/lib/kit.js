"use strict";
/*
 * kit.js — what every playbook's process.js needs: the schema lock, judgment
 * errors, CSV cells and the HTML sheet the deliverable is printed on.
 *
 * Source of truth: shared/kit.js at the repo root. scripts/sync_shared.py
 * copies it into each playbook skill that requires it, and CI fails when a
 * copy differs. Edit the root file, then run the sync.
 *
 * Node.js 18+ built-ins only.
 */

const fs = require("fs");
const { EXIT, ScriptError, readJson } = require("./apify.js");

// --- Field checks ------------------------------------------------------------
// A row shape maps each field a skill reads to the check its value must pass.

const isString = (v) => typeof v === "string" && v.length > 0;
const isText = (v) => v === null || typeof v === "string";
const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
const isCount = (v) => v === null || isNumber(v);
const isBoolean = (v) => typeof v === "boolean";
const isFlag = (v) => v === null || typeof v === "boolean";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isList = (v) => Array.isArray(v);
const isTextList = (v) => Array.isArray(v) && v.every((item) => typeof item === "string");
const present = () => true; // the key must exist; null is a legal value
const oneOf = (...values) => (v) => values.includes(v);

function shapeErrors(row, shape, label) {
  if (!isObject(row)) return [`${label}: not an object`];
  const errors = [];
  for (const [field, check] of Object.entries(shape)) {
    if (!(field in row)) errors.push(`${label}: missing "${field}"`);
    else if (!check(row[field])) errors.push(`${label}: "${field}" has the wrong type`);
  }
  return errors;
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

// Every row must pass `shape`; `extra(row, label)` may return more errors for a row that does.
function lockRows(rows, shape, file, actor, extra) {
  const errors = [];
  rows.forEach((row, i) => {
    const found = shapeErrors(row, shape, `row ${i}`);
    errors.push(...found);
    if (found.length === 0 && extra) errors.push(...extra(row, `row ${i}`));
  });
  if (errors.length) throw schemaError(file, actor, errors);
}

// A run manifest written by fetch.js must name the pinned Actor. Returns the manifest's runs,
// or [] when the rows were saved through the agent's own connection and no manifest exists.
function lockManifest(file, actor) {
  if (!fs.existsSync(file)) return [];
  let manifest;
  try {
    manifest = readJson(file);
  } catch (err) {
    throw new ScriptError(EXIT.SCHEMA, `SCHEMA_LOCK: ${file} is not valid JSON (${err.message}).`);
  }
  const runs = Array.isArray(manifest) ? manifest : [manifest];
  for (const run of runs) {
    if (!isObject(run) || run.actorId !== actor.id) {
      throw new ScriptError(EXIT.SCHEMA, `SCHEMA_LOCK: ${file} records Actor ${isObject(run) ? run.actorId : "none"}, expected ${actor.id}.`);
    }
  }
  return runs;
}

function readArray(file, what) {
  if (!fs.existsSync(file)) {
    throw new ScriptError(EXIT.USAGE, `${file} is missing. ${what}`);
  }
  let rows;
  try {
    rows = readJson(file);
  } catch (err) {
    throw new ScriptError(EXIT.SCHEMA, `SCHEMA_LOCK: ${file} is not valid JSON (${err.message}).`);
  }
  if (!Array.isArray(rows)) throw new ScriptError(EXIT.SCHEMA, `SCHEMA_LOCK: ${file} must hold a JSON array of rows.`);
  return rows;
}

// --- Judgments -----------------------------------------------------------------

function readJudgments(file, digestName) {
  if (!fs.existsSync(file)) throw new ScriptError(EXIT.USAGE, `${file} is missing. Write it from ${digestName}, then render.`);
  let judgments;
  try {
    judgments = readJson(file);
  } catch (err) {
    throw new ScriptError(EXIT.SCHEMA, `INVALID_JUDGMENTS: ${file} is not valid JSON (${err.message}).`);
  }
  if (!isObject(judgments)) throw new ScriptError(EXIT.SCHEMA, `INVALID_JUDGMENTS: ${file} must hold one JSON object.`);
  return judgments;
}

function judgmentsError(file, errors) {
  return new ScriptError(
    EXIT.SCHEMA,
    `INVALID_JUDGMENTS: ${file}\n` +
      errors
        .slice(0, 12)
        .map((e) => `  - ${e}`)
        .join("\n") +
      (errors.length > 12 ? `\n  ... and ${errors.length - 12} more` : "")
  );
}

// --- Text ------------------------------------------------------------------------

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function clip(text, max) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

function percent(part, whole) {
  return whole ? Math.round((part / whole) * 100) : 0;
}

const day = (iso) => String(iso || "").slice(0, 10);

// "https://www.Example.com/a?b" -> "example.com"; anything unparseable -> null.
function hostOf(url) {
  try {
    const raw = String(url || "").trim();
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch (_) {
    return null;
  }
}

const escapeHtml = (value) =>
  String(value === null || value === undefined ? "" : value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// Only http(s) links are printed as links; anything else is shown as text.
const safeHref = (url) => (/^https?:\/\//i.test(String(url || "")) ? escapeHtml(url) : "");

function csvCell(value) {
  let text = String(value === null || value === undefined ? "" : value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // keep spreadsheets from reading a cell as a formula
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function writeCsv(file, header, rows) {
  const lines = [header.join(",")].concat(rows.map((row) => row.map(csvCell).join(",")));
  fs.writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
}

// --- The sheet -------------------------------------------------------------------
// One self-contained HTML page: no network requests, prints cleanly.

const SHEET_CSS = `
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
  ul { margin:0; padding-left:20px; }
  li + li { margin-top:8px; }
  .lede { color:var(--muted); max-width:62ch; }
  .stats { display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:10px; margin-top:28px; }
  .stat { background:var(--card); border-radius:18px; padding:16px; }
  .stat b { display:block; font-size:28px; line-height:1.1; letter-spacing:-.02em; }
  .stat span { color:var(--muted); font-size:13px; }
  .seg + .seg { margin-top:26px; padding-top:26px; border-top:1px solid var(--line); }
  .seg-top { display:flex; justify-content:space-between; align-items:baseline; gap:12px; }
  .seg-top span { color:var(--muted); font-size:14px; white-space:nowrap; }
  .bar { height:8px; border-radius:100px; background:var(--card); margin:10px 0; overflow:hidden; }
  .bar i { display:block; height:100%; min-width:8px; border-radius:100px; background:var(--signal); }
  .seg p { color:var(--muted); }
  .facts { display:grid; grid-template-columns:max-content 1fr; gap:6px 16px; margin:14px 0 0; font-size:14.5px; }
  .facts dt { color:var(--muted); }
  .facts dd { margin:0; }
  blockquote { margin:14px 0 0; padding:14px 18px; background:var(--card); border-radius:16px; }
  blockquote p { color:var(--graphite); }
  blockquote footer { margin-top:8px; color:var(--muted); font-size:13px; }
  blockquote a, td a, .foot a { color:var(--burnt); text-underline-offset:3px; }
  .scroll { overflow-x:auto; }
  table { width:100%; border-collapse:collapse; font-size:14.5px; }
  th { text-align:left; font:500 12px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing:.06em; text-transform:uppercase; color:var(--muted); padding:0 12px 12px 0; }
  td { padding:14px 12px 14px 0; border-top:1px solid var(--line); vertical-align:top; }
  td small { display:block; color:var(--muted); margin-top:2px; }
  .num { font-variant-numeric:tabular-nums; color:var(--muted); }
  .pill { display:inline-block; padding:3px 10px; border-radius:100px; font-size:12.5px; font-weight:600; background:var(--card); color:var(--graphite); }
  .pill-strong { background:var(--graphite); color:#fff; }
  .note { color:var(--muted); font-size:13.5px; margin-top:16px; }
  .foot { text-align:center; color:var(--muted); font-size:13px; margin-top:28px; }
  @media (max-width:720px) { .sheet { padding:24px; border-radius:22px; } .facts { grid-template-columns:1fr; gap:2px; } .facts dd { margin-bottom:8px; } }
  @media print { body { background:#fff; } .sheet { box-shadow:none; padding:0 0 24px; } }
`;

const stat = (value, label) => `<div class="stat"><b>${escapeHtml(value)}</b><span>${escapeHtml(label)}</span></div>`;

// sheets: HTML strings, one per white panel. foot: HTML for the closing line.
// `css` adds rules for one skill's own components after the shared ones.
function sheetPage({ title, sheets, foot, css = "" }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${SHEET_CSS}${css}</style>
</head>
<body>
<main>
${sheets.map((html) => `  <section class="sheet">\n${html}\n  </section>`).join("\n")}
  <p class="foot">${foot}</p>
</main>
</body>
</html>
`;
}

module.exports = {
  isString,
  isText,
  isNumber,
  isCount,
  isBoolean,
  isFlag,
  isObject,
  isList,
  isTextList,
  present,
  oneOf,
  shapeErrors,
  schemaError,
  lockRows,
  lockManifest,
  readArray,
  readJudgments,
  judgmentsError,
  plural,
  clip,
  percent,
  day,
  hostOf,
  escapeHtml,
  safeHref,
  csvCell,
  writeCsv,
  stat,
  sheetPage,
};
