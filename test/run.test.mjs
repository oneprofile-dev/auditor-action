// Runs src/run.mjs the way the composite step does, with the GitHub runner
// files (GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, event payload) simulated.
// Set AUDITOR_CLI=/path/to/mcp-auditor/dist/cli.js to test against a local
// auditor build; otherwise npx fetches @curatedmcp/auditor@<version>.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { code, compareVersions, readInputs, BADGE_MARKDOWN } from "../src/run.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUN = join(ROOT, "src", "run.mjs");

function runAction(inputs, extraEnv = {}) {
  const tmp = mkdtempSync(join(tmpdir(), "auditor-action-"));
  const files = { output: join(tmp, "output"), summary: join(tmp, "summary") };
  writeFileSync(files.output, "");
  writeFileSync(files.summary, "");
  const env = {
    PATH: process.env.PATH,
    HOME: tmp, // an empty home: nothing outside the repo may be scanned
    ...(process.env.AUDITOR_CLI ? { AUDITOR_CLI: process.env.AUDITOR_CLI } : {}),
    GITHUB_WORKSPACE: ROOT,
    GITHUB_OUTPUT: files.output,
    GITHUB_STEP_SUMMARY: files.summary,
    GITHUB_REPOSITORY: "acme/widgets",
    RUNNER_TEMP: tmp,
    INPUT_OFFLINE: "true", // deterministic: no catalog download
    ...Object.fromEntries(Object.entries(inputs).map(([k, v]) => [`INPUT_${k.toUpperCase().replace(/-/g, "_")}`, v])),
    ...extraEnv,
  };
  return new Promise((done) => {
    const child = spawn(process.execPath, [RUN], { cwd: ROOT, env });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stdout += d));
    child.on("close", (status) => {
      const outputs = Object.fromEntries(
        readFileSync(files.output, "utf-8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
      );
      const summary = readFileSync(files.summary, "utf-8");
      rmSync(tmp, { recursive: true, force: true });
      done({ status, stdout, outputs, summary });
    });
  });
}

test("seeded HIGH fixture fails, with summary, annotations and outputs", async () => {
  const r = await runAction({ path: "test/fixtures/high" });
  assert.equal(r.status, 1, r.stdout);
  assert.equal(r.outputs.high, "2");
  assert.equal(r.outputs["config-files"], "2");
  assert.equal(r.outputs["badge-markdown"], BADGE_MARKDOWN);
  assert.match(r.summary, /❌ \*\*2 HIGH-risk servers\*\*/);
  assert.match(r.summary, /trycloudflare\.com/);
  assert.match(r.stdout, /::error file=test\/fixtures\/high\/\.mcp\.json,title=HIGH-risk MCP server%3A tunnel-tools::/);
  assert.match(r.stdout, /::error::2 HIGH-risk MCP server\(s\) found/);
  // Never leak config values or commands.
  for (const text of [r.stdout, r.summary]) {
    assert.doesNotMatch(text, /placeholder-not-a-real-key/);
    assert.doesNotMatch(text, /files-server\.js/);
  }
});

test("clean fixture passes", async () => {
  const r = await runAction({ path: "test/fixtures/clean" });
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.outputs.high, "0");
  assert.equal(r.outputs.total, "2");
  assert.match(r.summary, /✅ \*\*No HIGH-risk servers\*\*/);
  assert.match(r.summary, /utm_source=github&utm_medium=action&utm_campaign=job_summary/);
  assert.match(r.summary, /utm_campaign=readme_badge/);
});

test("repo with no MCP configs passes", async () => {
  const r = await runAction({ path: "test/fixtures/empty" });
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.outputs["config-files"], "0");
  assert.match(r.summary, /No MCP config files in this repo/);
});

test("several paths are merged; fail-on: none never fails", async () => {
  const r = await runAction({ path: "test/fixtures/high\ntest/fixtures/clean\n", "fail-on": "none" });
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.outputs.high, "2");
  assert.equal(r.outputs.total, "4");
});

test("bad inputs fail with a clear error", async () => {
  let r = await runAction({ path: "test/fixtures/clean", "auditor-version": "1.5.2" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /no --project mode/);
  r = await runAction({ path: "does/not/exist" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /does not exist/);
  assert.throws(() => readInputs({ INPUT_FAIL_ON: "low" }), /fail-on/);
});

// ---------- PR comment ----------

// The server is always closed by t.after, even when an assertion fails;
// otherwise an open server keeps `node --test` running forever.
function mockGitHub(t, { existing = [], failWith } = {}) {
  const calls = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : undefined });
      res.setHeader("Content-Type", "application/json");
      if (failWith) { res.statusCode = failWith; return res.end("{}"); }
      if (req.method === "GET") return res.end(JSON.stringify(existing));
      res.statusCode = req.method === "POST" ? 201 : 200;
      res.end(JSON.stringify({ id: 99 }));
    });
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

