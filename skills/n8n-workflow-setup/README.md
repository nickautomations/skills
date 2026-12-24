# n8n Workflow Setup

Get a workflow from the [Nick Automations n8n library](https://www.nickautomations.com/n8n-workflows) running in your own n8n, with your agent walking you through it.

Importing a workflow is the quick part. The setup around it takes the time: which accounts it needs, which community nodes to install first, which credential goes on which node, which IDs to replace, how to test it without messaging real people. This skill turns that into a checklist your agent works through with you, one step at a time. The checklist ends when the workflow has run once and is published.

Every free workflow in the library has a **setup brief**, a Markdown file generated from the workflow's JSON and its page. It lists that workflow's accounts, community nodes, credentials, values to fill and triggers. The skill holds the steps. The brief holds what one workflow needs.

Status: written from n8n's docs and API spec and checked by dry runs. It has not yet been run end to end against a live n8n.

## Use

On any free workflow's page, press **Copy setup prompt** and paste it into your agent. The prompt looks like this:

```
Follow https://www.nickautomations.com/skills/n8n-workflow-setup/SKILL.md to set up the n8n workflow “Google Maps Contacts with Apify and Firecrawl” in my n8n. Its setup brief: https://www.nickautomations.com/n8n-workflows/setup/google-maps-apify-firecrawl-sheets.md
```

The agent reads both files, tells you what the workflow does, how often it runs and which of its accounts cost money, and then guides you through n8n.

## Install

The prompt above works without installing anything. To keep the skill for next time:

```bash
npx skills add nickautomations/skills --skill n8n-workflow-setup
```

Or, in Claude Code:

```
/plugin marketplace add nickautomations/skills
/plugin install automation-skills@nick-automations-skills
```

Then ask: `Set up the n8n workflow at https://www.nickautomations.com/n8n-workflows/<slug>`.

## What the agent does, and what you do

| Step | Agent | You |
|---|---|---|
| Read the brief | Explains what the workflow does and what it needs | Confirm it is the one you want |
| Accounts | Lists every account and which ones cost money | Sign up for the ones you lack |
| Community nodes | Names the packages and where to install them | Install them in n8n |
| Import | Points you to the JSON and the import menu | Import the file |
| Credentials | Says which node needs which credential | Sign in or paste your keys into n8n |
| Values | Goes through each ID, tab name and placeholder | Enter your own |
| Test | Says what a run will send or spend, reads errors with you | Run it once |
| Publish | Says what starts running | Press Publish |

An agent with its own way into your n8n (an API key, n8n MCP tools or a signed-in browser) is told how to do the import, the checks and the publish itself. See [`references/driving-n8n.md`](references/driving-n8n.md).

## Requirements

- An n8n instance: n8n Cloud or self-hosted. The brief says where each workflow can run.
- The accounts the workflow uses. The brief lists them.
- An agent that can read a web page. If yours cannot, open the brief and `SKILL.md` and paste them in.
- No scripts and no paid calls of its own. The workflow's accounts may bill, and the brief says which.

## Where your keys go

You type every API key and password into n8n's own credential form. The agent is told to keep them out of the conversation, and to tell you to rotate any key that ends up there. The one exception is the optional n8n API key: you export it in your own shell, not in the chat.

## Limits

- It needs a setup brief, so it covers the library's free workflows. It does not set up your own workflow JSON.
- It sets up workflows as published in the library. It does not redesign them.
- The paid workflows in the library are sold on n8n's site and have no brief here.
- n8n's menus change between versions. The agent is told to work from what you see on screen.

## Files

```
n8n-workflow-setup/
├── SKILL.md
├── README.md
└── references/driving-n8n.md   # for agents that hold an n8n API key
```

## License

Apache 2.0, same as the repository.
