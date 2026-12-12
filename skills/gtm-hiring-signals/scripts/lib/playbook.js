"use strict";

const path = require("node:path");
const { EXIT, ScriptError } = require("./apify.js");
const kit = require("./kit.js");
const fs = require("node:fs");

const ACTORS = {
  accounts: { id: "okFwA84cXX2wCRaMH", name: "capable_cauldron/gtm-account-enrichment" },
  jobs: { id: "FGoHLpOxzGSsekf7h", name: "capable_cauldron/ats-jobs-scraper" },
  people: { id: "O0yfsg8LvW9sOeFEV", name: "capable_cauldron/verified-work-email-finder" },
  validation: { id: "SrPFqxadWSZNUhkbz", name: "capable_cauldron/email-validator" },
};

function usage(message) {
  throw new ScriptError(EXIT.USAGE, message);
}

function domains(args) {
  const sites = [...new Set(args.flatMap(a => a.split(",")).map(a => a.trim().toLowerCase().replace(/^www\./, "")))];
  const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  if (!sites.length || sites.length > 5 || sites.some(s => s.length > 253 || !domain.test(s))) {
    usage("Provide one to five company domains, e.g. stripe.com,figma.com.");
  }
  return sites;
}

const dirFor = (sites, dir) => dir || path.join("gtm-hiring-signals", sites.join("+").slice(0, 120));
const keywords = ["sales", "account executive", "SDR", "BDR", "business development", "revenue operations",
  "RevOps", "GTM", "go to market", "customer success", "marketing", "demand generation", "partnerships"];
const { isString, isText, isTextList, isNumber, isBoolean, isFlag, oneOf } = kit;
const SHAPES = {
  accounts: {
    domain: isString, fitScore: isNumber, fitReasons: isTextList, emails: isTextList, contactPages: isTextList,
    linkedin: isTextList, matchedJobTitles: isTextList, missingSteps: isTextList, enrichedAt: isString,
  },
  jobs: {
    companyInput: isString, ats: isString, boardToken: isString, jobId: isString, title: isText, location: isText,
    url: isText, postedAt: isText, description: isText, scrapedAt: isString,
  },
  people: {
    input: isString, inputType: oneOf("name_domain"), email: isText, found: isBoolean, emailStatus: isText,
    isCatchAll: isFlag, fullName: isText, scrapedAt: isString,
  },
  validation: {
    email: isString, normalizedEmail: isString, status: oneOf("VALID", "INVALID", "RISKY", "UNKNOWN"),
    hasMx: isFlag, isRoleAccount: isBoolean, score: isNumber, checkedAt: isString,
  },
};

function load(dir, step, sites) {
  const file = path.join(dir, step + ".json");
  const actor = ACTORS[step];
  kit.lockManifest(path.join(dir, step + ".run.json"), actor);
  const rows = kit.readArray(file, "Run scripts/fetch.js " + step + " first.");
  kit.lockRows(rows, SHAPES[step], file, actor, (row, label) => {
    const domain = step === "people" ? row.input.split(", ").at(-1) : step === "jobs" ? row.companyInput : row.domain;
    return step === "validation" || sites.includes(domain) ? [] : [label + " has an unexpected company."];
  });
  return rows;
}

function candidates(dir, sites) {
  const addresses = new Map();
  function add(domain, email, source) {
    if (!email || !/^[^\s@,;]+@[^\s@,;]+$/.test(email)) return;
    const address = email.toLowerCase();
    if (address.endsWith("@" + domain)) addresses.set(address, { domain, email: address, source });
  }
  for (const row of load(dir, "accounts", sites)) {
    for (const email of row.emails.slice(0, 2)) add(row.domain, email, "Website");
  }
  if (fs.existsSync(path.join(dir, "people.json"))) {
    for (const row of load(dir, "people", sites)) {
      if (row.found && row.emailStatus === "Valid") {
        add(row.input.split(", ").at(-1), row.email, row.isCatchAll === false ? "Finder" : row.isCatchAll ? "Finder, catch-all" : "Finder, catch-all unknown");
      }
    }
  }
  return [...addresses.values()];
}

module.exports = { ACTORS, domains, dirFor, keywords, usage, load, candidates };
