# Apify runtime for the Nick Automations playbook skills

Every playbook skill collects its data by running Apify Actors that are pinned by ID inside the skill's `scripts/fetch.js`. This file covers what the skill's own steps leave out: where the credential comes from, what a run costs the user, and what each exit code means.

Source of truth: `shared/apify-runtime.md` in `nickautomations/skills`. Each playbook skill carries a synced copy at `references/apify-runtime.md`.

## Credential ladder

Run the fetch command first. It finds a credential by itself, in this order: `APIFY_TOKEN` or `APIFY_API_TOKEN` in the environment, then an existing Apify CLI session. When it finds one, the ladder is finished.

On exit code 3 (`NO_CREDENTIALS`), take the first rung that applies:

1. **You already have an Apify connection** (tools in this session that can run an Actor by ID and read its dataset): use the connection path below.
2. **Otherwise, sign in.** Say this line to the user first, in your own words and in one sentence: *"I need to connect to Apify, the service that collects this data. A sign-in tab is about to open in your browser; sign in or create an account there and I'll carry on."* Then run:

   ```bash
   npx -y apify-cli login
   ```

   It opens the browser tab, waits for the user to approve, and stores the session in the operating system's keychain. When it exits 0, run the fetch command again.

The token stays out of the conversation: the scripts read it themselves, and nothing in a playbook skill takes it as an argument, prints it or writes it to a file. If the user pastes a token into chat, ask them to set it as `APIFY_TOKEN` in their shell instead.

**Done when** the fetch command prints a `Credentials:` line, or the connection path has saved its rows.

## Connection path

1. Run the same fetch command with `--print-input`. It prints `actorId`, `input`, `maxTotalChargeUsd` and `saveRowsTo`, and starts nothing.
2. Through your connection, run the Actor with exactly that `actorId` and exactly that `input`. Call it by ID. A search for an Actor, or a run of any other Actor, leaves this path. Pass `maxTotalChargeUsd` as the run's spend limit. A connection with no spend limit leaves the run held to that figure only by the limits inside `input`: tell the user the figure is then the expected most, not a ceiling Apify enforces, and start the run on their yes.
3. Save every row of that run's dataset, unmodified, as one JSON array at `saveRowsTo`. Download the rows with the dataset link the run returned; retyping them loses fields.
4. Carry on with the skill's next step. The process script checks every row against the pinned Actor's output and rejects the file if it came from anywhere else.

A fetch that answers `--print-input` with a usage error merges into rows already saved and runs through the script only: take the sign-in rung for it.

## Spend

Runs are charged to the user's own Apify account at the Actor's listed price.

- The fetch command prints the most a run can cost before it starts, and passes the same figure to Apify as a hard ceiling for that run. On the connection path the ceiling is yours to pass (step 2 there).
- Tell the user that figure before each paid step, in one line, and wait for a yes when the skill's step says to.
- Defaults are deliberately small. Raise a cap only when the user asks for more.
- A fetch whose output file already exists prints `SKIP:` and costs nothing. `--force` fetches again and is charged again.

## Exit codes

| Code | Meaning | What to do |
|---|---|---|
| 0 | Done, or `SKIP:` because the output already exists | Go to the next step |
| 2 | Bad or missing argument, or an earlier step's file is missing | Fix the command the message names |
| 3 | `NO_CREDENTIALS` | Follow the credential ladder, then run the same command |
| 4 | The run failed, or Apify refused the request | Report the message and the run link; retry once |
| 5 | `NO_ROWS`: the run succeeded and returned nothing | A normal result. Tell the user what was not found; retry once if the message says to |
| 6 | `SCHEMA_LOCK` or `INVALID_JUDGMENTS` | The rows are not the pinned Actor's output, or a file you wrote does not match the contract. Fix the file the message names; fetch rows only with `scripts/fetch.js` |

## Pinned Actors

The Actor IDs live in the skill's `scripts/lib/playbook.js` and nowhere else. When a pinned Actor fails or returns nothing, report that and stop: the deliverable is built only from that Actor's rows, so data from any other source, including one you could find or scrape yourself, is rejected by the process script.

## Installing the skill

A playbook skill reached by URL installs itself once, for the agent in use, so the scripts are on disk and the next run starts from the installed copy. The command is in the skill's own first step. It installs that one skill and changes nothing else: no connections, servers or settings are registered.
