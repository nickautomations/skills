"use strict";

const fs = require("node:fs");
const apify = require("./lib/apify.js");
const { options, search, threads, read } = require("./lib/playbook.js");

apify.run(async () => {
  const opts = options(process.argv.slice(2));
  let auth;
  const plans = [search(opts)];
  for (const plan of plans) {
    const { key, input, actorId, maxTotalChargeUsd, saveRowsTo, manifest } = plan;
    if (!fs.existsSync(saveRowsTo)) {
      if (opts.print) {
        console.log(JSON.stringify({ input, actorId, maxTotalChargeUsd, saveRowsTo }, null, 2));
        return;
      }
      auth ??= apify.requireToken();
      console.log("Credentials: " + auth.source);
      console.log(key + " run cap $" + maxTotalChargeUsd.toFixed(2));
      const run = await apify.runActor(auth.token, actorId, input, { maxTotalChargeUsd });
      const rows = await apify.getItems(auth.token, run.defaultDatasetId);
      apify.writeJson(manifest, { actorId, input, runId: run.id });
      apify.writeJson(saveRowsTo, rows);
    } else console.log("SKIP: reusing " + saveRowsTo);
    const rows = read(plan);
    if (key === "posts") plans.push(threads(opts, rows));
  }
  console.log("Ready to build " + opts.dir);
});
