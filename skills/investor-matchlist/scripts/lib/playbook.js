"use strict";

const { EXIT, ScriptError, capUsd, parseArgs } = require("./apify.js");
const { lockRows, lockManifest, readArray, oneOf, isString, isText, isTextList, isBoolean, hostOf } = require("./kit.js");
const { industries, stages } = require("./filters.json");

const actors = {
  firms: { id: "NEPrw04PvfhCULYiF", name: "capable_cauldron/investor-database-search" },
  sites: { id: "dtaAjrYOMXpat3EnA", name: "capable_cauldron/website-contact-scraper" },
  emails: { id: "O0yfsg8LvW9sOeFEV", name: "capable_cauldron/verified-work-email-finder" },
};
const shapes = {
  firms: {
    investorKey: isString, investorName: isString, contactName: isString, entityType: oneOf("firm"),
    contactKind: oneOf("firm-contact"), stages: isTextList, industries: isTextList, websiteUrl: isText,
    freshCapital: isBoolean, sweetSpot: isText, searchRank: n => Number.isInteger(n) && n > 0,
  },
  sites: {
    website: isString, domain: isString, status: oneOf("OK", "FAILED", "NO_CONTACTS"),
    emails: isTextList, contactPages: isTextList, pagesCrawled: Number.isInteger,
  },
  emails: {
    input: isString, inputType: oneOf("name_domain"), found: isBoolean, email: isText,
    emailStatus: isText, error: isText, isCatchAll: v => v === null || isBoolean(v),
  },
};

function options(argv) {
  const { positional, flags } = parseArgs(argv, ["print-input"]);
  const [industry, stage] = [industries, stages].map((choices, i) =>
    choices.find(c => c.toLowerCase() === positional[i]?.trim().toLowerCase()));
  const limit = Number(flags.limit ?? 3);
  if (!industry || !stage || positional.length !== 2 || !Number.isInteger(limit) || limit < 1 || limit > 25 ||
      Object.keys(flags).some(k => !["limit", "print-input"].includes(k))) {
    throw new ScriptError(EXIT.USAGE, 'Supply an industry and stage from scripts/lib/filters.json, e.g. "Climate" "Seed Round" [--limit 1-25].');
  }
  const slug = [industry, stage, limit].join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return { industry, stage, limit, print: flags["print-input"], folder: "investor-matchlist/" + slug };
}

function domainOf(firm) {
  const host = hostOf(firm.websiteUrl);
  return host && /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) ? host : null;
}

function search({ industry, stage, limit }) {
  return {
    key: "firms", maxTotalChargeUsd: capUsd(limit * 0.05),
    input: { industries: [industry], stages: [stage], maxContacts: limit, maxContactsPerInvestor: 1,
      entityType: "firm", emailRequired: false, skipPreviouslyDelivered: true },
  };
}

function enrichment(firms) {
  const people = firms.filter(domainOf).map(f => ({ fullName: f.contactName.trim(), domain: domainOf(f) }));
  if (!people.length) return [];
  const startUrls = [...new Set(people.map(p => "https://" + p.domain))].map(url => ({ url }));
  return [
    { key: "sites", maxTotalChargeUsd: capUsd(startUrls.length * 3 * 0.0015),
      input: { startUrls, maxPagesPerWebsite: 3, sameDomainEmailsOnly: true, respectRobotsTxt: true } },
    { key: "emails", maxTotalChargeUsd: capUsd(people.length * 0.04),
      input: { people, onlyValidEmails: true, includeGenericEmails: false, includePersonalEmails: false } },
  ];
}

function paths(folder, key) {
  return { file: folder + "/raw/" + key + ".json", manifest: folder + "/raw/" + key + ".run.json" };
}

function read(opts, plan) {
  const { key } = plan;
  const { file, manifest } = paths(opts.folder, key);
  const rows = readArray(file, "Run fetch.js first.");
  lockManifest(manifest, actors[key]);
  lockRows(rows, shapes[key], file, actors[key]);
  if (!rows.length) throw new ScriptError(EXIT.EMPTY, "NO_ROWS: no results for " + actors[key].name);
  if (key === "firms" && (rows.length > opts.limit || new Set(rows.map(r => r.investorKey)).size !== rows.length || rows.some(r =>
      !r.industries.includes(opts.industry) || !r.stages.includes(opts.stage)))) {
    throw new ScriptError(EXIT.SCHEMA, "SCHEMA_LOCK: investor results do not match the requested filters.");
  }
  if (key !== "firms") {
    const expected = key === "sites"
      ? plan.input.startUrls.map(r => hostOf(r.url))
      : plan.input.people.map(r => r.fullName + ", " + r.domain);
    const actual = rows.map(r => key === "sites" ? hostOf(r.website) : r.input);
    if (expected.length !== actual.length || expected.some(value => !actual.includes(value))) {
      throw new ScriptError(EXIT.SCHEMA, "SCHEMA_LOCK: " + key + " rows do not match the requested firms.");
    }
  }
  return rows;
}

module.exports = { actors, options, domainOf, search, enrichment, paths, read };
