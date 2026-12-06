---
description: Audit MCP servers for risky or known-bad configs (this repo with "project", otherwise the whole machine)
argument-hint: "[project]"
allowed-tools: Bash(npx -y @curatedmcp/auditor@latest:*)
---

Run the CuratedMCP Auditor and explain the result.

- If the argument is `project`, scan only the MCP configs checked into this repo:
  `npx -y @curatedmcp/auditor@latest --project --no-share`
- Otherwise scan every MCP config on this machine (Claude Code, Claude Desktop, Cursor, Codex, Windsurf, VS Code/Copilot, Gemini CLI):
  `npx -y @curatedmcp/auditor@latest --no-share`

Exit code 1 means at least one HIGH-risk server was found; that is a finding, not a failure of the command.

Then:
1. List each HIGH and MEDIUM server with its config file and, in one line each, why it was flagged.
2. Suggest the smallest fix for each: remove the server, replace an anonymous tunnel or raw IP with the vendor's real endpoint, or move a literal credential into an environment variable reference (`${VAR}`).
3. Do not print values from `env` blocks or headers, and do not edit any config without asking first.
4. If nothing is HIGH, say so in one line and stop.
