"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { actor, request, productId } = require("./lib/playbook.js");
const { run, EXIT, ScriptError } = require("./lib/apify.js");
const kit = require("./lib/kit.js");
const { escapeHtml: h, oneOf, isString, isFlag, isObject } = kit;

const count = n => Number.isSafeInteger(n) && n >= 0;
const optional = check => v => v === null || check(v);
const amount = optional(n => Number.isFinite(n) && n >= 0);
const shape = {
  type: oneOf("product"), region: oneOf("US"), detailLevel: oneOf("detail"),
  productId: v => isString(v) && /^\d{17,20}$/.test(v),
  url: v => isString(v) && v.startsWith("https://") && !!productId(v),
  title: isString, shopName: kit.isText,
  currency: oneOf("USD", null), priceCurrent: amount, priceOriginal: amount,
  priceMasked: kit.isBoolean, priceSource: kit.isText, discountPercent: v => amount(v) && v <= 100,
  inStock: isFlag, soldCount: optional(count), rating: v => amount(v) && v <= 5,
  reviewCount: optional(count),
  ratingDistribution: d => isObject(d) && Object.entries(d).every(([key, n]) => /^[1-5]$/.test(key) && count(n)),
  variants: v => Array.isArray(v) && v.every(x => isObject(x) && isString(x.name) && kit.isTextList(x.values)),
  scrapedAt: v => isString(v) && Number.isFinite(Date.parse(v)),
};

function load({ rowsFile, manifest, ids }) {
  const runs = kit.lockManifest(manifest, actor);
  if (fs.existsSync(manifest) && (runs.length !== 1 || JSON.stringify(runs[0].input?.productUrls) !== JSON.stringify(ids))) {
    throw kit.schemaError(manifest, actor, ["The run does not match the requested products."]);
  }
  const rows = kit.readArray(rowsFile, "Run fetch.js first.");
  const index = new Map();
  kit.lockRows(rows, shape, rowsFile, actor, (row, label) => {
    if (!ids.includes(row.productId) || index.has(row.productId) || productId(row.url) !== row.productId) {
      return [label + " has a duplicate, unexpected or mismatched product ID."];
    }
    index.set(row.productId, row);
    return [];
  });
  if (!rows.length) throw new ScriptError(EXIT.EMPTY, "NO_ROWS: no public product details returned.");
  return ids.map(id => compareRow(id, index.get(id)));
}

const dollars = value => "$" + value.toFixed(2);
const format = n => n == null ? "Unknown" : n.toLocaleString("en-US");
function compareRow(id, row) {
  const link = "https://shop.tiktok.com/us/pdp/-/" + id;
  if (!row) return { id, link, status: "Missing" };
  const dist = row.ratingDistribution;
  const total = Object.values(dist).reduce((a, b) => a + b, 0);
  const complete = Object.keys(dist).length === 5 && total > 0 && total === row.reviewCount;
  const low = complete ? dist[1] + dist[2] : null;
  const visible = !row.priceMasked && row.currency === "USD" && row.priceCurrent !== null;
  return {
    id, link, title: row.title, shop: row.shopName, timestamp: row.scrapedAt,
    options: row.variants.map(v => v.name + " (" + v.values.join(", ") + ")").join(" | "),
    status: row.priceMasked ? "Hidden price" : visible ? "Listed" : "Unknown price",
    price: visible ? row.priceCurrent : null, original: visible ? row.priceOriginal : null,
    discount: visible ? row.discountPercent : null,
    stock: row.inStock === null ? "Unknown" : row.inStock ? "In stock" : "Out of stock",
    sold: row.soldCount, rating: row.rating, reviews: row.reviewCount,
    low, share: complete ? (100 * low / total).toFixed(1) + "%" : null,
  };
}

function summary(rows) {
  const priced = rows.filter(r => r.price != null);
  if (priced.length < 2) return "Fewer than two prices are visible. Check the listings before comparing prices.";
  const prices = priced.map(r => r.price);
  const spread = Math.max(...prices) - Math.min(...prices);
  return spread < 0.005 ? "The visible listing prices match." :
    dollars(spread) + " separates the highest and lowest visible prices across " + priced.length + " listings.";
}

function table(rows) {
  const columns = [
    ["Listing price", r => r.price == null ? r.status : dollars(r.price)],
    ["Original price", r => r.original == null ? "Unknown" : dollars(r.original)],
    ["Discount", r => r.discount == null ? "Unknown" : r.discount + "%"],
    ["Availability", r => r.stock],
    ["Units sold", r => format(r.sold)],
    ["Rating", r => r.rating == null ? "Unknown" : r.rating + " / 5"],
    ["Reviews", r => format(r.reviews)],
    ["1 or 2 stars", r => r.share ? format(r.low) + " (" + r.share + ")" : "Unknown"],
  ];
  const header = rows.map((r, i) => '<th scope="col"><a href="#p' + i + '">Product ' + (i + 1) + '</a></th>').join("");
  const body = columns.map(([metric, get]) => '<tr><th scope="row">' + metric + '</th>' +
    rows.map(r => "<td>" + (r.status === "Missing" ? "—" : h(get(r))) + "</td>").join("") + "</tr>").join("");
  return '<div class="scroll" tabindex="0" role="region" aria-label="Product comparison"><table><thead><tr><th scope="col">Metric</th>' +
    header + "</tr></thead><tbody>" + body + "</tbody></table></div>";
}

function card(row, i) {
  const meta = row.status === "Missing" ? "No public details returned" :
    [row.shop, row.options, row.timestamp].filter(Boolean).join(" · ");
  return '<div class="seg" id="p' + i + '"><h3>Product ' + (i + 1) + ' · <a href="' + row.link + '">' +
    h(row.title || row.id) + "</a></h3><p>" + h(meta) + "</p></div>";
}

run(async () => {
  const opts = request(process.argv.slice(2));
  const rows = load(opts);
  const sheet = path.join(opts.folder, "comparison.html");
  const csv = path.join(opts.folder, "products.csv");
  kit.writeCsv(csv, ["product_url", "title", "shop", "options", "status", "price_usd", "original_usd", "discount_pct",
    "stock", "units_sold", "rating", "reviews", "low_reviews", "low_share", "captured_at"],
    rows.map(r => [r.link, r.title, r.shop, r.options, r.status, r.price, r.original, r.discount,
      r.stock, r.sold, r.rating, r.reviews, r.low, r.share, r.timestamp]));
  const title = "TikTok Shop product comparison";
  fs.writeFileSync(sheet, kit.sheetPage({
    title,
    sheets: ['<p class="eyebrow">US storefront · ' + rows.length + ' products requested</p><h1>' + title +
      '</h1><p>' + summary(rows) + '</p>' + table(rows) + rows.map(card).join("")],
    css: '.scroll{overflow:auto;margin:24px 0}table{width:100%;border-collapse:collapse}th,td{padding:10px;white-space:nowrap;text-align:right;border-bottom:1px solid var(--line)}th:first-child{text-align:left}thead{background:var(--card)}a{color:var(--burnt)}.seg{overflow-wrap:anywhere}',
    foot: "Compare the same quantity and variant before setting a price. The table shows advertised prices before checkout. Units sold are cumulative. Low-star share uses one- and two-star counts only when the breakdown adds up to the review total.",
  }));
  const missing = rows.filter(r => r.status === "Missing").map(r => r.id);
  if (missing.length) console.log("No data for " + missing.join(", "));
  console.log("Wrote " + sheet + " and " + csv);
});
