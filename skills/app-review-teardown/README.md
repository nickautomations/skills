# App Review Teardown

See what an app's unhappy users complain about, side by side with its rivals.

Name an app and up to three rivals and it reads the newest 1 to 3 star App Store reviews of each, groups the complaints into themes, and writes two files:

- `pain-matrix.html`: a matrix of complaint themes against apps with each app's share of reviews per theme, the opening each theme leaves with an example review, each app's rating and most complained-about versions, and what to take from it.
- `reviews.csv`: every review behind the matrix, one row each, with its theme, stars, title, text, app version, date and helpful votes. No reviewer names.

Playbook page: https://www.nickautomations.com/app-review-teardown

## Install

```bash
npx skills add nickautomations/skills --skill app-review-teardown
```

Or, in Claude Code:

```
/plugin marketplace add nickautomations/skills
/plugin install research-skills@nick-automations-skills
```

## Use

Ask your agent, with the apps:

```
What do users complain about in Acme Notes compared with Beta Notes?
```

App Store links work best: a name finds the App Store's closest match. The agent runs the scripts, reads the reviews, names the themes, and hands back the two files in `./app-pain/<first app>/`.

## Requirements

- Node.js 18+. The scripts use built-ins only; there is no `npm install`.
- An Apify account. The agent uses a token from the environment (`APIFY_TOKEN`), an Apify CLI session, or its own Apify connection, and walks you through sign-in when none exists. Details: [`references/apify-runtime.md`](references/apify-runtime.md).

## Cost

Runs are charged to your Apify account at the Actor's listed price, $0.0002 per review returned. The script prints the most a run can cost before it starts and passes that figure to Apify as a hard ceiling.

| Default | At most |
|---|---|
| 100 reviews per app, US App Store | $0.02 per app |

`--reviews <20-500>` and `--countries gb,de` raise it, only when you ask.

## What it can and cannot see

The App Store publishes each review's stars, title, text, app version and date. The matrix reads only 1 to 3 star reviews, taken from each app's newest 500 reviews per store, so it shows what goes wrong for the people who write, not how many users are happy. An app with no low ratings in that window is named as such and left out of the matrix.

## How it works

```
fetch.js reviews → process.js build → agent names themes → process.js render
    (Apify)         (schema lock,        (judgments.json)     (pain-matrix.html,
                     digest)                                     reviews.csv)
```

Scripts do everything measurable. The agent does one thing: reads the reviews and names the complaints.

## Source Actor

- [`capable_cauldron/app-store-reviews-scraper`](https://apify.com/capable_cauldron/app-store-reviews-scraper): App Store reviews by app link, id, bundle id or name, filtered by stars.

It is pinned by ID in `scripts/lib/playbook.js`. `process.js` checks every row against its output and rejects a file from any other source.

## Files

```
app-review-teardown/
├── SKILL.md
├── README.md
├── references/apify-runtime.md   # synced from shared/ at the repo root
└── scripts/
    ├── fetch.js                  # runs the pinned Actor
    ├── process.js                # schema lock, digest, matrix and CSV
    └── lib/
        ├── playbook.js           # Actor ID, app parsing, paths
        ├── apify.js              # synced from shared/ at the repo root
        └── kit.js                # synced from shared/ at the repo root
```

## License

Apache 2.0, same as the repository.
