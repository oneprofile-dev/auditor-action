# GitHub Marketplace listing: CuratedMCP Auditor

Published from the action repo's release page ("Publish this Action to the GitHub Marketplace").
Name, description, icon and color come from `action.yml`; the listing page shows the README.

## Fields

- **Name** (from action.yml, must be unique on the Marketplace): CuratedMCP Auditor
- **Description** (action.yml, max 125 chars): Scan the MCP server configs checked into your repo (.mcp.json, .cursor, .vscode and more) and fail the build on HIGH-risk servers.
- **Icon / color**: shield, purple
- **Primary category**: Security
- **Secondary category**: Code quality
- **Release tag**: v1.0.0, plus a moving `v1` tag
- **Release title**: v1.0.0: Fail PRs that add risky MCP servers

## Release notes (v1.0.0)

First release.

- Scans the MCP configs a repo ships: `.mcp.json`, `.claude/mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.codex/config.toml`, `.gemini/settings.json`. Never the runner's home directory.
- Fails on HIGH risk by default (`fail-on: high | medium | none`). Flags known-bad endpoints and packages, anonymous tunnels, raw IPs and metadata addresses, credentials stored in configs, and file system or keychain access by servers not in the CuratedMCP catalog.
- Job summary, inline annotations on the config file, and an optional sticky PR comment (`comment: true`).
- Outputs: `high`, `medium`, `total`, `config-files`, `report`, `badge-markdown`.
- Nothing from the repo is uploaded. Server commands, env values and headers are never printed.

## Short pitch (for awesome lists and posts)

**CuratedMCP Auditor Action**: a GitHub Action that fails pull requests adding risky MCP servers (known-bad endpoints, anonymous tunnels, credentials in config) to `.mcp.json`, Cursor, VS Code, Codex or Gemini configs. Runs locally on the runner; nothing is uploaded.