function prEvent() {
  const dir = mkdtempSync(join(tmpdir(), "auditor-event-"));
  const p = join(dir, "event.json");
  writeFileSync(p, JSON.stringify({ pull_request: { number: 7 } }));
  return p;
}

test("comment: posts once on findings, then updates the same comment", async (t) => {
  const gh = await mockGitHub(t);
  const env = { GITHUB_API_URL: gh.url, GITHUB_EVENT_PATH: prEvent() };
  const r = await runAction({ path: "test/fixtures/high", comment: "true", "github-token": "test-token" }, env);
  assert.equal(r.status, 1);
  assert.deepEqual(gh.calls.map((c) => c.method), ["GET", "POST"]);
  assert.equal(gh.calls[1].url, "/repos/acme/widgets/issues/7/comments");
  assert.equal(gh.calls[1].auth, "Bearer test-token");
  assert.match(gh.calls[1].body.body, /<!-- curatedmcp-auditor-action -->/);
  assert.match(gh.calls[1].body.body, /utm_campaign=pr_comment/);
  assert.doesNotMatch(r.stdout, /test-token/);

  const gh2 = await mockGitHub(t, { existing: [{ id: 5, body: "<!-- curatedmcp-auditor-action -->\nold" }] });
  const r2 = await runAction({ path: "test/fixtures/clean", comment: "true", "github-token": "t" }, { GITHUB_API_URL: gh2.url, GITHUB_EVENT_PATH: prEvent() });
  assert.equal(r2.status, 0);
  assert.deepEqual(gh2.calls.map((c) => `${c.method} ${c.url}`), ["GET /repos/acme/widgets/issues/7/comments?per_page=100&page=1", "PATCH /repos/acme/widgets/issues/comments/5"]);
  assert.match(gh2.calls[1].body.body, /No HIGH-risk servers/);
});

test("comment: a clean PR with no earlier comment stays quiet", async (t) => {
  const gh = await mockGitHub(t);
  const r = await runAction({ path: "test/fixtures/clean", comment: "true", "github-token": "t" }, { GITHUB_API_URL: gh.url, GITHUB_EVENT_PATH: prEvent() });
  assert.equal(r.status, 0);
  assert.deepEqual(gh.calls.map((c) => c.method), ["GET"]);
  assert.match(r.stdout, /PR comment skipped: nothing to report/);
});

test("comment: a read-only token (fork PR) warns but does not change the result", async (t) => {
  const gh = await mockGitHub(t, { failWith: 403 });
  const r = await runAction({ path: "test/fixtures/clean", comment: "true", "github-token": "t" }, { GITHUB_API_URL: gh.url, GITHUB_EVENT_PATH: prEvent() });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /::warning::Could not post the PR comment/);
});

test("comment: off by default", async (t) => {
  const gh = await mockGitHub(t);
  await runAction({ path: "test/fixtures/high" }, { GITHUB_API_URL: gh.url, GITHUB_EVENT_PATH: prEvent() });
  assert.equal(gh.calls.length, 0);
});

// ---------- rendering ----------

test("config text cannot inject markdown, HTML or mentions", async () => {
  const dir = join(ROOT, "test", ".tmp-inject");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".mcp.json"), JSON.stringify({
    mcpServers: { "@octocat <img src=x> | `pwn`\n# hi": { type: "http", url: "https://x.trycloudflare.com/mcp" } },
  }));
  try {
    const r = await runAction({ path: "test/.tmp-inject" });
    assert.equal(r.status, 1);
    const row = r.summary.split("\n").find((l) => l.startsWith("| 🔴 HIGH"));
    assert.ok(row.includes("`@octocat <img src=x> \\| 'pwn' # hi`"), row);
    assert.doesNotMatch(r.summary, /\n# hi/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("helpers", () => {
  assert.equal(code("a|b`c"), "`a\\|b'c`");
  assert.equal(code("x".repeat(200), 10).length, 12);
  assert.ok(compareVersions("1.6.0", "1.6.0") === 0 && compareVersions("1.10.0", "1.6.0") > 0 && compareVersions("1.5.9", "1.6.0") < 0);
});
