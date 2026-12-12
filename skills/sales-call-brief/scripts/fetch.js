"use strict";

const fs = require("node:fs");
const apify = require("./lib/apify.js");
const { actors, options } = require("./lib/playbook.js");

apify.run(async () => {
  const { command, domain, folder, flags } = options(process.argv.slice(2), Object.keys(actors), ["print-input"]);
  const actor = actors[command];
  const input = actor.input(domain);
  const file = folder + "/" + command + ".json";
  const maxTotalChargeUsd = 0.01;
  if (flags["print-input"]) {
    console.log(JSON.stringify({ actorId: actor.id, input, maxTotalChargeUsd, saveRowsTo: file }, null, 2));
    return;
  }
  if (fs.existsSync(file)) return console.log("SKIP: reusing " + file);
  const { token, source } = apify.requireToken();
  console.log("Credentials: " + source);
  console.log(actor.name + " up to $" + maxTotalChargeUsd.toFixed(2));
  const run = await apify.runActor(token, actor.id, input, { maxTotalChargeUsd });
  const rows = await apify.getItems(token, run.defaultDatasetId);
  apify.writeJson(folder + "/" + command + ".run.json", { actorId: actor.id, runId: run.id, domain, finishedAt: run.finishedAt });
  apify.writeJson(file, rows);
  console.log("Saved " + rows.length + " rows in " + file);
});
