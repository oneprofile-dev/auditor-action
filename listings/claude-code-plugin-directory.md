# Claude Code plugin directory entry: CuratedMCP Auditor

Plugin files: `listings/claude-code-plugin/` (validated with `claude plugin validate`; test-installed and removed).
Intended home: root of the public repo `oneprofile-dev/mcp-auditor`.

## Submission fields

- **Plugin name**: curatedmcp-auditor
- **Display name**: CuratedMCP Auditor
- **Marketplace source**: `oneprofile-dev/mcp-auditor` (GitHub)
- **Install**: `claude plugin marketplace add oneprofile-dev/mcp-auditor` then `claude plugin install curatedmcp-auditor@curatedmcp`
- **Category**: Security
- **License**: MIT
- **Homepage**: https://www.curatedmcp.com/auditor?utm_source=claude_code&utm_medium=plugin
- **Short description** (one line): Audit the MCP servers on your machine or in your repo and flag risky or known-bad ones. Fully local.
- **Long description**:
  Adds `/mcp-audit`. It runs the open-source CuratedMCP Auditor (`npx -y @curatedmcp/auditor`), which finds every MCP server configured for Claude Code, Claude Desktop, Cursor, Codex, Windsurf, VS Code/Copilot and Gemini CLI, and flags known-bad endpoints, anonymous tunnels, raw IPs and cloud metadata addresses, credentials stored in configs, and file system or keychain access. `/mcp-audit project` scans only the configs checked into the current repo. Claude then explains each HIGH and MEDIUM finding and suggests the smallest fix, without printing secret values or editing configs unasked. The scan runs on your machine; the only network call is a read-only download of the public CuratedMCP catalog.
- **What it does with data**: reads local MCP config files; downloads the public catalog; uploads nothing (sharing is off via `--no-share`).
- **Commands**: `/mcp-audit [project]`
- **Tools requested**: `Bash(npx -y @curatedmcp/auditor@latest:*)` only.

## Before submitting

1. Merge `feat/project-scan` and publish `@curatedmcp/auditor` 1.6.0 (`/mcp-audit project` needs `--project`).
2. Copy `.claude-plugin/` and `commands/` to the root of `oneprofile-dev/mcp-auditor` and push.
3. Submit through Anthropic's plugin directory form while signed in.
