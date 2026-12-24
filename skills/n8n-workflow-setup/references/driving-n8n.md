# Driving n8n yourself

Read this when you can act on the user's n8n directly. It covers the steps of `SKILL.md` you can then do yourself.

| Step | Who acts |
|---|---|
| 3 Accounts, 4 Community nodes, 6 Credentials | The user, in n8n's screens, with you navigating |
| 5 Import | You |
| 7 Values, 8 Setup notes | You write the values the user gives you. The user picks from dropdowns and creates tabs and tables |
| 9 Test | The user starts each run in n8n. You read the outcome |
| 10 Publish | You, after the user's yes |

## Which way in

- **n8n's public API** with a key the user created. The rest of this file is written for it.
- **n8n MCP tools.** Read the tool descriptions and use the ones that cover reading, validating, testing and publishing a workflow. Where no tool imports a workflow from JSON, use the API or have the user import the file (Step 5).
- **A browser you control,** signed in by the user. Do the clicks of Steps 5, 7, 8, 9 and 10 yourself and report each one. Hand the browser back to the user for every sign-in and credential form.

## The API key

The public API is available on self-hosted n8n and on paid n8n Cloud plans. A Cloud free trial has no API; there the user drives.

The user creates the key under **Settings > n8n API > Create an API key** (the menu is named Instance settings in some versions) and exports it in their own shell, together with the instance URL:

```bash
export N8N_BASE_URL="https://<their-instance>"   # no trailing slash
export N8N_API_KEY="<the key>"
```

On versions that offer scopes, these cover everything below: `workflow:create`, `workflow:read`, `workflow:list`, `workflow:update`, `workflow:activate`, `execution:read`, `execution:list`.

**Done when** this prints `200`:

```bash
curl -sS -o /dev/null -w "%{http_code}\n" "$N8N_BASE_URL/api/v1/workflows?limit=1" -H "X-N8N-API-KEY: $N8N_API_KEY"
```

## Import (Step 5)

A workflow JSON from the library has exactly the four fields the create endpoint accepts (`name`, `nodes`, `connections`, `settings`), so it is posted as it is:

```bash
curl -fsS -o workflow.json "<Workflow JSON URL from the brief>"
curl -sS -X POST "$N8N_BASE_URL/api/v1/workflows" \
  -H "X-N8N-API-KEY: $N8N_API_KEY" -H "Content-Type: application/json" \
  --data-binary @workflow.json
```

The response carries the new workflow's `id`. Give the user its address, `$N8N_BASE_URL/workflow/<id>`, so they can open it for Step 6. Every post creates another copy, so post once and keep the `id`.

Have the user open it and check Step 5's completion line: a node marked unknown means a community node from Step 4 is missing.

## Read it back (Steps 6 and 7)

```bash
curl -sS "$N8N_BASE_URL/api/v1/workflows/<id>" -H "X-N8N-API-KEY: $N8N_API_KEY" -o current.json
```

- **Credentials connected:** each node in the brief's `Credentials` section has a `credentials` object.
- **Values filled:** for every row of the brief's `Values to fill`, find the node by name and read the field. It holds the user's value, with no `YOUR_`, sample address or `0` left.

Check these yourself in place of asking the user to confirm row by row.

## Fill values (Steps 7 and 8)

Ask the user for each value in the brief's `Values to fill` section, change it in `current.json`, and send the workflow back. The update endpoint accepts `name`, `nodes`, `connections` and `settings` only, so send those four fields of the file you just read and leave the rest out:

```bash
# Example: set one field on the node named "Save Places by ID", then keep the four fields.
jq '(.nodes[] | select(.name == "Save Places by ID") | .parameters.documentId.value) = "<their spreadsheet ID>"
    | {name, nodes, connections, settings}' current.json > update.json
curl -sS -X PUT "$N8N_BASE_URL/api/v1/workflows/<id>" \
  -H "X-N8N-API-KEY: $N8N_API_KEY" -H "Content-Type: application/json" \
  --data-binary @update.json
```

Read the workflow fresh before every update. The copy n8n returns holds the credentials the user connected in Step 6, and sending back an older copy removes them.

A picker is easier for the user to fill in n8n, where the dropdown lists their own items.

An update to a workflow that is already published goes live at once. After Step 10, ask before every update.

## Test (Step 9)

The API has no "run this workflow now" call. The user starts the test in n8n as Step 9 describes, and you read the outcome:

```bash
curl -sS "$N8N_BASE_URL/api/v1/executions?workflowId=<id>&limit=5&includeData=true" -H "X-N8N-API-KEY: $N8N_API_KEY"
```

Pick the execution that started after the user began the test; one event can produce more than one. Check which nodes ran as well as the status: a run that stopped early at a filter also ends in `success`.

`status` is `success` once the run finished clean, and `error`, `crashed` or `canceled` when it did not; with `includeData=true` the failing node and its message are in the run data.

## Publish (Step 10)

After the user's yes:

```bash
curl -sS -X POST "$N8N_BASE_URL/api/v1/workflows/<id>/publish" -H "X-N8N-API-KEY: $N8N_API_KEY"
```

A `404` means the instance predates this endpoint: use the same call with the path ending in `/activate`. A `409` names what blocks publishing, such as a webhook path another workflow already uses.

**Done when** `GET /workflows/<id>` returns a non-null `activeVersionId` (`"active": true` on older versions). Where `GET /workflows/<id>/publication-status` exists, it also reports every trigger active; a `404` there means the instance publishes in one step and the first check is enough.

## What stays with the user

- **Credentials.** The API can create them, and doing so would route the secret through you. The user enters every secret in n8n's credential form.
- **The key itself.** Read it from the environment in every command. When the setup is done, tell the user they can delete the key on the same **n8n API** page.
