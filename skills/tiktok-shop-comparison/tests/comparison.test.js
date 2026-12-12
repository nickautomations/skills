"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { actor, request } = require("../scripts/lib/playbook.js");
const ids = ["1234567890123456789", "1234567890123456790"];
const item = productId => ({
  type: "product", region: "US", detailLevel: "detail", productId, title: "Test",
  url: "https://shop.tiktok.com/us/pdp/-/" + productId, shopName: "Test shop",
  priceCurrent: 12, priceOriginal: 15, discountPercent: 20, priceMasked: false, currency: "USD", priceSource: "detail",
  soldCount: 2, rating: 4, reviewCount: 10, ratingDistribution: { 1: 1, 2: 2, 3: 0, 4: 0, 5: 7 },
  inStock: true, variants: [], scrapedAt: "2026-01-01T00:00:00Z",
});

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "shop-check-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const { folder, rowsFile, manifest } = request(ids);
  const run = (script, ...args) => spawnSync(process.execPath, [path.join(__dirname, "../scripts/", script + ".js"), ...args], { cwd, encoding: "utf8" });
  fs.mkdirSync(path.join(cwd, folder, "work"), { recursive: true });
  const save = (file, obj) => fs.writeFileSync(path.join(cwd, file), JSON.stringify(obj));
  return {
    run,
    process(rows, source) {
      save(rowsFile, rows);
      if (source) save(manifest, source);
      return run("process", ...ids);
    },
    read: file => fs.readFileSync(path.join(cwd, folder, file), "utf8"),
  };
}

test("only distinct US product IDs or full product links go to the pinned Actor", t => {
  const { run } = fixture(t);
  const preview = run("fetch", "https://shop.tiktok.com/us/pdp/name/" + ids[0] + "?tracking=1", ids[1], "--print-input");
  const plan = JSON.parse(preview.stdout);
  assert.equal(plan.actorId, "bfajn2doeeBs6tYw4");
  assert.equal(plan.maxTotalChargeUsd, 0.03);
  assert.equal(plan.input.maxItems, 2);
  assert.equal(plan.input.includeShoppableVideos, false);
  assert.deepEqual(plan.input.productUrls, ids);
  for (const args of [[ids[0]], [ids[0], ids[0]], [ids[0], "https://unrelated.com/shop/pdp/" + ids[1]],
    [ids[0], "https://shop.tiktok.com/uk/pdp/a/" + ids[1]], [ids[0], "https://shop.tiktok.com/us/store/a/" + ids[1]]]) {
    assert.equal(run("fetch", ...args, "--print-input").status, 2);
  }
});

test("reject foreign rows anywhere, wrong product links and stale manifests", t => {
  const { process } = fixture(t);
  for (const invalid of [{ title: "other source" }, item(ids[0]), item("1234567890123456781"),
    { ...item(ids[1]), region: "UK" }, { ...item(ids[1]), url: item(ids[0]).url },
    { ...item(ids[1]), ratingDistribution: { 1: -1 } }]) {
    const result = process([item(ids[0]), invalid]);
    assert.equal(result.status, 6);
    assert.match(result.stderr, /SCHEMA_LOCK/);
  }
  assert.equal(process(ids.map(item), { actorId: "other" }).status, 6);
  assert.equal(process(ids.map(item), { actorId: actor.id, input: { productUrls: [ids[1]] } }).status, 6);
});

test("input order, price gap, low share, safe HTML and CSV", t => {
  const { process, read } = fixture(t);
  const result = process([{ ...item(ids[1]), priceCurrent: 15.5 }, { ...item(ids[0]), title: "=2+2<script>" }]);
  assert.equal(result.status, 0);
  const html = read("comparison.html");
  assert.match(html, /\$3\.50 separates/);
  assert.match(html, /3 \(30\.0%\)/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(read("products.csv").split("\n")[1], /,'=2\+2/);
});

test("partial, masked, mismatched rating totals and empty results stay explicit", t => {
  const { process, read, run } = fixture(t);
  assert.equal(process([]).status, 5);
  assert.equal(process([{ ...item(ids[1]), priceMasked: true, reviewCount: 8 }]).status, 0);
  const html = read("comparison.html");
  assert.match(html, /No public details returned/);
  assert.match(html, /Hidden price/);
  assert.doesNotMatch(html, /30\.0%|\$12/);
  assert.match(read("products.csv"), /Hidden price,,,,In stock/);
  assert.match(run("fetch", ...ids).stdout, /SKIP/);
});
