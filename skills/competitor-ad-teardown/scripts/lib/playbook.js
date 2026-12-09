"use strict";
/*
 * playbook.js — what fetch.js and process.js share inside this one skill:
 * the pinned Actors, domain and brand parsing, the test for which ads belong
 * to the competitor, and the run folder layout.
 */

const path = require("path");
const { domainToUnicode } = require("url");
const { EXIT, ScriptError } = require("./apify.js");

// The only Actors this skill runs. process.js locks its input to their output.
const ACTORS = {
  ads: { id: "ZFmaBgW3NjCgMv8d8", name: "capable_cauldron/multi-channel-ad-intelligence" },
  stack: { id: "LjAH7Ix9LrdwhOnxE", name: "capable_cauldron/website-tech-stack-detector" },
};

const PLATFORMS = ["meta", "google", "linkedin", "tiktok"];
const PLATFORM_LABEL = { meta: "Meta", google: "Google", linkedin: "LinkedIn", tiktok: "TikTok" };

// "https://www.Acme.com/pricing?x=1" -> "acme.com"; anything unparseable -> null.
function hostOf(url) {
  try {
    const raw = String(url || "").trim();
    if (!raw) return null;
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch (_) {
    return null;
  }
}

// Accepts a URL or a bare domain and returns the host without "www.".
function parseDomain(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new ScriptError(EXIT.USAGE, "Missing the competitor's domain (for example acme.com).");
  const host = hostOf(raw);
  if (!host || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]+$/.test(host)) {
    throw new ScriptError(EXIT.USAGE, `"${raw}" does not look like a website domain. Pass the competitor's domain, for example acme.com.`);
  }
  return host;
}

// Second-level suffixes where the name sits one label further left ("acme.co.uk").
const TWO_PART_SUFFIX = /\.(co|com|org|net|ac|gov|edu)\.[a-z]{2}$/;

// "acme.com" -> "acme", "shop.acme.co.uk" -> "acme": the name ad libraries are searched for.
function brandOf(domain) {
  const labels = (domainToUnicode(domain) || domain).split(".");
  return labels[labels.length - (TWO_PART_SUFFIX.test(domain) ? 3 : 2)] || labels[0];
}

const nameKey = (value) => String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

// An ad is the competitor's own when its advertiser carries the brand name (or one of the
// extra names the user confirmed), or when it sends people to the competitor's domain.
// Everything else in a keyword search is another advertiser mentioning the brand.
function isOwnAd(row, brand, domain, also) {
  const advertiser = nameKey(row.advertiserName);
  if (advertiser && [brand].concat(also || []).some((name) => nameKey(name) === advertiser)) return true;
  const hosts = (Array.isArray(row.landingUrls) ? row.landingUrls : []).map(hostOf);
  if (row.extras && typeof row.extras.caption === "string") hosts.push(hostOf(row.extras.caption));
  return hosts.some((host) => host && (host === domain || host.endsWith(`.${domain}`)));
}

// What the newest run that searched a library reported for it. `runs` is the ad manifest:
// the first fetch, then one entry per retry.
function latestReport(runs, platform) {
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    const found = (Array.isArray(runs[i].platforms) ? runs[i].platforms : []).find((r) => r && r.platform === platform);
    if (found) return { errors: [], ...found };
  }
  return { platform, errors: [], unknown: true };
}

// Deliverables sit in <dir>; everything the scripts pass to each other sits in <dir>/work.
function paths(domain, dirFlag) {
  const dir = path.resolve(dirFlag || path.join("ad-teardown", domain));
  const work = path.join(dir, "work");
  return {
    dir,
    work,
    adsRaw: path.join(work, "ads.raw.json"),
    adsRun: path.join(work, "ads.run.json"),
    digest: path.join(work, "ads.json"),
    stackRaw: path.join(work, "stack.raw.json"),
    stackRun: path.join(work, "stack.run.json"),
    judgments: path.join(work, "judgments.json"),
    teardown: path.join(dir, "teardown.html"),
    csv: path.join(dir, "ads.csv"),
  };
}

module.exports = { ACTORS, PLATFORMS, PLATFORM_LABEL, hostOf, parseDomain, brandOf, nameKey, isOwnAd, latestReport, paths };
