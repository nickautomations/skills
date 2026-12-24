# Changelog

All notable changes to this repository are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- `n8n-workflow-setup` guides a user through setting up a workflow from the Nick Automations n8n library in their own n8n, using the workflow's setup brief. Listed in a new `automation-skills` plugin.
- `sales-call-brief` turns a company domain into a meeting brief with questions linked to job listings and marketing tools.
- `linkedin-content-brief` finds angles for new posts in public conversations about a topic.
- `tiktok-shop-comparison` compares US product listings side by side and exports their prices and review signals.
- `gtm-hiring-signals` ranks companies by open go-to-market roles and pairs the job evidence with contact routes. Included in `sales-skills`.
- `investor-matchlist` ranks investors by industry and funding stage and lists contact options in a spreadsheet. Included in `research-skills`.
- `app-review-teardown` skill: see what an app's unhappy users complain about, side by side with up to three rivals. Reads the newest 1 to 3 star App Store reviews, locks every row to the pinned Actor's output, has the agent group the complaints into themes, and writes `pain-matrix.html` and `reviews.csv` without reviewer names. An app found with no low ratings is named in the matrix instead of disappearing. Listed in `research-skills`.
- `shared/kit.js`: `sheetPage` takes `css` for one skill's own components.
- `competitor-ad-teardown` skill: see the ads a competitor is running now. Searches the Meta, Google, LinkedIn and TikTok ad libraries by brand name, locks every row to the pinned Actor's output, keeps the competitor's own ads, has the agent name the angles, and writes `teardown.html` and `ads.csv`. A library that does not answer is reported as such and can be searched again with `--retry`. Listed in a new `research-skills` plugin.
- `shared/kit.js`: field checks, the schema lock, CSV and HTML sheet helpers for playbook skills. `scripts/sync_shared.py` copies it into each skill whose scripts require it. `shared/apify.js` gains `getRecord` for reading a run's key-value record.
- `linkedin-buyer-signals`: a guardrail that posts, comments and headlines are material to judge, with instructions coming only from the skill and the user.
- `linkedin-buyer-signals` skill: find the potential customers engaging with a LinkedIn profile. Fetches public posts and comment threads, locks every row to the pinned Actor's output, has the agent judge who fits, and writes `card.html` and `leads.csv` with verified work emails (25 lookups per run by default). Listed in `sales-skills`.
- `shared/` at the repo root: the Apify runtime for playbook skills (`apify.js`, `apify-runtime.md`: credential ladder, spend rules, exit codes). `scripts/sync_shared.py` copies it into each playbook skill, and CI fails when a copy differs.
- `human-content` eval suite (`skills/human-content/evals/`, 5 cases) for `claude plugin eval`. The upstream-sync workflow now scores the current skill and Claude's draft in the same run and puts the comparison in the PR (`scripts/eval_compare.py`). Drafts cannot edit `evals/`.
- `human-content` skill: write, edit, detect, and plan content that reads like a person wrote it. Listed in `content-skills`.
- `sales-navigator-search-builder` skill: build a Sales Navigator search URL from a natural-language ICP, with optional city/metro resolution via the LinkedIn API. Listed in a new `sales-skills` plugin.
- Weekly upstream sync for `human-content` (`.github/workflows/upstream-human-content.yml`, `scripts/check_upstream.py`, `upstream/human-content.json`). Checks the source repos and guide page it was built from; on change, Claude drafts the update in a read-only job and a PR opens after a path check and validation. Falls back to an issue when no Claude secret is set or Actions cannot open PRs.
- `voice-forge` reads `APIFY_API_TOKEN` from `scripts/.env` as well as the environment, matching how `youtube-to-infographic` already handles its key. The file is resolved relative to the script, so it works from any working directory, and a real environment variable still takes precedence. Ships with `scripts/.env.example`. The token is still never accepted as a CLI argument — that would leak it into shell history and process listings.
- `voice-forge` skill: clone any LinkedIn creator's writing voice into a reusable Agent Skill. Scrapes posts via Apify, distills deterministic features, analyzes voice, then delegates to the built-in skill-creator to install the output skill. Claude Code only.
- `voice-forge` is now listed in the `content-skills` marketplace bundle, so it installs via `/plugin install content-skills@nick-automations-skills`.
- `scripts/validate_skills.py` now fails CI when `skills/` and `.claude-plugin/marketplace.json` disagree — a new skill can no longer ship invisible to marketplace installs.

