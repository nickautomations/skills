"use strict";
/*
 * apify.js — the Apify runtime shared by the Nick Automations playbook skills.
 *
 * Source of truth: shared/apify.js at the repo root. scripts/sync_shared.py
 * copies it into each playbook skill's scripts/lib/, and CI fails when a copy
 * differs. Edit the root file, then run the sync.
 *
 * Node.js 18+ built-ins only (fetch, fs, child_process). No npm install.
 *
 * The token is read from the environment or from an Apify CLI session. It is
 * never accepted as an argument, never printed and never written to a file.
 */

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const API_BASE = "https://api.apify.com/v2";

// One exit-code table for every playbook script, so an agent reads the same
// meaning from every skill.
const EXIT = {
  USAGE: 2, // bad or missing argument
  NO_CREDENTIALS: 3, // no token in the environment and no CLI session
  RUN_FAILED: 4, // the Actor run did not succeed
  EMPTY: 5, // the run succeeded and returned no rows
  SCHEMA: 6, // rows do not match the pinned Actor's output
};

class ScriptError extends Error {
  constructor(code, message) {
    super(message);
    this.exitCode = code;
  }
}

// --- Credentials ---------------------------------------------------------

function looksLikeToken(value) {
  return /^[A-Za-z0-9_\-]{20,}$/.test(value);
}

function tokenFromCli(command, args, timeoutMs) {
  try {
    const out = execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: timeoutMs,
    }).trim();
    return { token: looksLikeToken(out) ? out : null, missing: false };
  } catch (err) {
    return { token: null, missing: err.code === "ENOENT" };
  }
}

/*
 * Order: environment, then the Apify CLI session. Returns { token, source }
 * or null. The `source` is a label for logs; the token itself stays in memory.
 */
function resolveToken() {
  for (const name of ["APIFY_TOKEN", "APIFY_API_TOKEN"]) {
    const value = (process.env[name] || "").trim();
    if (value) return { token: value, source: `environment (${name})` };
  }
  const installed = tokenFromCli("apify", ["auth", "token"], 20000);
  if (installed.token) return { token: installed.token, source: "Apify CLI session" };
  if (installed.missing) {
    // No global CLI. A session created with `npx -y apify-cli login` is still
    // readable through npx, because the session lives in the OS keyring.
    const viaNpx = tokenFromCli("npx", ["-y", "apify-cli", "auth", "token"], 180000);
    if (viaNpx.token) return { token: viaNpx.token, source: "Apify CLI session" };
  }
  return null;
}

function requireToken() {
  const found = resolveToken();
  if (!found) {
    throw new ScriptError(
      EXIT.NO_CREDENTIALS,
      "NO_CREDENTIALS: no Apify token in the environment and no Apify CLI session.\n" +
        "Follow the credential ladder in references/apify-runtime.md, then run this command again."
    );
  }
  return found;
}

// --- HTTP ----------------------------------------------------------------

async function api(token, method, route, body) {
  const res = await fetch(`${API_BASE}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = text.slice(0, 400);
    try {
      const parsed = JSON.parse(text);
      if (parsed && parsed.error && parsed.error.message) detail = parsed.error.message;
    } catch (_) {
      /* keep the raw text */
    }
    const code = res.status === 401 || res.status === 403 ? EXIT.NO_CREDENTIALS : EXIT.RUN_FAILED;
    throw new ScriptError(code, `Apify API ${method} ${route.split("?")[0]} failed (${res.status}): ${detail}`);
  }
  return text ? JSON.parse(text) : null;
}

const TERMINAL = new Set(["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"]);

/*
 * Start one run of a pinned Actor and wait for it to finish.
 * `maxTotalChargeUsd` is a hard spend ceiling enforced by the platform.
 */
async function runActor(token, actorId, input, options = {}) {
  const query = options.maxTotalChargeUsd ? `?maxTotalChargeUsd=${options.maxTotalChargeUsd}` : "";
  const started = await api(token, "POST", `/acts/${actorId}/runs${query}`, input);
  let run = started.data;
  if (run.actId !== actorId) {
    throw new ScriptError(EXIT.RUN_FAILED, `Run ${run.id} belongs to Actor ${run.actId}, expected ${actorId}.`);
  }
  console.log(`Run started: ${run.id}`);
  const startedAt = Date.now();
  while (!TERMINAL.has(run.status)) {
    const next = await api(token, "GET", `/actor-runs/${run.id}?waitForFinish=20`);
    run = next.data;
    console.log(`Status: ${run.status} (${Math.round((Date.now() - startedAt) / 1000)}s)`);
  }
  if (run.status !== "SUCCEEDED") {
    throw new ScriptError(
      EXIT.RUN_FAILED,
      `Run ${run.id} ended with status ${run.status}. Log: https://console.apify.com/actors/runs/${run.id}`
    );
  }
  return run;
}

async function getItems(token, datasetId) {
  const all = [];
  const limit = 1000;
  for (let offset = 0; ; offset += limit) {
    const page = await api(token, "GET", `/datasets/${datasetId}/items?clean=1&offset=${offset}&limit=${limit}`);
    if (!Array.isArray(page) || page.length === 0) break;
    all.push(...page);
    if (page.length < limit) break;
  }
  return all;
}

// One JSON record from a run's key-value store, or null when the Actor wrote none.
async function getRecord(token, storeId, key) {
  const res = await fetch(`${API_BASE}/key-value-stores/${storeId}/records/${encodeURIComponent(key)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  try {
    return await res.json();
  } catch (_) {
    return null;
  }
}

// --- Small shared helpers --------------------------------------------------

// Flags are `--name value` or bare `--name`; everything else is positional.
function parseArgs(argv, booleans = []) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      if (booleans.includes(name)) flags[name] = true;
      else {
        const value = argv[i + 1];
        if (value === undefined || value.startsWith("--")) throw new ScriptError(EXIT.USAGE, `--${name} needs a value.`);
        flags[name] = value;
        i++;
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

// The most a run may cost, rounded up to the cent. The same figure is printed and
// passed to Apify as the run's hard ceiling, so the two can never disagree.
function capUsd(amount) {
  return Math.max(0.01, Math.ceil(Math.round(amount * 1e4) / 100) / 100);
}

function intFlag(value, fallback, min, max, name) {
  if (value === undefined) return fallback;
  const n = Number.parseInt(value, 10);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ScriptError(EXIT.USAGE, `--${name} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), "utf8");
}

// Run a script's main() and turn a ScriptError into its exit code.
function run(main) {
  main().catch((err) => {
    console.error(err.exitCode ? err.message : `Fatal: ${err.stack || err.message}`);
    process.exit(err.exitCode || 1);
  });
}

module.exports = {
  API_BASE,
  EXIT,
  ScriptError,
  resolveToken,
  requireToken,
  runActor,
  getItems,
  getRecord,
  parseArgs,
  capUsd,
  intFlag,
  readJson,
  writeJson,
  run,
};
