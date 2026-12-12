"use strict";

const fs = require("node:fs");
const { requireToken, runActor, getItems, writeJson, run } = require("./lib/apify.js");
const { actors, options, search, enrichment, paths, read } = require("./lib/playbook.js");

run(async () => {
  const opts = options(process.argv.slice(2));
  let auth;
  const plans = [search(opts)];
  for (const plan of plans) {
    const { key, input, maxTotalChargeUsd } = plan;
    const { file, manifest } = paths(opts.folder, key);
    const actorId = actors[key].id;
    if (fs.existsSync(file)) {
      console.log("SKIP: " + file);
    } else {
      if (opts.print) {
        console.log(JSON.stringify({ actorId, input, maxTotalChargeUsd, saveRowsTo: file }, null, 2));
        return;
      }
      auth ??= requireToken();
      console.log("Credentials: " + auth.source);
      console.log(actors[key].name + " up to $" + maxTotalChargeUsd.toFixed(2));
      const result = await runActor(auth.token, actorId, input, { maxTotalChargeUsd });
      const rows = await getItems(auth.token, result.defaultDatasetId);
      writeJson(manifest, { actorId, runId: result.id });
      writeJson(file, rows);
      console.log("Wrote " + file);
    }
    const rows = read(opts, plan);
    if (key === "firms") plans.push(...enrichment(rows));
  }
  console.log("Ready to rank " + opts.folder);
});
