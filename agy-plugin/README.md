# agy-external-flow (Antigravity Plugin)

Antigravity adapter for `pi-flow-external`. Exposes the shared delegation and workflow engine (`external_delegate`, `external_workflow`, `external_runs`, `external_help`) over a stdio MCP server alongside bundled skills:

- `pi-flow-orchestration` (`/agy-external-flow:pi-flow-orchestration`): pattern guides and recipes for multi-agent workflows.
- `config` (`/agy-external-flow:config`): read-only inspection of active harnesses, default harness, roles, static model-registry diagnostics, and recent runs.

## Requirements

- Node.js `>= 22.19.0` (native TypeScript execution)
- Dependencies installed in the repository (`npm install`, including `@earendil-works/pi-coding-agent` for in-process `pi-*` harnesses)

## Install in Antigravity

Symlink this directory into Antigravity's global plugins folder:

```bash
ln -s /absolute/path/to/pi-flow-external/agy-plugin ~/.gemini/config/plugins/agy-external-flow
```

Or register it explicitly in `~/.gemini/config/plugins.json`.

## Configuration & Environment Variables

By default, the MCP server shares `~/.pi/agent` (same v5 settings, roles, `auth.json`/`models.json`, and run records as Pi).

- `EXTERNAL_FLOW_DIR` (or `PI_CODING_AGENT_DIR`): Override the shared configuration and run-records directory.
- `EXTERNAL_FLOW_CWD`: Override the default workspace directory (defaults to the MCP server's `process.cwd()`).
- `EXTERNAL_FLOW_TRUST_PROJECT=1`: Trust project-local `.pi` settings and `.pi/workflows` (defaults to untrusted).

## Differences from the Pi Extension

- Supports CLI harnesses (`claude`, `codex`, `agy`) and registered in-process `pi-*` harnesses.
- Emits MCP `initialize` `instructions` with a delegation/workflow quick-start (including `schema` structured-output guidance) and streams `notifications/progress` updates on phase and child transitions when clients supply `_meta.progressToken`.
- `context: { mode: "none" }` is supported; `recent`/`full` parent-context snapshots return `context_invalid` because MCP does not receive Antigravity's live conversation tree.
- Background runs do not auto-wake the parent turn; collect them with `external_runs`.
- Recursive delegation inside spawned CLI children is blocked automatically via `EXTERNAL_FLOW_CHILD=1`.
