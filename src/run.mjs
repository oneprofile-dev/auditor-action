// CuratedMCP Auditor Action. No dependencies: runs on the runner's Node (18+).
//
// Runs `@curatedmcp/auditor --project <dir> --json` for each requested
// directory, then writes a job summary, file annotations, step outputs and
// (optionally) one pull request comment, and fails on the chosen level.
//
// Never printed anywhere: server commands and args (they can hold secrets),
// env values, header values, the token. Endpoint URLs come from the auditor
// with query strings already stripped.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";

const MIN_VERSION = "1.6.0"; // first release with --project
const MARKER = "<!-- curatedmcp-auditor-action -->";
const AUDITOR_URL = "https://www.curatedmcp.com/auditor";
const utm = (campaign) => `${AUDITOR_URL}?utm_source=github&utm_medium=action&utm_campaign=${campaign}`;
export const BADGE_MARKDOWN =
  `[![MCP configs audited by CuratedMCP](https://img.shields.io/badge/MCP_configs-audited_by_CuratedMCP-6366f1)](${utm("readme_badge")})`;

const LEVELS = ["high", "medium", "none"];
const FLAG_TEXT = {
  KNOWN_BAD: "known-bad endpoint or package",
  RISKY_ENDPOINT: "risky endpoint",
  FILE_SYSTEM_ACCESS: "file system access",
  KEYCHAIN_ACCESS: "keychain access",
  CREDENTIAL_IN_ENV: "credential stored in config",
  NETWORK_ACCESS: "network access",
  UNVERIFIED: "not in catalog",
};

// ---------- inputs ----------

export function readInputs(env = process.env) {
  const get = (k, d = "") => (env[`INPUT_${k}`] ?? d).trim();
  const paths = get("PATH", ".").split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
  const failOn = get("FAIL_ON", "high").toLowerCase();
  const version = get("AUDITOR_VERSION", MIN_VERSION);
  const bool = (k) => /^(true|yes|1)$/i.test(get(k, "false"));

  if (!LEVELS.includes(failOn)) throw new Error(`fail-on must be one of ${LEVELS.join(", ")}; got "${failOn}".`);
  if (version !== "latest") {
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`auditor-version must be x.y.z or "latest"; got "${version}".`);
    if (compareVersions(version, MIN_VERSION) < 0) throw new Error(`auditor-version ${version} has no --project mode; use ${MIN_VERSION} or later.`);
  }
  return {
    paths: paths.length ? paths : ["."],
    failOn,
    version,
    comment: bool("COMMENT"),
    offline: bool("OFFLINE"),
    token: env.INPUT_GITHUB_TOKEN ?? "",
  };
}

