#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const apify = require("./lib/apify.js");
const { ACTORS, domains, dirFor, keywords, usage, candidates } = require("./lib/playbook.js");

const help = "node scripts/fetch.js accounts|jobs|people|validation domain[,domain] [--people names.json] [--dir folder] [--print-input]";

function plan(step, companies, flags, dir) {
  switch (step) {
    case "accounts":
      return { input: { companies, findContacts: true, maxPagesPerWebsite: 3, detectTechStack: false,
        findHiringSignals: false, findEmails: false, validateEmails: false }, cost: companies.length * 0.01 };
    case "jobs":
      return { input: { companies, keywords, maxJobsPerCompany: 10, includeDescription: true }, cost: companies.length * 0.01 };
    case "people": {
      if (!flags.people) usage("--people requires a JSON file with fullName and domain for each person.");
      const names = require("./lib/kit.js").readArray(flags.people, "Provide a JSON array of people.");
      const limit = apify.intFlag(flags.limit, 5, 1, 25, "limit");
      if (!names.length || names.length > limit) usage("Supply 1 to " + limit + " names. Raise --limit only on request.");
      const people = names.map(person => {
        if (!companies.includes(person?.domain) || typeof person.fullName !== "string" || !/^\S+ .+\S$/.test(person.fullName.trim())) {
          usage("Each person needs a fullName and a domain among the requested companies.");
        }
        return { fullName: person.fullName.trim(), domain: person.domain };
      });
      return { input: { people, onlyValidEmails: true, includePersonalEmails: false, includeGenericEmails: false }, cost: people.length * 0.04 };
    }
    case "validation": {
      const emails = candidates(dir, companies).map(c => c.email);
      return { input: { emails, checkMx: true }, cost: emails.length * 0.0005 };
    }
    default: usage(help);
  }
}

async function main() {
  const { positional: [step, ...args], flags } = apify.parseArgs(process.argv.slice(2), ["print-input", "help"]);
  if (flags.help) return console.log(help);
  if (!Object.hasOwn(ACTORS, step)) usage(help);
  for (const key of Object.keys(flags)) {
    if (!["dir", "print-input"].includes(key) && !(step === "people" && ["people", "limit"].includes(key))) {
      usage("Unknown option --" + key + ". For a fresh run choose a new --dir.");
    }
  }
  const companies = domains(args);
  const dir = dirFor(companies, flags.dir);
  const { input, cost } = plan(step, companies, flags, dir);
  if (!cost) return console.log("SKIP: no matching company addresses to validate.");
  const file = path.join(dir, step + ".json");
  const manifest = path.join(dir, step + ".run.json");
  const cap = apify.capUsd(cost);
  const actorId = ACTORS[step].id;
  if (flags["print-input"]) return console.log(JSON.stringify({ actorId, input, maxTotalChargeUsd: cap, saveRowsTo: file }, null, 2));
  if (fs.existsSync(file)) {
    if (!fs.existsSync(manifest) || JSON.stringify(apify.readJson(manifest).input) !== JSON.stringify(input)) {
      usage("Existing rows have different or unknown inputs. Use a fresh --dir for a new run.");
    }
    return console.log("SKIP: reusing " + file);
  }
  const { token, source } = apify.requireToken();
  console.log("Credentials: " + source);
  console.log(step + " run cap $" + cap.toFixed(2) + (step === "accounts" ? ". Separate contact crawl estimated at $0.0045 per domain." : ""));
  const run = await apify.runActor(token, actorId, input, { maxTotalChargeUsd: cap.toFixed(2) });
  const rows = await apify.getItems(token, run.defaultDatasetId);
  apify.writeJson(manifest, { actorId, runId: run.id, input, datasetId: run.defaultDatasetId, finishedAt: run.finishedAt });
  apify.writeJson(file, rows);
  console.log("Saved " + rows.length + " rows in " + file);
}

apify.run(main);
