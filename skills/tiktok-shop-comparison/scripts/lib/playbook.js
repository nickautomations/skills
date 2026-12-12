"use strict";
const path = require("node:path");
const { EXIT, ScriptError } = require("./apify.js");

const actor = { id: "bfajn2doeeBs6tYw4", name: "capable_cauldron/tiktok-shop-usa-scraper" };
const cap = 0.03; // 4 GB start at $0.005/GB plus up to five products at $0.002 each

function productId(value) {
  if (/^\d{17,20}$/.test(value)) return value;
  return value.match(/^https?:\/\/(?:(?:www|m|shop)\.)?tiktok\.com\/(?:(?:us\/|shop\/)?pdp\/(?:[^/?#]+\/)?|view\/product\/)(\d{17,20})\/?(?:[?#].*)?$/i)?.[1];
}

function request(args) {
  const print = args.includes("--print-input");
  const ids = args.filter(arg => arg !== "--print-input").flatMap(arg => arg.trim().split(/[,\s]+/)).map(productId);
  if (ids.length < 2 || ids.length > 5 || ids.includes(undefined) || new Set(ids).size !== ids.length) {
    throw new ScriptError(EXIT.USAGE, "Provide two to five different US TikTok Shop product URLs or 17–20 digit IDs.");
  }
  const folder = path.join("tiktok-shop-comparison", ids.join("-"));
  return {
    print, folder, ids,
    rowsFile: path.join(folder, "work", "products.json"),
    manifest: path.join(folder, "work", "run.json"),
    input: {
      productUrls: ids, region: "US", maxItems: ids.length, includeProductDetail: true,
      includeShoppableVideos: false, includeShopProducts: false, includeCreatorVideos: false,
      includeRecommendedProducts: false, includeSampleReviews: false, includeRawData: false,
    },
  };
}

module.exports = { actor, cap, request, productId };
