# LinkedIn Content Brief

Pick a topic and get up to three ideas for your next LinkedIn post. Each idea has a question, a summary of what prompted it, something concrete to show and links to the public discussion.

[Try the copy prompt](https://www.nickautomations.com/linkedin-content-brief) or install with Node.js 18+.

```sh
npx skills add nickautomations/skills --skill linkedin-content-brief
```

## Examples

- “Plan posts about AI agents. Pick questions I can answer with a small demo.”
- “Build a content brief about customer onboarding for a founder who wants to share a real example.”
- “What could I write about sales forecasting? Start with objections in recent LinkedIn threads.”

## What runs

The [skill](SKILL.md) uses the [shared runtime](references/apify-runtime.md) with an existing Apify connection or session. Each new search costs up to $0.11.

1. `capable_cauldron/linkedin-post-search-scraper` returns up to ten posts from the past month, ordered by relevance. The processor skips reposts, empty text and LinkedIn group posts. Group links use a separate identifier that the comments Actor cannot open. If nothing eligible remains, the search stops before the comments step.
2. `capable_cauldron/linkedin-post-comments-scraper` reads up to ten comments on each of the three remaining posts with the highest reported comment counts. It requests no replies or reactions.
3. The agent reads the sample, paraphrases relevant points and proposes questions. The renderer verifies the source IDs against the original data and writes `content-brief.html` and `ideas.csv`. Empty comment threads still allow post-based ideas.

The brief is a starting point for editorial research. It cannot tell you how common a problem is or predict engagement. Raw datasets under `work/` may contain personal details. Keep them private. Use the same output folder only to resume the same search.

## Offline checks

From this folder, run `node --test tests/*.test.js`. The tests use local fixtures only.
