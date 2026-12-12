"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "matchlist-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const dir = path.join(cwd, "investor-matchlist/climate-seed-round-3");
  fs.mkdirSync(path.join(dir, "raw"), { recursive: true });
  const run = (script = "process", ...args) => spawnSync(process.execPath,
    [path.join(__dirname, "../scripts", script + ".js"), "Climate", "Seed Round", ...args], { cwd, encoding: "utf8" });
  const save = (key, data) => fs.writeFileSync(path.join(dir, "raw", key + ".json"), JSON.stringify(data));
  const firms = ["a", "b", "c"].map((id, i) => ({
    investorKey: id, investorName: id, contactName: "Contact " + id, searchRank: i + 1,
    entityType: "firm", contactKind: "firm-contact", industries: ["Climate"], stages: ["Seed Round"],
    websiteUrl: "https://www." + id + ".example", freshCapital: id === "c", sweetSpot: null,
  }));
  const sites = ["b", "c", "a"].map(id => ({
    website: "https://" + id + ".example/", domain: id + ".example", emails: [],
    status: "OK", contactPages: ["https://www." + id + ".example/contact"], pagesCrawled: 1,
  }));
  const emails = ["c", "a", "b"].map(id => ({
    input: "Contact " + id + ", " + id + ".example", inputType: "name_domain", found: true,
    email: id === "b" ? "person@b.example" : "other@elsewhere.example",
    emailStatus: "Valid", isCatchAll: false, error: null,
  }));
  save("firms", firms);
  save("sites", sites);
  save("emails", emails);
  return { run, save, firms, sites, emails, csv: () => fs.readFileSync(path.join(dir, "investors.csv"), "utf8") };
}

test("out-of-order rows join by website and person, ranking favors fresh capital then valid work email", t => {
  const { run, csv } = fixture(t);
  assert.equal(run().status, 0);
  const result = csv();
  assert.match(result, /^1,c,.*www\.c\.example\/contact/m);
  assert.match(result, /^2,b,.*person@b\.example,Valid,https:\/\/www\.b\.example\/contact/m);
  assert.match(result, /^3,a,/m);
  assert.doesNotMatch(result, /elsewhere/);
  assert.match(run("fetch", "--print-input").stdout, /Ready to rank/);
});

test("reject a foreign scraper row anywhere, stale joins and wrong Actor IDs", t => {
  const { run, save, firms, sites, emails } = fixture(t);
  for (const [key, rows] of Object.entries({ firms, sites, emails })) {
    save(key, [...rows.slice(0, 2), { company: "foreign" }]);
    assert.equal(run().status, 6);
    save(key, rows);
  }
  save("emails", [...emails.slice(0, 2), { ...emails[2], input: "Other, b.example" }]);
  assert.equal(run().status, 6);
  save("emails", emails);
  save("sites", [sites[1], sites[1], sites[2]]);
  assert.equal(run().status, 6);
  save("sites", sites);
  save("firms.run", { actorId: "unrelated" });
  assert.equal(run().status, 6);
});

test("a catch-all address is visible but neither counted nor ranked as verified", t => {
  const { save, run, emails, csv } = fixture(t);
  save("emails", emails.map(r => ({ ...r, isCatchAll: true })));
  const result = run();
  assert.equal(result.status, 0);
  assert.match(result.stdout, /0 verified work emails, 1 catch-all/);
  assert.match(csv(), /^3,b,.*person@b\.example,Catch-all/m);
});

test("empty search, missing website and cost caps", t => {
  const { save, run, firms, csv } = fixture(t);
  save("firms", []);
  assert.equal(run().status, 5);
  save("firms", [{ ...firms[0], websiteUrl: null }]);
  assert.equal(run().status, 0);
  assert.match(csv(), /No website/);
  assert.equal(run("fetch", "--print-input", "--limit", "26").status, 2);
  const plan = JSON.parse(run("fetch", "--print-input", "--limit", "1").stdout);
  assert.equal(plan.maxTotalChargeUsd, 0.05);
  assert.equal(plan.input.maxContacts, 1);
});
