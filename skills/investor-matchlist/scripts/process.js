"use strict";

const { run } = require("./lib/apify.js");
const { writeCsv, hostOf, plural } = require("./lib/kit.js");
const { options, search, enrichment, read, domainOf } = require("./lib/playbook.js");

function rank(firms, sites, emails) {
  const bySite = new Map(sites.map(row => [hostOf(row.website), row]));
  const byPerson = new Map(emails.map(row => [row.input, row]));
  return firms.map(firm => {
    const domain = domainOf(firm);
    const site = bySite.get(domain);
    const lookup = byPerson.get(firm.contactName.trim() + ", " + domain);
    const valid = lookup?.found && !lookup.error && lookup.emailStatus === "Valid" &&
      lookup.email?.toLowerCase().endsWith("@" + domain);
    const contactPage = site?.contactPages.find(url => /^https?:\/\//i.test(url) && hostOf(url) === domain);
    return {
      firm, domain, contactPage,
      siteStatus: site?.status ?? "No website",
      workEmail: valid ? lookup.email : "",
      emailStatus: valid ? (lookup.isCatchAll ? "Catch-all" : "Valid") :
        lookup?.error ? "Lookup failed" : lookup ? "Unverified" : "No website",
    };
  }).sort((a, b) =>
    Number(b.firm.freshCapital) - Number(a.firm.freshCapital) ||
    Number(b.emailStatus === "Valid") - Number(a.emailStatus === "Valid") ||
    a.firm.industries.length - b.firm.industries.length ||
    a.firm.searchRank - b.firm.searchRank);
}

run(async () => {
  const opts = options(process.argv.slice(2));
  const firms = read(opts, search(opts));
  const [sites = [], emails = []] = enrichment(firms).map(plan => read(opts, plan));
  const ranked = rank(firms, sites, emails);
  const file = opts.folder + "/investors.csv";
  writeCsv(file, [
    "rank", "firm", "industry", "stage", "fresh_capital_flag", "industry_count", "typical_check",
    "contact", "work_email", "email_status", "contact_page", "website", "site_status", "search_rank",
  ], ranked.map(({ firm, domain, contactPage, siteStatus, workEmail, emailStatus }, i) => [
    i + 1, firm.investorName, opts.industry, opts.stage, firm.freshCapital, firm.industries.length,
    firm.sweetSpot, firm.contactName, workEmail, emailStatus, contactPage, domain && "https://" + domain,
    siteStatus, firm.searchRank,
  ]));
  console.log("Schema lock passed. Wrote " + file);
  console.log(plural(ranked.length, "firm", "firms") + ", " +
    plural(ranked.filter(r => r.emailStatus === "Valid").length, "verified work email", "verified work emails") + ", " +
    ranked.filter(r => r.emailStatus === "Catch-all").length + " catch-all, " +
    "contact pages found: " + ranked.filter(r => r.contactPage).length + ".");
});
