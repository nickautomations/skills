"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const job = {
  companyInput: "example.com", jobId: "123", ats: "greenhouse", boardToken: "example", title: "Marketing lead",
  url: "https://example.com/job", description: "Coordinate webinar follow-up", postedAt: null, scrapedAt: "2026-12-12",
};
const site = {
  domain: "example.com", website: "https://example.com/", status: "OK", error: null,
  pagesScanned: 1, scrapedAt: "2026-12-12", technologyNames: ["Demo CRM", "Other"],
  categories: ["CRM", "Unrelated"], technologies: [
    { name: "Demo CRM", categories: ["CRM"], evidence: "CRM form" },
    { name: "Other", categories: ["Unrelated"], evidence: "Other marker" },
  ],
};

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "call-brief-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const dir = path.join(cwd, "sales-call-brief", "example.com");
  fs.mkdirSync(dir, { recursive: true });
  const write = (name, value) => fs.writeFileSync(path.join(dir, name + ".json"), JSON.stringify(value));
  const read = name => fs.readFileSync(path.join(dir, name), "utf8");
  const call = (step, script = "process", ...args) => spawnSync(process.execPath, [
    path.join(__dirname, "../scripts/" + script + ".js"), step, "example.com", ...args,
  ], { cwd, encoding: "utf8" });
  write("marketing", [site]);
  write("jobs", [job]);
  return { call, read, write };
}

test("both sources ground distinct questions, hide unrelated tools and escape notes", t => {
  const { call, read, write } = fixture(t);
  assert.equal(call("digest").status, 0);
  const evidence = JSON.parse(read("evidence.json"));
  assert.deepEqual(evidence.map(r => r.label), ["Demo CRM", "Marketing lead"]);
  const questions = evidence.map(r => ({ id: r.id, quote: r.excerpt,
    hypothesis: "=2+2<script>", question: "How do you decide who follows up?" }));
  write("questions", { questions });
  assert.equal(call("render").status, 0);
  assert.match(read("brief.html"), /Demo CRM \(CRM\)/);
  assert.doesNotMatch(read("brief.html"), /<script>|Other marker/);
  assert.match(read("evidence.csv"), /'=2\+2/);
  questions[1].quote = "invented";
  write("questions", { questions });
  assert.equal(call("render").status, 6);
  write("questions", { questions: [questions[0], questions[0]] });
  assert.equal(call("render").status, 6);
});

test("one usable source is enough, no matches stop before drafting", t => {
  const { call, read, write } = fixture(t);
  write("marketing", []);
  assert.equal(call("digest").status, 0);
  const [r] = JSON.parse(read("evidence.json"));
  write("questions", { questions: [{ id: r.id, quote: r.excerpt,
    hypothesis: "Two teams may share ownership.", question: "Who follows up?" }] });
  assert.equal(call("render").status, 0);
  assert.match(read("brief.html"), /No matching homepage tools/);
  write("jobs", []);
  assert.equal(call("digest").status, 5);
});

test("reject foreign rows, nested mismatches, wrong companies and Actor manifests", t => {
  const { call, write } = fixture(t);
  for (const bad of [{ unrelated: 1 }, { ...job, companyInput: "other.example" }]) {
    write("jobs", [job, bad]);
    assert.equal(call("digest").status, 6);
  }
  write("jobs", [job]);
  write("marketing", [{ ...site, technologies: [site.technologies[0], {}] }]);
  assert.equal(call("digest").status, 6);
  write("marketing", [site]);
  write("jobs.run", { actorId: "other", domain: "example.com" });
  assert.equal(call("digest").status, 6);
});

test("input previews include spend and row caps without running either Actor", t => {
  const { call } = fixture(t);
  const preview = step => JSON.parse(call(step, "fetch", "--print-input").stdout);
  assert.equal(preview("jobs").input.maxJobsPerCompany, 8);
  assert.equal(preview("marketing").input.maxPagesPerWebsite, 1);
  assert.equal(preview("marketing").maxTotalChargeUsd + preview("jobs").maxTotalChargeUsd, 0.02);
});
