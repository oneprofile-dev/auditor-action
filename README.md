# CuratedMCP Auditor Action

Fail pull requests that add risky MCP servers. Scans the MCP configs checked into your repo (`.mcp.json`, `.claude/mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.codex/config.toml`, `.gemini/settings.json`) with [`@curatedmcp/auditor`](https://www.curatedmcp.com/auditor?utm_source=github&utm_medium=action&utm_campaign=readme), writes a job summary, and fails on HIGH risk.

```yaml
on: pull_request
jobs:
  mcp-audit:
    runs-on: ubuntu-latest
    steps: [{ uses: actions/checkout@v4 }, { uses: oneprofile-dev/auditor-action@v1 }]
```

## Only on PRs that touch MCP configs

```yaml
name: MCP audit
on:
  pull_request:
    paths: [".mcp.json", ".claude/mcp.json", ".cursor/mcp.json", ".vscode/mcp.json", ".codex/config.toml", ".gemini/settings.json"]
permissions:
  contents: read
  pull-requests: write   # only if comment: true
jobs:
  mcp-audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oneprofile-dev/auditor-action@v1
        with:
          comment: true
```

## Inputs

| Input | Default | Meaning |
|---|---|---|
| `path` | `.` | Directory to scan; one per line for monorepos |
| `fail-on` | `high` | `high`, `medium` or `none` |
| `comment` | `false` | Post one sticky PR comment when there are findings (needs `pull-requests: write`; fork PRs only get a warning) |
| `offline` | `false` | Skip the read-only catalog download (more servers rate HIGH) |
| `auditor-version` | `1.6.0` | `@curatedmcp/auditor` version (1.6.0+) |

Outputs: `high`, `medium`, `total`, `config-files`, `report` (JSON path), `badge-markdown`.

## What it never does

Nothing from your repo is uploaded. Server commands, args, env values and header values are never printed, so secrets in a config stay out of logs, summaries and comments. The only network call is the read-only public catalog download.

## Badge

```markdown
[![MCP configs audited by CuratedMCP](https://img.shields.io/badge/MCP_configs-audited_by_CuratedMCP-6366f1)](https://www.curatedmcp.com/auditor?utm_source=github&utm_medium=action&utm_campaign=readme_badge)
```

Runs on Linux and macOS runners. MIT licensed.
