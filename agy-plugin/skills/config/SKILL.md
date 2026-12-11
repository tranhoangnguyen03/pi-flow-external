---
name: config
description: Inspect agy-external-flow configuration, enabled harnesses, roles, permission tiers, static model-registry diagnostics, and active/recent runs in Antigravity.
---

# External Flow Config & Status

Read-only inspection of `pi-flow-external` configuration and session runs in Antigravity (equivalent to Pi's `/external config` overview). Do not modify configuration files unless the user explicitly asks for an edit.

## What to inspect

1. Call `external_help` in parallel:
   - `external_help({ topic: "capabilities" })` — enabled harnesses, boundaries (`external_cli` vs `pi_sdk`), pinned models, supported permission tiers, and static model-registry diagnostics (e.g., missing `pi-*` model pins).
   - `external_help({ topic: "roles" })` — default harness and available roles.
2. If the user asks about permissions, a specific harness, or active/background runs, also call:
   - `external_help({ topic: "permissions", harness })` or `external_help({ topic: "capabilities", harness })`
   - `external_runs({ action: "list" })` — active and recent session runs / workflows (remember: in MCP mode, background runs do not auto-wake the session and are collected via `external_runs`).

## How to present the summary

Present a compact, scannable report for the TUI reader:
- **Default harness** and **roles**
- **Harnesses table/bullets:** name, boundary (`external_cli` / `pi_sdk`), model, supported tiers, and any **WARNING** diagnostics (such as a pinned `pi-*` model missing from the registry)
- **Active/recent runs** (if requested or running), with `runId` and status
- If the user wants to test a harness live, offer a single `readonly` `external_delegate` smoke call (do not run paid/live calls without the user asking).