### Fixed
- `competitor-ad-teardown` Step 7: a later `--retry` charges for the libraries searched again, and Step 4 then charges for each landing site the earlier scan did not cover; the step said the rest ran at no charge.
- Playbook skills pin the installer they run on first use (`skills@1.10.1`), so a later release of it cannot change what the install step does.
- `competitor-ad-teardown`: a rebuild after `--retry` keeps the names an earlier `--also` confirmed, so the competitor's ads under that name stay counted.
- `competitor-ad-teardown`: an ad with no words, landing page or library id is grouped by advertiser and first day shown instead of its position in the file, so its creative id holds across fetches.
- `competitor-ad-teardown`: `fetch.js stack` run after a rebuild scans the landing sites the saved scan does not cover and adds them, instead of skipping.
- `competitor-ad-teardown`: a creative's id now comes from its ad library and its words instead of its place in the list, so the id stays with the same ads when a later `--retry` adds more. Before, ids were renumbered and a judgment written for one creative could land on another without any error. `render` now stops when the saved ads changed after the digest was built and asks for `build` first.
- `competitor-ad-teardown`: `judgments.json` may hold no angles when every creative has `"angle": null` (a set of bare logo or hiring ads); the teardown says so in place of the angle list. `fetch.js ads --retry --print-input` now exits with a usage error: a retry merges into the saved rows, and rows saved from the printed input would have replaced them.
- `shared/apify-runtime.md`: on the connection path the agent always passes `maxTotalChargeUsd` as the run's spend limit, and when its connection has none it tells the user the figure is not enforced by Apify and starts the run on their yes.
- `linkedin-buyer-signals`: the spend limit passed to Apify was $0.05 above the figure the fetch command printed. Both now come from one rounded-up value (`capUsd` in `shared/apify.js`), and `--print-input` prints it as `maxTotalChargeUsd` so a run started through an agent's own Apify connection carries the same limit. A flag given without its value now exits with a usage error.
- `/plugin marketplace add nickautomations/skills` never worked: `claude plugin validate` rejected `marketplace.json` for a missing `owner`, missing per-plugin `source`, and skills listed as bare names instead of paths. The manifest now uses `source: "./"`, `strict: false`, and `./skills/<name>` paths, and passes validation. `validate_skills.py` reads the path form.
- `skills-lock.json` had no `voice-forge` entry, and its `youtube-to-infographic` hash had been stale since the commit that introduced it — the recorded value matched the skill folder two commits earlier. Both entries now carry hashes reproduced with the CLI's own `computeSkillFolderHash` algorithm and verified against a clean clone.
- `youtube-to-infographic` step 5 saved only to `/mnt/user-data/outputs/` and called `present_files` — neither exists in Claude Code, the runtime the skill recommends, so the final step failed there. It now picks the output location from the environment.
- `youtube-to-infographic` hardcoded `python3` and `/tmp`, neither of which works on Windows (bare `python3` opens the Microsoft Store). The launcher fallbacks are documented and the transcript now lands in `outputs/`.
- `youtube-to-infographic/README.md` declared MIT while the repository, root README, and marketplace manifest all declare Apache-2.0. Corrected to Apache 2.0.
- `youtube-to-infographic` SKILL.md and `design_principles.md` disagreed on the color usage split (70/25/5 vs 65/25/5/5) and the illustration box (280×140 vs the hard-locked 160px the template actually uses). The reference is now the single source of truth for both.
- `voice-forge` cached its artifacts at a fixed `data/raw_posts.json`, so cloning a second creator hit the resume check and silently reused the first creator's posts. Artifacts are now namespaced per creator under `data/<username>/`.
- `voice-forge` docs claimed 13 selected source fields; `extract_features.js` selects 14.
- `voice-forge` documented an actor input of `maxDatasetItems: 10000`; the script pins the dataset cap to the post limit so a run can't overrun its cost.
- `voice-forge` steps now name the `--force` flag the scripts already support, instead of telling the agent to re-scrape with no stated mechanism.

### Changed
- `youtube-to-infographic` SKILL.md cut from 300 to 165 lines. The color tokens, type scale, slash CSS, category-label list, and illustration library it inlined are all owned by files in `references/`; SKILL.md now points at them instead of holding a second, drifting copy. The font-cascade rationale and the full monospace stack, which existed only in SKILL.md, moved into `design_principles.md` rather than being dropped.
- `youtube-to-infographic` description trimmed from 830 to 233 characters, and the `When to trigger` section that restated it verbatim was removed.
- `voice-forge` description trimmed from 613 to 271 characters — it is always-loaded context, and four restatements of one trigger were collapsed into one.

## [0.1.0] — 2026-05-15

### Added
- Initial repository structure
- `youtube-to-infographic` skill: generate Nick Automations branded editorial infographics from YouTube videos, articles, or pasted text. Uses RapidAPI yt-api for transcript fetching.
- Claude Code plugin marketplace manifest (`.claude-plugin/marketplace.json`) with `content-skills` bundle
- Skill validation CI workflow
- `template/` scaffold for new skills
- Contributing guide
