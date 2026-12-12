# Sales Call Brief

Prepare up to three questions for a meeting with one company. Each question has a source, a short piece of evidence and a hypothesis to test. The HTML brief opens in a browser. The CSV gives you one row per question.

[Try the prompt](https://www.nickautomations.com/sales-call-brief) or install the skill in your project with Node.js 18+.

```sh
npx -y skills@1.10.1 add nickautomations/skills --skill sales-call-brief -a codex -y
```

Replace `codex` with your agent. Ask it to “Prepare a sales call brief for figma.com. I want to understand how event leads reach sales.”

## What goes into it

- `capable_cauldron/website-tech-stack-detector` checks a homepage for business tools such as email marketing, CRM and live chat. A tag can be stale.
- `capable_cauldron/ats-jobs-scraper` returns up to eight listings in marketing, customer success or sales operations. Listings can close and some companies use unsupported job boards.
- Your agent reads the filtered evidence and drafts questions. The renderer validates the selected sources and quotes, then writes `brief.html` and `evidence.csv` in `sales-call-brief/<domain>/`. If both sources are empty it stops.

The two searches have a combined cap of $0.02 on your Apify plan. Each fetch reuses its saved rows in the same working directory. A new directory starts a new paid search. See [the runtime](references/apify-runtime.md) for authentication and [SKILL.md](SKILL.md) for the commands.

Run the offline checks with `node --test tests/*.test.js`.
