"use strict";

const path = require("node:path");
const { EXIT, ScriptError, parseArgs } = require("./apify.js");

const categories = [
  "CRM", "Marketing automation", "Live chat", "Customer support", "Scheduling",
  "Email marketing", "Advertising", "Analytics", "Ecommerce", "Payments",
];

const actors = {
  marketing: {
    id: "LjAH7Ix9LrdwhOnxE", name: "capable_cauldron/website-tech-stack-detector",
    input: domain => ({ startUrls: [{ url: "https://" + domain }], technologyFilter: categories, maxPagesPerWebsite: 1 }),
  },
  jobs: {
    id: "FGoHLpOxzGSsekf7h", name: "capable_cauldron/ats-jobs-scraper",
    input: domain => ({ companies: [domain], keywords: ["marketing", "customer success", "sales operations", "revenue operations", "demand generation"],
      maxJobsPerCompany: 8, includeDescription: true }),
  },
};

function options(argv, commands, flagsAllowed = []) {
  const { positional, flags } = parseArgs(argv, flagsAllowed);
  const [command, value = ""] = positional;
  const domain = value.toLowerCase().replace(/^www\./, "");
  if (positional.length !== 2 || !commands.includes(command) || domain.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain) ||
      Object.keys(flags).some(k => !flagsAllowed.includes(k))) {
    throw new ScriptError(EXIT.USAGE, "Choose " + commands.join(" or ") + " followed by one company domain, e.g. figma.com.");
  }
  return { command, domain, folder: path.join("sales-call-brief", domain), flags };
}

module.exports = { actors, categories, options };
