"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hiring-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const save = (file, value) => fs.writeFileSync(path.join(dir, file + ".json"), JSON.stringify(value));
  const read = file => fs.readFileSync(path.join(dir, file), "utf8");
  const cli = (script, ...args) => spawnSync(process.execPath, [path.join(__dirname, script + ".js"), ...args, "--dir", dir], { encoding: "utf8" });
  const render = () => cli("process", "render", "example.org,example.com");
  save("accounts", []);
  save("jobs", []);
  return { save, read, render, cli, dir };
}

const job = {
  companyInput: "example.com", title: "Sales manager", url: "https://example.com/job",
  location: null, description: "Prepare handoffs", scrapedAt: "2026-12-10", postedAt: null,
  ats: "ashby", boardToken: "example", jobId: "42",
};

test("empty datasets still deliver honest zero rows per company", t => {
  const { read, render } = fixture(t);
  assert.equal(render().status, 0);
  assert.match(read("hiring-signals.csv"), /example\.org,0,0/);
  assert.match(read("hiring-signals.html"), /board may be unavailable/);
});

test("reject a foreign row even after a good job or in optional files", t => {
  const { save, render } = fixture(t);
  for (const step of ["jobs", "accounts", "people", "validation"]) {
    save(step, [...(step === "jobs" ? [job] : []), { text: "unrelated" }]);
    const result = render();
    assert.equal(result.status, 6);
    assert.match(result.stderr, /SCHEMA_LOCK/);
    save(step, []);
  }
});

test("deduplicate by job ID, ground the inference and escape untrusted content", t => {
  const { read, save, render } = fixture(t);
  save("jobs", [job, job, { ...job, jobId: "43", title: "Marketing lead" }]);
  const note = { url: job.url, quote: "unrelated", hypothesis: "=1+1<script>" };
  save("hypotheses", { "example.com": note });
  assert.equal(render().status, 6);
  save("hypotheses", { "example.com": { ...note, quote: job.description } });
  assert.equal(render().status, 0);
  assert.match(read("hiring-signals.csv").split("\n")[1], /^example.com,34,2,.*'=1/);
  assert.match(read("hiring-signals.html"), /&lt;script&gt;/);
});

test("finder uses only approved company domains and defaults to five lookups", t => {
  const { save, cli, dir } = fixture(t);
  const names = Array(6).fill({ fullName: "Jane Doe", domain: "example.com" });
  save("names", names);
  const run = (...flags) => cli("fetch", "people", "example.com", "--people", path.join(dir, "names.json"), "--print-input", ...flags);
  assert.equal(run().status, 2);
  assert.equal(JSON.parse(run("--limit", "6").stdout).maxTotalChargeUsd, 0.24);
  save("names", [{ fullName: "Jane Doe", domain: "other.com" }]);
  assert.equal(run().status, 2);
});

test("wrong actor in the run manifest stops processing even for empty results", t => {
  const { save, render } = fixture(t);
  save("accounts.run", { actorId: "wrong" });
  assert.equal(render().status, 6);
});
