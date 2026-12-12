"use strict";
const fs = require("node:fs");
const { actor, cap, request } = require("./lib/playbook.js");
const { run, requireToken, runActor, getItems, writeJson } = require("./lib/apify.js");

run(async () => {
  const { print, input, rowsFile, manifest } = request(process.argv.slice(2));
  const actorId = actor.id;
  const maxTotalChargeUsd = cap;
  if (print) {
    console.log(JSON.stringify({ actorId, input, maxTotalChargeUsd, saveRowsTo: rowsFile }, null, 2));
    return;
  }
  if (fs.existsSync(rowsFile)) return console.log("SKIP: already fetched " + rowsFile);
  const { token, source } = requireToken();
  console.log("Credentials: " + source);
  console.log("US product comparison costs at most $" + cap.toFixed(2));
  const result = await runActor(token, actorId, input, { maxTotalChargeUsd });
  const rows = await getItems(token, result.defaultDatasetId);
  writeJson(manifest, { actorId, runId: result.id, finishedAt: result.finishedAt, input });
  writeJson(rowsFile, rows);
  console.log("Saved " + rows.length + " rows to " + rowsFile);
});
