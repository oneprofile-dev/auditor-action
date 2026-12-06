# CuratedMCP Auditor plugin for Claude Code

Adds `/mcp-audit`, which runs `npx -y @curatedmcp/auditor` and explains the findings. Use `/mcp-audit project` to scan only the configs checked into the current repo.

Staged here; it is meant to live at the root of `oneprofile-dev/mcp-auditor` (copy `.claude-plugin/` and `commands/` there), so that:

```bash
claude plugin marketplace add oneprofile-dev/mcp-auditor
claude plugin install curatedmcp-auditor@curatedmcp
```
