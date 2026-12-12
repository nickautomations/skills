# GTM Hiring Signals

Give your agent one to five company domains. It returns an HTML brief and CSV ranked by open go-to-market roles, with a linked posting behind each suggested hiring pressure and contact routes where available.

```bash
npx skills add nickautomations/skills --skill gtm-hiring-signals
```

Try “Compare GTM hiring signals for stripe.com and figma.com.” You need Node.js 18+ and an Apify connection. Your Apify account pays for enrichment, a separately billed website contact crawl, job listings and email checks. Named work email searches are optional and require approval.

The score adds 7 points per unique linked posting up to 10, plus 10 per role family up to 3. A score of 100 means the sample reached both caps. Unsupported boards can return no jobs. Scores describe the sample, and hypotheses need confirmation. Mail routing checks cannot establish that a particular inbox exists.

[See a sample](https://www.nickautomations.com/gtm-hiring-signals). Run offline tests with `node --test scripts/test.js`.
