# Investor Matchlist

Find firms that list both your industry and your round. Get a ranked CSV with a named contact per firm, the firm's typical check when available, a work address when found (catch-all results are flagged and excluded from verified counts) and a contact page when available.

## Install

Requires Node.js 18+ and an Apify account. Replace `codex` with your agent's name.

```sh
npx -y skills@1.10.1 add nickautomations/skills --skill investor-matchlist -g -a codex -y
```

Ask your agent to “Find three investors for a climate startup raising a seed round.” See [supported industries and stages](scripts/lib/filters.json) and the [runtime guide](references/apify-runtime.md).

## Run directly

From a private working directory, point `SKILL` at the installed folder.

```sh
node "$SKILL/scripts/fetch.js" Climate "Seed Round"
node "$SKILL/scripts/process.js" Climate "Seed Round"
```

This writes `investor-matchlist/climate-seed-round-3/investors.csv`. The default run costs at most $0.29. Add `--limit 1` through `--limit 25` to both commands to change the cap. The script reuses saved data. A new directory starts a new paid search that skips previously delivered contacts. Keep the raw data and CSV private.

The order favors a fresh capital flag, a verified work address, fewer listed industries, then database rank. A listed check size describes the firm across its investments. The list does not predict a particular check or response.

Run offline tests with `node --test "$SKILL/tests/matchlist.test.js"`.
