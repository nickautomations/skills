# LinkedIn Buyer Signals

Find the potential customers engaging with a LinkedIn profile.

Point it at a person's profile and it reads the public comments under their recent posts, judges each commenter against who you sell to, and writes two files:

- `card.html`: who engages, in segments, and what they care about, with the comments quoted.
- `leads.csv`: the commenters who fit, ranked, with verified work emails for the top of the list.

Playbook page: https://www.nickautomations.com/linkedin-buyer-signals

## Install

```bash
npx skills add nickautomations/skills --skill linkedin-buyer-signals
```

Or, in Claude Code:

```
/plugin marketplace add nickautomations/skills
/plugin install sales-skills@nick-automations-skills
```

## Use

Ask your agent, with the profile and one sentence on who you sell to:

```
Who is engaging with https://www.linkedin.com/in/<handle>? I sell to heads of RevOps at B2B SaaS companies with 50 to 500 people.
```

The agent runs the scripts, reads the commenters, and hands back the two files in `./buyer-signals/<handle>/`.

## Requirements

- Node.js 18+. The scripts use built-ins only; there is no `npm install`.
- An Apify account. The agent uses a token from the environment (`APIFY_TOKEN`), an Apify CLI session, or its own Apify connection, and walks you through sign-in when none exists. Details: [`references/apify-runtime.md`](references/apify-runtime.md).

## Cost

Runs are charged to your Apify account at the Actors' listed prices. The scripts print the most a step can cost before it starts and pass that figure to Apify as a hard ceiling.

| Step | Default | At most |
|---|---|---|
| Posts and comments | 10 posts, 30 comments each | $0.62 |
| Work emails | top 25 leads, charged per verified email | $1.00 |

Both caps rise only when you ask (`--posts`, `--comments`, `--limit`).

## How it works

```
fetch.js posts → process.js build → agent judges → process.js render → fetch.js emails → process.js render
   (Apify)        (schema lock,       (who fits,     (card.html,          (Apify)          (emails merged)
                   digest)             themes)        leads.csv)
```

Scripts do everything measurable. The agent does one thing: reads the digest and judges who fits.

## Source Actors

- [`capable_cauldron/linkedin-profile-posts-comments-scraper`](https://apify.com/capable_cauldron/linkedin-profile-posts-comments-scraper): public posts and comment threads. No cookies, no LinkedIn login.
- [`capable_cauldron/verified-work-email-finder`](https://apify.com/capable_cauldron/verified-work-email-finder): work email by LinkedIn profile URL.

Both are pinned by ID in `scripts/lib/playbook.js`. `process.js` checks every row against their output and rejects a file from any other source.

## Files

```
linkedin-buyer-signals/
├── SKILL.md
├── README.md
├── references/apify-runtime.md   # synced from shared/ at the repo root
└── scripts/
    ├── fetch.js                  # runs the pinned Actors
    ├── process.js                # schema lock, digest, ranking, card and CSV
    └── lib/
        ├── playbook.js           # Actor IDs, handle parsing, paths
        └── apify.js              # synced from shared/ at the repo root
```

## License

Apache 2.0, same as the repository.
