# Competitor Ad Teardown

See the ads a competitor is running right now, sorted into the arguments they are making.

Point it at a competitor's domain and it searches the public ad libraries (Meta, Google, LinkedIn, TikTok) for their live ads, groups them into angles, reads the technology behind the pages the ads send people to, and writes two files:

- `teardown.html`: the angles with their share of ads, where they advertise, their longest-running ads, the landing pages and what they are built with, and what to take from it.
- `ads.csv`: every live ad behind the teardown, one row each, with its angle, copy, button, landing page, start date and library link.

Playbook page: https://www.nickautomations.com/competitor-ad-teardown

## Install

```bash
npx skills add nickautomations/skills --skill competitor-ad-teardown
```

Or, in Claude Code:

```
/plugin marketplace add nickautomations/skills
/plugin install research-skills@nick-automations-skills
```

## Use

Ask your agent, with the competitor's domain:

```
Tear down the ads acme.com is running.
```

The agent runs the scripts, reads the creatives, names the angles, and hands back the two files in `./ad-teardown/<domain>/`.

## Requirements

- Node.js 18+. The scripts use built-ins only; there is no `npm install`.
- An Apify account. The agent uses a token from the environment (`APIFY_TOKEN`), an Apify CLI session, or its own Apify connection, and walks you through sign-in when none exists. Details: [`references/apify-runtime.md`](references/apify-runtime.md).

## Cost

Runs are charged to your Apify account at the Actors' listed prices. The scripts print the most a step can cost before it starts and pass that figure to Apify as a hard ceiling.

| Step | Default | At most |
|---|---|---|
| Live ads | 50 ads from each of 4 ad libraries | $0.39 |
| Landing pages | 6 sites | $0.02 |

Both caps rise only when you ask (`--limit`, `--sites`).

## What it can and cannot see

The ad libraries publish the ads, not their results. The teardown shows copy, format, button, landing page and, where the library gives one, a start date. It does not show spend, impressions or conversions.

Each library publishes different fields: Meta gives copy, button, landing page and start date; LinkedIn gives copy; Google gives the landing page and dates without copy; TikTok's library covers ads shown in Europe. A library that does not answer on a given run is marked "could not be searched" in the teardown; `fetch.js ads <domain> --retry` searches only those again.

## How it works

```
fetch.js ads → process.js build → fetch.js stack → agent names angles → process.js render
  (Apify)       (schema lock,       (Apify)          (judgments.json)     (teardown.html,
                 own ads, digest)                                           ads.csv)
```

Scripts do everything measurable. The agent does one thing: reads the creatives and names the angles.

## Source Actors

- [`capable_cauldron/multi-channel-ad-intelligence`](https://apify.com/capable_cauldron/multi-channel-ad-intelligence): live ads from four public ad libraries by brand name.
- [`capable_cauldron/website-tech-stack-detector`](https://apify.com/capable_cauldron/website-tech-stack-detector): the technology behind a website.

Both are pinned by ID in `scripts/lib/playbook.js`. `process.js` checks every row against their output and rejects a file from any other source.

## Files

```
competitor-ad-teardown/
├── SKILL.md
├── README.md
├── references/apify-runtime.md   # synced from shared/ at the repo root
└── scripts/
    ├── fetch.js                  # runs the pinned Actors
    ├── process.js                # schema lock, digest, teardown and CSV
    └── lib/
        ├── playbook.js           # Actor IDs, domain parsing, paths
        ├── apify.js              # synced from shared/ at the repo root
        └── kit.js                # synced from shared/ at the repo root
```

## License

Apache 2.0, same as the repository.