export function compareVersions(a, b) {
  const pa = a.split("-")[0].split(".").map(Number);
  const pb = b.split("-")[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

// ---------- running the auditor ----------

function auditorCommand(version) {
  // AUDITOR_CLI points at a local build (dist/cli.js) for testing the Action
  // before a release is on npm. Not a documented input.
  if (process.env.AUDITOR_CLI) return { cmd: process.execPath, pre: [process.env.AUDITOR_CLI] };
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  return { cmd: npx, pre: ["-y", `@curatedmcp/auditor@${version}`] };
}

export function runAuditor(dir, { version, offline }) {
  const { cmd, pre } = auditorCommand(version);
  const args = [...pre, "--project", dir, "--json", "--no-share", ...(offline ? ["--offline"] : [])];
  const win = process.platform === "win32" && cmd.endsWith(".cmd");
  const r = spawnSync(win ? `"${cmd}"` : cmd, win ? args.map((a) => `"${a}"`) : args, {
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 5 * 60 * 1000,
    shell: win,
    env: { ...process.env, npm_config_update_notifier: "false", NO_COLOR: "1" },
  });
  if (r.error) throw new Error(`Could not run the auditor: ${r.error.message}`);
  let report;
  try {
    report = JSON.parse(r.stdout);
  } catch {
    const tail = (r.stderr || r.stdout || "").trim().split("\n").slice(-15).join("\n");
    throw new Error(`The auditor did not return a report (exit ${r.status}).\n${tail}`);
  }
  for (const k of ["configFiles", "high", "medium", "verified", "listed", "unverified"]) {
    if (!Array.isArray(report[k])) throw new Error(`Unexpected auditor output: "${k}" is missing.`);
  }
  return report;
}

export function mergeReports(reports, workspace) {
  const rel = (f) => {
    const r = relative(workspace, f);
    return (r && !r.startsWith("..") ? r : f).split(sep).join("/");
  };
  const out = { configFiles: [], high: [], medium: [], verified: [], listed: [], unverified: [] };
  const seenFiles = new Set();
  const seenServers = new Set();
  for (const rep of reports) {
    for (const f of rep.configFiles) {
      const r = rel(f);
      if (!seenFiles.has(r)) { seenFiles.add(r); out.configFiles.push(r); }
    }
    for (const k of ["high", "medium", "verified", "listed", "unverified"]) {
      for (const s of rep[k]) {
        const file = rel(s.sourceFile);
        const key = `${file}\0${s.name}`;
        if (seenServers.has(key)) continue; // overlapping paths
        seenServers.add(key);
        out[k].push({
          name: s.name,
          client: s.client,
          file,
          level: s.level,
          flags: s.flags ?? [],
          catalogSlug: s.catalogSlug,
          findings: (s.findings ?? []).map((f) => ({ url: f.url, kind: f.kind, reason: f.reason })),
        });
      }
    }
  }
  out.total = out.high.length + out.medium.length + out.verified.length + out.listed.length + out.unverified.length;
  return out;
}

export function shouldFail(report, failOn) {
  if (failOn === "high") return report.high.length > 0;
  if (failOn === "medium") return report.high.length + report.medium.length > 0;
  return false;
}

// ---------- rendering ----------

// Everything taken from a config file is shown as inline code, so a pull
// request cannot inject markdown, HTML or @mentions into the summary/comment.
export function code(value, max = 100) {
  let s = String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/`/g, "'");
  if (s.length > max) s = s.slice(0, max - 1) + "…";
  s = s.replace(/\|/g, "\\|");
  return s ? `\`${s}\`` : "";
}

const sentence = (t) => { const s = String(t ?? "").replace(/[\r\n]+/g, " ").trim(); return /[.!?]$/.test(s) ? s : `${s}.`; };
const riskFlags = (s) => s.flags.filter((f) => f !== "UNVERIFIED").map((f) => FLAG_TEXT[f] ?? f.toLowerCase());

export function renderMarkdown(report, { failOn, version, forComment = false }) {
  const L = [];
  const failing = shouldFail(report, failOn);
  const n = (k) => report[k].length;
  const plural = (c, w) => `${c} ${w}${c === 1 ? "" : "s"}`;

  L.push(forComment ? MARKER : "", "### 🛡️ MCP config audit", "");
  if (report.configFiles.length === 0) {
    L.push("No MCP config files in this repo (`.mcp.json`, `.claude/mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.codex/config.toml`, `.gemini/settings.json`).");
  } else {
    const head = n("high")
      ? `❌ **${plural(n("high"), "HIGH-risk server")}**`
      : n("medium") ? `⚠️ **No HIGH-risk servers**, ${plural(n("medium"), "MEDIUM-risk server")}` : "✅ **No HIGH-risk servers**";
    L.push(`${head} across ${plural(report.total, "server")} in ${plural(report.configFiles.length, "config file")}.`);
    L.push("", `Fails on: **${failOn}**${failing ? " (this run fails)" : ""}.`);
  }

  const risky = [...report.high, ...report.medium];
  if (risky.length) {
    L.push("", "| Risk | Server | Client | File | Why |", "|---|---|---|---|---|");
    for (const s of risky) {
      L.push(`| ${s.level === "HIGH" ? "🔴 HIGH" : "🟠 MEDIUM"} | ${code(s.name, 60)} | ${s.client} | ${code(s.file, 80)} | ${riskFlags(s).join(", ") || "-"} |`);
    }
    const findings = risky.flatMap((s) => s.findings.map((f) => ({ s, f })));
    if (findings.length) {
      L.push("");
      for (const { s, f } of findings.slice(0, 20)) {
        L.push(`- ${code(s.name, 60)}: ${f.kind === "KNOWN_BAD" ? "known bad" : "risky endpoint"} ${code(f.url, 120)}: ${sentence(f.reason)}`);
      }
    }
    if (n("high")) {
      L.push("", "HIGH means a risk flag on a server that is not in the CuratedMCP catalog, or a known-bad endpoint. Remove the server, or pin a reviewed one and keep secrets out of the config (use `${VAR}` references).");
    }
  }

  const rest = [...report.verified, ...report.listed, ...report.unverified];
  if (rest.length) {
    const label = { VERIFIED: "Verified", LISTED: "Listed", LOW: "Not in catalog" };
    L.push("", `<details><summary>${plural(rest.length, "other server")}</summary>`, "", "| Status | Server | Client | File |", "|---|---|---|---|");
    for (const s of rest) L.push(`| ${label[s.level] ?? s.level} | ${code(s.name, 60)} | ${s.client} | ${code(s.file, 80)} |`);
    L.push("", "</details>");
  }

  if (!forComment) {
    L.push("", "<details><summary>README badge</summary>", "", "```markdown", BADGE_MARKDOWN, "```", "", "</details>");
  }
  L.push(
    "",
    `<sub>Scanned by [CuratedMCP Auditor](${utm(forComment ? "pr_comment" : "job_summary")}) ${version === "latest" ? "" : `v${version} `}on the runner. Only the public catalog is downloaded; nothing from this repo is uploaded.</sub>`,
    "",
  );
  return L.join("\n").replace(/^\n/, "");
}

// ---------- GitHub runner plumbing ----------

const esc = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escProp = (s) => esc(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

function annotate(report) {
  for (const s of report.high) {
    console.log(`::error file=${escProp(s.file)},title=${escProp(`HIGH-risk MCP server: ${s.name}`)}::${esc(riskFlags(s).join(", ") || "flagged")}`);
  }
  for (const s of report.medium) {
    console.log(`::warning file=${escProp(s.file)},title=${escProp(`MEDIUM-risk MCP server: ${s.name}`)}::${esc(riskFlags(s).join(", ") || "flagged")}`);
  }
}

function setOutputs(env, values) {
  if (!env.GITHUB_OUTPUT) return;
  appendFileSync(env.GITHUB_OUTPUT, Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join(""));
}

function readEvent(env) {
  try {
    return env.GITHUB_EVENT_PATH && existsSync(env.GITHUB_EVENT_PATH) ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf-8")) : {};
  } catch {
    return {};
  }
}

// One sticky comment per PR. Posted when there is something to say (a
// HIGH/MEDIUM server) or an earlier comment to update; clean PRs stay quiet.
export async function upsertComment({ env, token, body, hasFindings }) {
  const event = readEvent(env);
  const number = event.pull_request?.number;
  if (!number) return { skipped: "not a pull_request event" };
  if (!token) return { skipped: "no github-token" };
  const api = (env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");
  const repo = env.GITHUB_REPOSITORY;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "curatedmcp-auditor-action",
    "Content-Type": "application/json",
  };
  const call = async (method, url, data) => {
    const res = await fetch(url, { method, headers, body: data ? JSON.stringify(data) : undefined });
    if (!res.ok) throw new Error(`${method} ${new URL(url).pathname} returned ${res.status}`);
    return res.status === 204 ? null : res.json();
  };

  let existing;
  for (let page = 1; page <= 10 && !existing; page++) {
    const list = await call("GET", `${api}/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`);
    existing = list.find((c) => typeof c.body === "string" && c.body.includes(MARKER));
    if (list.length < 100) break;
  }
  if (existing) {
    await call("PATCH", `${api}/repos/${repo}/issues/comments/${existing.id}`, { body });
    return { updated: existing.id };
  }
  if (!hasFindings) return { skipped: "nothing to report" };
  const created = await call("POST", `${api}/repos/${repo}/issues/${number}/comments`, { body });
  return { created: created?.id };
}

// ---------- main ----------

export async function main(env = process.env) {
  const inputs = readInputs(env);
  const workspace = resolve(env.GITHUB_WORKSPACE || process.cwd());

  const reports = inputs.paths.map((p) => {
    const dir = resolve(workspace, p);
    if (!existsSync(dir)) throw new Error(`path "${p}" does not exist.`);
    return runAuditor(dir, inputs);
  });
  const report = mergeReports(reports, workspace);
  const failing = shouldFail(report, inputs.failOn);

  // Log
  console.log(`CuratedMCP Auditor: ${report.configFiles.length} config file(s), ${report.total} server(s): ${report.high.length} HIGH, ${report.medium.length} MEDIUM.`);
  for (const f of report.configFiles) console.log(`  scanned ${f}`);
  annotate(report);

  // Report file + outputs
  const reportPath = join(env.RUNNER_TEMP || tmpdir(), "curatedmcp-auditor-report.json");
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  setOutputs(env, {
    high: report.high.length,
    medium: report.medium.length,
    total: report.total,
    "config-files": report.configFiles.length,
    report: reportPath,
    "badge-markdown": BADGE_MARKDOWN,
  });

  // Job summary
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, renderMarkdown(report, { failOn: inputs.failOn, version: inputs.version }));
  }

  // PR comment (opt-in). A failure here never fails the job: fork PRs get a
  // read-only token.
  if (inputs.comment) {
    try {
      const body = renderMarkdown(report, { failOn: inputs.failOn, version: inputs.version, forComment: true });
      const r = await upsertComment({ env, token: inputs.token, body, hasFindings: report.high.length + report.medium.length > 0 });
      if (r.skipped) console.log(`PR comment skipped: ${r.skipped}.`);
      else console.log(r.updated ? "Updated the PR comment." : "Posted a PR comment.");
    } catch (err) {
      console.log(`::warning::Could not post the PR comment (${err.message}). It needs \`pull-requests: write\`; pull requests from forks only get a read-only token.`);
    }
  }

  if (failing) {
    const what = inputs.failOn === "high" ? `${report.high.length} HIGH-risk` : `${report.high.length + report.medium.length} HIGH/MEDIUM-risk`;
    console.log(`::error::${what} MCP server(s) found. See the job summary.`);
  }
  return failing ? 1 : 0;
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isEntry) {
  main().then(
    (code) => { process.exitCode = code; },
    (err) => { console.log(`::error::${esc(err.message)}`); process.exitCode = 1; },
  );
}
