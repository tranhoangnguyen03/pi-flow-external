# Changelog

All notable changes to pi-flow external are documented here.

## [0.10.0-external.0] - 2026-12-10

### Added
- Headless MCP host adapter (`src/mcp/host.ts`), zero-dependency stdio JSON-RPC 2.0 MCP server (`src/mcp/server.ts`, `bin/agy-external-flow-mcp.ts`), and repo-checkout Antigravity plugin bundle (`agy-plugin/`) exposing `external_delegate`, `external_workflow`, `external_runs`, and `external_help` for CLI harnesses (`claude`, `codex`, `agy`) and registered in-process `pi-*` harnesses against the shared `~/.pi/agent` configuration directory.
- MCP `initialize` `instructions` cheat sheet (including `agent(..., { schema })` return-type semantics), live `notifications/progress` streaming on phase/child transitions with elapsed seconds, concurrent `∥` markers, and cumulative cost (`_meta.progressToken`), and `/agy-external-flow:config` read-only status skill in `agy-plugin/skills/config/SKILL.md`.
- Static model-registry diagnostics for registered `pi-*` harnesses in both `external_help(topic: "capabilities")` and `external_help(topic: "roles")`, plus host-aware (`pi` vs `mcp`) help guidance with explicit `schema` return-type semantics.
- Phase-grouped `Children:` summary block (with `∥` concurrent vs `→` sequential phase markers, status, profile, model, tier, duration, per-child/total cost, and child `runId`) in `external_workflow` completion and failure text, plus `scriptPath`, `runId`, and a `Resume:` hint on failed workflows.
- Actionable empty-turn diagnostics (`stopReason`, `outputTokens`, `toolCalls`, and missed `structured_output` indicator) when a Pi child finishes without final assistant text.
- Recursive delegation guard (`EXTERNAL_FLOW_CHILD=1`) stamped on spawned CLI children in `src/core/cli-process.ts` so nested Antigravity children cannot recursively fan out through the MCP plugin.
- `drainChildTrees()` in `src/core/process-tree.ts` so orderly host shutdown escalates pending `SIGKILL` timers before process exit.

### Changed
- `captureParentContext()` and `restoreRenamedLaunchers()` gracefully handle headless session managers without Pi conversation branches (`context: recent | full` returns `context_invalid`).

### Fixed
- Accept the captured `structured_output` payload in `spawnSubagent()` when a `pi-*` workflow child obeys `terminate: true` and ends without trailing assistant prose, instead of failing with `Subagent produced no final assistant text`.
- Attribute drained parallel workflow siblings to `Cancelled because workflow failed: <cause>` (logged as `cancelled` rather than `failed`) instead of copying the failing sibling's raw error message onto the cancelled child.

## [0.9.0-external.0] - 2026-12-04

### Added
- Read-only scrollable modal viewer for `/external runs` inspection (replacing `ctx.ui.editor`), with safe Markdown rendering and `Next page` / `Back` pagination actions.
- Direct `/external runs <runId>` deep-link command (opens the run menu in interactive UI or prints the formatted summary headlessly).
- Shared human-readable run formatters (`formatRunSummary`, `formatRunLaunch`, `formatRunDiagnostics`, `formatInspectView`) used by both `/external runs` and `external_runs` cards without changing the machine-readable tool contract.

### Changed
- Lead run list rows with status icons and task descriptions, humanize statuses/timestamps/NDJSON diagnostics, and place `runId` at the end for faster scanning.
- Reorder `/external runs` menu actions to surface `Final` (when ready), `Output`, `Summary`, and workflow children (with status icons) ahead of `Launch`, `Diagnostics`, and `Refresh`, with a contextual header showing description, status, harness, timing, and output readiness.

### Fixed
- Recognize `"pi"` as a valid backend in `scripts/field-report.mjs` so named Pi harness runs are no longer flagged as missing or unknown.

## [0.8.0-external.3] - 2026-12-03

### Fixed
- Keep wizard-only creator tools (`pi_flow_role_create` and `pi_flow_harness_create`) inactive by default and across `/tree` navigation on Pi 1.4+ / 1.8 (`defaultActive: false` plus `session_tree` cleanup).
- Respect `toolsRemoved` entries across the session branch when restoring renamed launcher tools (`Agent`/`workflow`), so explicitly disabled launchers stay off on Pi 1.4+ / 1.8.
- Replace `@earendil-works/pi-ai`'s `StringEnum` in public tool parameter schemas with a TypeBox-typed `stringEnum` helper, fixing `Static<...>` inference and preventing stray `"~optional": true` keys from leaking into serialized schemas under TypeBox `1.3.27`.
- Align `SafeMarkdown.render()` with Pi TUI `1.8.0`'s `readonly string[]` return type.

### Changed
- Bump development dependencies to `@earendil-works/pi-*@1.8.0` and `typebox@1.3.27` while keeping `peerDependencies` at `>=1.3.0 <2.0.0`.

## [0.8.0-external.2] - 2026-12-01

### Fixed
- Omit `--effort` on Antigravity (`agy`) calls when the configured model ID already encodes an effort suffix (`-low`, `-medium`, `-high`, `-xhigh`, or `-max`), preventing `invalid model selection (... conflicts with --effort=...)` failures on `agy 1.5+` while keeping `--effort` for unset or non-suffixed models.
- Append an actionable hint pointing to `agy models` and `/external config` when `agy` fails with `invalid model selection` (for example, retired model IDs).

## [0.8.0-external.1] - 2026-11-29

### Changed
- Revise `README.md` for first-time visitors across GitHub, npm, and `pi.dev/packages`: lead with value proposition and differentiators, consolidate supported harnesses and permissions into one table, fix the Pi host requirement (`>=1.3.0 <2.0.0`), streamline the quickstart, move historical migration/retirement notes into a compact linked section, and use absolute GitHub URLs so links render reliably on all package registries.
- Reorganize `docs/README.md` into a progressive user journey (Start Here, Everyday Use & Workflows, Programmatic Integration, Upgrading & Migrations, and Maintainers & Archives).
- Expand `package.json` `description` and `keywords` for clearer discovery on npm and `pi.dev/packages`.

## [0.8.0-external.0] - 2026-11-29

### Breaking
- Muse Code (`muse`) is retired as an execution backend. Existing v5 settings, instruction overrides, and historical receipts remain readable and inspectable, but new launches and resume on `muse` are blocked with no fallback. Use `0.7.0-external.0` if you still need the Muse adapter.
- `external_help({ topic: "contracts", tool })` now returns behavioral semantics and workflow helpers only; redundant raw JSON Schema copies and hardcoded example envelopes were removed (use native `describeTool` for exact TypeScript input/output declarations).

### Changed
- Widen `@earendil-works/pi-*` `peerDependencies` from `~1.3.0` to `>=1.3.0 <2.0.0` and support Pi 1.7's `max` thinking level on named `pi-*` harnesses.
- Flatten `external_delegate`'s input schema (removing the triplicated root `anyOf`/`not` wrapper), cutting its JSON schema size by ~67% while keeping runtime validation of `role` vs legacy `subagent_type`.
- Update `CODEX_MODEL_PRICES_USD_PER_MILLION` to cover the current Codex CLI (`0.172.0`) model crop (`gpt-6.2-*`, `gpt-6.1-*`, `gpt-6-*`, `gpt-5.6-*`) and active `gpt-5.4` family rates.
- Disclose `untrusted_project_danger` in receipts, run banners, and delegation cards when launching a `danger` external CLI inside an untrusted project (warn-only; nothing is blocked).

### Fixed
- Extend run-record secret redaction (`redactSecretText`) to mask raw Anthropic, OpenAI, GitHub, and Slack token prefixes in free text.
- Resolve project `defaultHarness` and trust state in `before_agent_start` so the first delegation card in a trusted project reflects project overrides accurately.
- Tighten Antigravity (`agy`) transient retry matching so hard authentication failures and generic timeouts fail immediately instead of retrying.
- Shorten process-group `FORCE_KILL_DELAY_MS` from 3s to 2s to give stubborn children more flush margin inside the 4s session-shutdown grace window.

## [0.7.0-external.0] - 2026-11-25

### Changed
- Start the `0.7` version series at `0.7.0-external.0`. This is a numbering reset from `7.0.0-external.0`, not a rollback. Existing releases, settings, and receipts are unchanged.
- Installs pinned to the previous version or constrained to the `7.x` series must select the new npm version explicitly.

## [7.0.0-external.0] - 2026-11-25

### Breaking
- Grok (`grok`) and OpenCode (`opencode`) are no longer execution backends. Use a supported harness for new tasks and update saved workflows and exact selectors that select either backend. There is no automatic replacement or cross-backend resume. Use `6.3.0-external.2` if you still need those adapters.
- Existing v5 settings, instruction overrides, and receipts are not migrated or removed. Retired entries stay inactive, and old receipts remain inspectable. Explicit calls to supported harnesses still work with a retired default. Choose a new global default with `/external config harness default <harness>`, or update the `defaultHarness` key in trusted project settings if it overrides that choice.

## [6.3.0-external.2] - 2026-11-24

### Changed
- Shorten `external_runs` tool guidance while documenting cursor locations by response shape and when `wait` can return with pending work.
- Use explicit `readonly` tiers in read-only examples and suggest switching to a compatible harness when Antigravity cannot enforce the requested tier. Defaults and permission enforcement are unchanged.

### Fixed
- `page_too_small` now suggests a valid, pageable `runIds` inspection rather than the legacy `runId` field.
- Separate the cancellation test's startup wait from the short deadline used to exercise timeout behavior.

## [6.3.0-external.1] - 2026-11-07

### Fixed
- Explicit Claude/Codex subscription selection now builds a child-scoped environment, strips conflicting inherited API overrides and verifies the CLI-reported authentication method before a task. Default inherited host/API authentication and the parent's Pi model credentials are unchanged.
- External CLI execution and resume paths use the same isolated environment; `/external doctor` tests explicit selections under it.

### Verification
- Add parallel child environment and status-mismatch regression tests, plus a full PiG 0.5.3 / Node 24.15.0 installed-shell test against the Flow source commit. Fixture mode executes Flow's four model tools and a private `models.json` Pi SDK child; real host login, interactive TUI and account-side billing remain separate acceptance gates.
- See `docs/pig-shell-flow-qualification.md` for evidence limits and manual verification requirements.

## [6.3.0-external.0] - 2026-11-05

### Added
- Focused Runs, Workflows and Help pages in the existing `/external` control center. Runs reuses its inspection and cancellation UI and offers a summary plus confirmed receipt maintenance. Workflows browses validated saved metadata and source paths without execution; untrusted project scripts remain hidden.
- Help puts brief usage and mode guidance first, with the full command reference and diagnostics behind explicit selections.

### Compatibility
- Existing `/external runs`, `/external workflows`, `/external doctor`, and detailed commands still run unchanged in headless and interactive sessions. No new backend, saved workflow executor, configuration storage, permissions or model calls are introduced.

### Verification
- Focused modal navigation, trust filtering and maintenance confirmation tests. Live terminal review remains a follow-up.

## [6.2.0-external.0] - 2026-11-05

### Changed
- Bare `/external` now opens a lightweight control center with a direct three-mode selector and Configuration → Global / Agents / Roles. `/external config` opens the new configuration navigator.
- Default command suggestions show four feature-level entries instead of every advanced action. Namespaces reveal deeper commands progressively; exact existing commands and headless behavior remain available.
- Keep the existing agent/role editor, validation, confirmation and permission behavior. The modal does not add configuration storage or initiate diagnostics by opening.

### Verification
- Add focused command-completion and TUI/RPC navigation tests. Live terminal interaction still needs an explicit smoke check.

## [6.1.0-external.0] - 2026-11-01

### Added
- Frontline Worker mode: a short, opt-in instruction nudges the parent agent to investigate, implement, and verify work directly while preserving selective delegation.

### Changed
- `/external mode` now cycles Normal → Orchestrator → Frontline Worker → Normal. The second press selects Frontline Worker instead of turning Orchestrator off; the third returns to Normal.
- Use a three-state session entry while continuing to read old enabled/disabled entries. Resumes and session-tree navigation keep the active branch's mode. The status bar names either active nudge.

### Compatibility
- Normal still injects no Flow system prompt. The previously approved Orchestrator prompt is unchanged; detailed guidance remains on demand. `/external` and `/external config`, tools, permissions, workflow behavior, and approval rules remain unchanged. No settings migration is needed.

## [6.0.0-external.0] - 2026-11-01

### Breaking
- Pre-v4 installations are no longer converted. Settings v1–v3, `harnesses.json`, seed markers and extension profiles under `subagents/` are still detected and block delegation, with a message naming the last converting release. To upgrade such an installation: install `@tranhoangnguyen0310/pi-flow-external@5.5.0-external.2`, run `/external config convert` until settings are version 5, then upgrade. Version 4 → 5 conversion is unchanged.
- `/external [danger]purge-old-files` is removed (and its Config Hub entry). Leftover legacy files are ignored; delete them manually if wanted. Command mapping: `/external [danger]purge-old-files` → no replacement.

### Changed
- All six CLI backends (and OpenCode's session export) now run through one shared process runner. Abort still kills the whole process tree, oversized output still fails the run, and stderr stays bounded; error messages are unchanged.
- Removed the unreachable pre-v5 profile catalog code path. Delegation behavior for settings v5 is unchanged.

### Compatibility
- No change to permissions, result contracts, `external_runs`, workflows, or v5 settings. No live-provider run was performed for this release; the offline suite covers the refactored process runner.
## [5.6.0-external.0] - 2026-11-01

### Added
- `/external mode` toggles a session-scoped Orchestrator Mode that nudges the main Pi agent toward early, useful delegation. The state follows the active session branch across resume and tree navigation, with a visible status indicator when enabled.

### Changed
- Normal mode no longer injects Flow's coordinator prompt. Orchestrator mode injects only the chosen short instruction; detailed coordination guidance stays available through `pi-flow-orchestration` and `external_help` on demand.

### Compatibility
- `/external` and `/external config` retain their settings UI. Delegation tools, runtime behavior, permissions, approvals, global config, and existing saved workflows remain unchanged. Mode is off by default.

## [5.5.0-external.2] - 2026-10-27

### Fixed
- Document Codex's rejection of `uniqueItems` in strict output schemas and provide a theme-counting adaptation that counts each summarized source once per theme without that keyword.
- Link the schema compatibility guidance from the orchestration runtime notes and test the documented fragment through Flow's workflow runtime, including repeated labels and failed/unreadable sources.

### Verification limits
- No execution-engine, permission, public API, or automatic-retry changes. The offline regression checks the example's schema shape and counting behavior; a fresh live parent-agent adaptation trial has not been run for this patch.

## [5.5.0-external.1] - 2026-10-26

### Changed
- Make the parent-agent journey the center of Flow's delegation guidance: delegate independent assignments directly and reach for `external_workflow` when sequencing or grouped work adds value.
- Shorten always-loaded coordinator guidance and `external_help({ topic: "usage" })`, keeping detailed harness, contract, and supervision behavior available on demand.
- Reorganize the installed `pi-flow-orchestration` skill, work-shape selector, and user playbook around concrete assignments and adaptable examples. Independent review starts with a fresh child and explicit necessary evidence; the parent remains responsible for the decision.
- Clarify that coordinated launches follow existing user approvals and describe assignments, order, allowed changes, and deliverable. Fix an obsolete help-topic cross-reference.

### Compatibility
- No execution-engine, permission, workflow-helper, or public API changes. Existing four recipe scripts and saved workflows remain compatible.
- Real parent-agent quality comparison is described in the maintainer evaluation guide but was not performed for this change. TypeScript, automated recipe and contract checks are the CI coverage.

## [5.5.0-external.0] - 2026-10-24

### Added
- Read-only harness capability discovery through `external_help({ topic: "capabilities", harness? })` (#79, #95). Omit `harness` for a compact summary or select a built-in CLI or registered `pi-*` harness for details about permissions, structured child answers, resume, budgets, cost reporting, retries, context sharing, and Pi resources.
- Capability records distinguish configured/enabled state from `readiness: "not_probed"`, and Flow's structured run receipts from support for schema-constrained child answers. Discovery launches no processes, reads no credentials, calls no providers, and writes no files.

### Changed
- Permission help is generated from shared per-tier facts, including each Pi tier's exact tools. Budget-support disclosures use shared backend metadata. Existing execution permissions and budget enforcement are unchanged.

### Fixed
- Capability discovery respects valid OpenCode role overrides instead of marking the whole harness invalid when a binding supplies a compatible model or effort setting.
- Claude permission help uses the current effective UID and correctly reports `--permission-mode auto` under root.
- Active in-process Pi child rows show `Pi SDK child · host access` instead of `external host access`.

### Release
- Publishes the capability changes merged in #95 under a fresh version. That merge retained the already-published `5.4.1-external.0`, so its release workflow reused the existing tag and skipped publishing; this release includes those changes without rewriting any published version or tag.

## [5.4.1-external.0] - 2026-10-23

### Fixed
- Bounded-repair now rejects non-Codex harnesses before starting any editor. Supporting edit and readonly permissions alone does not provide the shell access and structured output required by QA.
- Repair guidance now states the Codex-only limit and requires checks compatible with its read-only sandbox. Regression tests cover rejection before edits and default/explicit Codex execution.

## [5.4.0-external.0] - 2026-10-23

### Added
- Packaged native Pi `pi-flow-orchestration` skill with on-demand pattern selection, Flow-specific permission and handoff rules, and four tested scripts: parallel sweep, branch-and-converge, adversarial review, and user-authorized bounded repair.
- New orchestration playbook and offline evaluation guide. Deterministic tests run the recipe scripts through the actual workflow runtime with stubbed children, including failure and authorization cases.

### Changed
- Coordinator/workflow tool guidance now points agents to the skill when tasks genuinely need multiple agents, while preferring direct delegation for simple tasks. `external_help` workflow guidance links to the skill, and the README/workflow docs explain discovery and usage.
- npm manifest now ships and declares the skill and its recipes; no new runtime helpers, permission semantics, or workflow APIs were introduced.

## [5.3.0-external.0] - 2026-10-20

### Added
- Generated public contract discovery and explicit context-handoff guidance (#78):
  - `external_help({ topic: "contracts", tool? })` returns a compact index (≤ 1.5 KiB) across `external_delegate`, `external_workflow`, `external_runs`, and `external_help` (including whether `external_workflow` is registered), or per-tool contract detail (`{ tool, contractVersion, registered, actions, purpose, input, output, semantics, examples, helpers? }`) generated directly from the executable tool schemas (`src/contract/help.ts`).
  - `external_help` now declares `outputSchema` (`externalHelpOutputSchema`) and returns the versioned `contractVersion: 1` envelope (`action: "help"`).
  - Exported `AGENT_OPTION_KEYS` and `WORKFLOW_HELPERS` in `src/contract/workflow.ts`, shared by `normalizeAgentOptions` and workflow help rendering.
  - Added explicit context-handoff guidance and copyable, test-verified codemode examples (typed error handling, batch summary inspection, paged `final` retrieval, and reference-capable explicit evidence handoff with bounded evidence selection and omissions disclosure) in [docs/public-contract.md](docs/public-contract.md) and the `usage` playbook.

### Changed
- Unknown `external_help` `harness` filters on `roles`/`permissions` and unknown `tool` selectors on `contracts` now return a typed `selection_invalid` error receipt (`ok: false`, `isError: true`, `data: null`) instead of throwing. Blank/whitespace `harness` and `tool` placeholders continue to normalize to omitted.

### Fixed
- `describeTool("external_delegate")` in Pi codemode now renders all input properties and both `role` and `subagent_type` selector branches instead of `{ [key: string]: unknown; }` (`agentToolParameters` in `src/contract/agent.ts` repeats shared property and required definitions inside each root `anyOf` branch while preserving `validateToolArguments` parity).

## [5.2.0-external.0] - 2026-10-20

### Changed
- Requires Pi 1.3: peer dependencies on `@earendil-works/pi-agent-core`, `pi-ai`, `pi-coding-agent` and `pi-tui` move from `~0.99.2` to `~1.3.0`.
- Node 26 is supported and tested in CI. `npm run e2e` no longer passes `--experimental-transform-types`, which Node 26 removed; the sources now use erasable TypeScript syntax only and load through Node's built-in type stripping.

### Fixed
- `external_delegate` and `external_workflow` no longer disappear from a session saved before the #85 rename. Pi restores a resumed or tree-navigated session's tool loadout from its transcript, and the legacy names `Agent` and `workflow` no longer register. Each legacy name the restored loadout declares now activates its replacement. A launcher stays off when the loadout also declares its current name, or when `--tools -<name>` or `--no-tools` excludes it.

## [5.1.1-external.0] - 2026-10-20

### Changed
- Simplified `external_runs` action-specific argument guidance (#87):
  - Consolidated `externalRunsParameters`, `EXTERNAL_RUNS_PARAMETER_KEYS`, `EXTERNAL_RUNS_EXAMPLES`, `EXTERNAL_RUNS_ACTION_SPECS`, and `formatExternalRunsActionGuidance()` in `src/contract/runs.ts` so schema descriptions, on-demand `external_help` (`usage` and `workflow`), and documentation share one authoritative per-action argument matrix (`required`, `optional`, and dynamically derived `inapplicable` fields).
  - Clarified single-target `inspect` (`1` ID, views `summary|output|diagnostics|final|launch`) vs. batch `inspect` (`2-20` IDs, `summary` view only), and `cursor` (`runs` stream) vs. `workflowCursor` (`workflows` stream, inapplicable when `workflowRunId` filters to one workflow's children).
  - Updated `request_invalid` and `cursor_invalid` error messages across `list`, `inspect`, `wait`, and `cancel` to identify the applicable action and include a minimal valid JSON call example while preserving #62 forced-placeholder normalization and supervision invariants.

## [5.1.0-external.0] - 2026-10-19

### Added
- Live background run status bar (`pi-flow-runs`), completion notifications, and debounced follow-up wake messages (`pi-flow-background-settled`) for UI sessions:
  - Active background root runs (`external_delegate` and `external_workflow` launched with `background: true`) display a live footer indicator (`pi-flow N bg (...)`) without colliding with usage reporting (`pi-flow`) or double-counting workflow child tasks.
  - When an uncollected background root run settles across a turn boundary, UI sessions emit a completion notice and queue a debounced follow-up wake message (`deliverAs: "followUp"`) carrying the redacted `PublicRun` summary and `external_runs` inspection command.
  - Wake delivery is automatically suppressed for foreground runs, workflow children, caller cancellations (`external_runs cancel`), closed or switched sessions, and runs already collected in the turn via `external_runs wait` or `inspect`.

## [5.0.1-external.0] - 2026-10-19

### Changed
- Clarified background execution guidance across the coordinator prompt, `external_help` (`usage` and `workflow`), tool parameter descriptions, background launch receipts, and docs:
  - When the parent has independent local work (`read`, `edit`, `bash`) that does not touch files the delegated run may change, pass `background: true` and complete that local work before calling `external_runs wait`.
  - Ending a turn does not stop a background run: when the user asks to leave work running, switch tasks, or check back later, report the `runId` and proceed with the other task or end the turn without calling `external_runs wait`.
  - Background launch receipts for `external_delegate` and `external_workflow` now instruct the model to finish independent local work or report the `runId` and proceed/end its turn before calling `external_runs`, avoiding an immediate-wait reflex.

## [5.0.0-external.0] - 2026-10-15

### Breaking
- Renamed the orchestration tool **`workflow` → `external_workflow`**, following PR #86's direct-tool rename precedent. There is no alias or automatic translation. Update `tools.workflow(...)` → `tools.external_workflow(...)`, `describeTool("workflow")` → `describeTool("external_workflow")`, exact-name hooks, tool allow-lists, and receipt checks. A stale call may reach another extension's `workflow` tool rather than fail.
- New workflow receipts report `tool: "external_workflow"`. Envelope `contractVersion: 1`, `action: "run"`, run `kind: "workflow"`, `wf_...` IDs, saved scripts, and script helpers such as `agent()` remain unchanged. Settings stay at version 5; no conversion or saved-run rewrite is required. Help topic `workflow`, extension option `{ workflow: false }`, and E2E `--workflow` are unchanged.
- Update Flow's `pi-cc-extensions` `excludeRenderers` entry from `"workflow"` to `"external_workflow"` (alongside `"external_delegate"` and `"external_runs"`), preserve unrelated entries, and restart Pi. See the [workflow tool migration guide](docs/migration-workflow-to-external-workflow.md).

### Changed
- Parent guidance requires a plain-language pre-launch briefing covering purpose, assignments, parallel/sequential order, allowed changes, and deliverable, with the same roadmap in `meta.phases` and actual transitions marked by `phase()`. This follows the user's existing approval policy; it is not a runtime-verified chat-message gate.
- Workflow cards now display existing planned-phase details, including future stages. Help and examples explain the roadmap, actual progress, and explicit launch inspection for retrieving recorded plans during background runs and after completion. Phases remain optional for existing saved scripts; declared intent is not proof of execution.

- Foreground/background guidance now puts the selection rule and ownership up front: foreground also supports parallel work; background is for independent work or an explicit request, has no automatic completion delivery, and requires collection in the owning session. The runtime guide includes outcome-aware, paged collection instead of teaching immediate background-then-wait. Permission descriptions distinguish native tool restrictions from OS sandboxing.

### Fixed
- Phase explanations use the existing secret redaction before display, and supplied phase details must be strings rather than silently rendering malformed values.

## [4.0.0-external.0] - 2026-10-13

### Breaking
- Renamed the direct delegation tool **`Agent` → `external_delegate`** (#85). Flow no longer registers `Agent`; there is no alias or automatic translation. Update `tools.Agent(...)` → `tools.external_delegate(...)`, `describeTool("Agent")` → `describeTool("external_delegate")`, exact-name hooks, tool allow-lists, and receipt checks. Stale calls may reach another extension's `Agent` tool rather than fail.
- New direct receipts report `tool: "external_delegate"`. Envelope `contractVersion: 1`, `action: "delegate"`, run `kind: "agent"`, and workflow `agent()` remain unchanged. Settings remain version 5; no settings conversion or saved-run rewrite is required.
- Update Flow's entry in `pi-cc-extensions` `excludeRenderers` to `"external_delegate"` (alongside `"workflow"` and `"external_runs"`). Preserve unrelated entries, including `"Agent"` if another extension needs it, and restart Pi. See the [tool migration guide](docs/migration-agent-to-external-delegate.md).

### Changed
- Current documentation, coordinator guidance, and help use the namespaced direct tool name. Background guidance explicitly states that runs do not notify or resume the parent session: collect them through `external_runs` (`wait`, then `inspect` with `view: "final"` for a successful answer; inspect outcomes and diagnostics for failures).

## [3.2.1-external.0] - 2026-10-05

### Changed
- Reorganized documentation suite: user guides remain in `docs/`, maintainer specifications and runbooks moved to `docs/maintainer/`, and historical planning documents moved to `docs/archive/`.
- Published package no longer includes internal agent instructions (`AGENTS.md`, `CONTEXT.md`, `CLAUDE.md`), maintainer runbooks, or historical plans.
- Explicit file listing in `package.json` replaces globs to ensure strict CI release check tracking.

## [3.2.0-external.0] - 2026-10-02

### Added
- Versioned public contracts for `workflow` and every `external_runs` action (issue #77), sharing the `Agent` envelope from 3.1.0: `outputSchema`, matching `structuredContent`, and `isError === !ok`. `ok` describes the operation, so inspecting or waiting on a failed run is `ok: true`. See [docs/public-contract.md](docs/public-contract.md), which replaces `docs/agent-public-contract.md`.
- `external_runs` payloads:

  | Action | `data` |
  |---|---|
  | `list` | `{runs, workflows, nextCursor?, nextWorkflowCursor?}` |
  | batch `inspect` | `{mode: "batch", entries, nextCursor?}` |
  | single `inspect` | `{mode: "single", runId, view, page: {text, encoding, complete, nextCursor?}, finalAvailable?, outputStatus?}` |
  | `wait` | `{mode, completed, pending}` |
  | `cancel` | `{runId, status}` |

  Every row is one `PublicRun` shape, with evidence integrity and callable `refs`. In `wait`, a structured value is inline only when it is in memory, its text result was delivered whole, and its encoded JSON fits both 16 KiB and what remains of the structured channel's own copy of `limitBytes`, spent in request order. Otherwise it is delivered by reference.
- An agent's `final` view now serves a settled successful result still held in the registry, so a `refs.final` reference resolves even when the run's evidence was never saved.
- Workflow receipts. A foreground root that failed, was cancelled or timed out is `ok: false` and keeps its run. A background launch is `ok: true` once accepted. A root that succeeded after catching child failures stays `ok: true`, reports `run.children.failed`, and adds the warning `handled_child_failures` and a sentence in its text result. Failures are counted where the script receives them, including calls that fail before a child is indexed; always-fatal failures are excluded. Journals record the count (`childFailures`) and report integrity: a torn last line is `incomplete`, a bad line mid-file is `damaged`.
- New error codes: `request_invalid`, `run_unavailable`, `run_not_live`, `cursor_invalid`, `cursor_stale`, `page_too_small`, `session_unavailable`, `script_invalid`, `storage_unavailable`.

### Changed (compatibility)
- **Expected `external_runs` and `workflow` failures are returned, not thrown.** Messages are unchanged except where noted. Direct callers and scripts that relied on a rejection must check `ok` or `isError`. Interrupted waits, unexpected exceptions, schema validation and `tool_call` blocks still throw.

  | Previously thrown message | Now returned with code |
  |---|---|
  | "Invalid run ID"; "Invalid workflow run ID"; "inspect accepts either runId or runIds, not both"; "cancel accepts either runId or runIds, not both"; "cancel targets one run at a time"; "inspect runIds requires 1-20 run IDs"; "wait requires 1-100 run IDs"; 'Batch inspect (runIds) only supports view: "summary"'; "limitBytes must be finite" | `request_invalid` |
  | "Run is unknown or unavailable in this session" | `run_unavailable` |
  | "Run is no longer live in this session; cancellation cannot be confirmed"; "Run … is unavailable for live waiting" | `run_not_live` |
  | "Invalid cursor"; "Cursor belongs to a different run/view/list scope"; "Batch cursor does not match the requested run IDs…"; a batch cursor from another session (message is now "Cursor belongs to a different session or project") | `cursor_invalid` |
  | "Run changed while paging; restart inspection without a cursor"; "Cursor points past available evidence"/"outside available workflow content" (message is now the "Run changed while paging" text) | `cursor_stale` |
  | "Batch summary for … does not fit within limitBytes…" | `page_too_small` |
  | "external_runs requires a persisted originating session" | `session_unavailable` |

- Failed workflow rows now set `isError`, so they render red like failed `Agent` calls.
- **Output and diagnostics pages concatenate losslessly.** Each new message after the first carries a leading `\n` separator inside the page text and items; agy/muse streaming deltas still join into one message. Previously, two messages split across a page boundary ran together. Byte offsets shift, so inspection cursors issued by earlier versions fail with `cursor_stale`; restart without a cursor.
- Batch `inspect` serves an entry only when it fits `limitBytes` in both the text and the structured result, so text pages may hold fewer entries than before.
- Live output pages, in-memory wait results and workflow views (from memory or the journal) are now redacted in full before they are measured or sliced. Previously they were served unredacted.
- `/external runs` reads the structured contract. Stale cursors restart from page 1 by code, now including paged summaries. Other failures show a notice and keep the navigator open instead of closing it.
- An unreadable workflow journal in this project is reported as `run_unavailable` with its read error; another project's journal is reported like an unknown run.

## [3.1.1-external.0] - 2026-10-02

### Fixed
- `external_runs list` no longer reports live work as `interrupted_or_uncertain` on later pages, or lists a live run twice. Live state now replaces a run's persisted row on whichever page that row falls. Live runs with no persisted row yet (for example, while evidence writes fail) are paged first and count against `limit`, so every page stays within `limit`. The cursor bookmarks the last such run in registry order, so persisting one between pages never skips another; it can only appear twice (once live, once persisted). If the bookmarked run has left the registry, the next page fails with "Run list changed while paging" instead of guessing. A run started after the listing reached its persisted rows appears in the next fresh listing.
- One unreadable workflow journal (an incompatible version, a corrupt start line, or a read error) no longer fails the whole `list`. It is listed as one `interrupted_or_uncertain` row with the read error; `inspect` of that ID still reports the error.
- A workflow launched after its session closed no longer throws with its journal left open. The journal is settled as failed, and the call returns an error result naming the closed session.
- Workflow resume no longer reveals that another project's run exists: it reports the same "run journal not found" message as an unknown run ID.

## [3.1.0-external.0] - 2026-10-02

### Added
- Versioned Agent receipts (`outputSchema`, `structuredContent`, and accurate `isError`) for native Pi codemode. Scripts must check `ok`; expected failures are data, while host dispatch failures and unexpected exceptions still throw.
- Registry-backed lifecycle/output/evidence projections, a 16 KiB UTF-8 JSON inline cap, inspect references, and explicit output-redaction warnings. Human renderer details remain separate. Workflow and supervision contracts remain follow-up work.

### Changed
- Require Pi `~0.99.2`, with development packages pinned to 0.99.2; older hosts are no longer claimed as supported. Pi children inherit registered providers and runtime API keys through ModelRuntime. Flow retains six concrete thinking levels (not SDK `max`); virtual models are rejected because their registrations cannot be inherited.
- Port isolated faux-provider and E2E harnesses to Pi 0.99.2. Native codemode regressions cover returned errors, host rejection/throws, redaction, declaration discovery, and background settlement during evidence reads.

## [3.0.0-external.0] - 2026-10-01

### Breaking: configuration v5 (issue #73)
- Require explicit v4→v5 conversion before delegation. `/external config convert` (or **Preview format update…** on the guided recovery screen) previews changes, preserves `settings.v4.backup.json` and original files, and installs instruction copies before activation. Pre-v4 installations first convert to v4, then v5. No automatic consolidation of repeated pins or deletion of copied instructions.
- Replace `/external config harnesses` → `/external config harness list`; `/external config enable|disable|default NAME` → `/external config harness enable|disable|default NAME`.
- Replace the `/external config harness create` interview → `/external config harness create pi-NAME --model provider/model [--effort LEVEL] [--preset minimal|skills]`, which saves offline and sends no request, or `/external config harness assist` for the model-assisted interview, which smoke-tests before saving.
- Replace `/external roles` → `/external config role list`; `/external role create` → `/external config role create NAME` (or `/external config role assist`); `/external role inspect ROLE HARNESS` → `/external config role inspect ROLE --harness HARNESS`; `/external role override ROLE HARNESS` → `/external config role edit ROLE --harness HARNESS` for instructions, or `/external config role set ROLE --harness HARNESS` for model, effort, budget, or tools. Removed routes are not aliases.
- Bare `/external` and `/external config` now open the guided window in the terminal and in RPC instead of printing text. Scripts that read their output should use `/external config text`, which prints the configuration in any mode. Without UI, both commands still print text.
- Canonical binding identities use `harness/role`; unambiguous legacy exact selectors remain accepted. Separate path segments prevent hyphenated identity collisions.

### Added
- Name-based model selection from backend catalogs/aliases and Pi registry, current-value markers, searchable menus, readable access settings, timeout presets and role customization summaries. Model lists come from Codex's local catalog, Claude aliases, or the Antigravity/Grok/OpenCode `models` command when a picker opens; Muse has no listing. Listing sends no prompt but a CLI may contact its service. A listed model or configured account does not imply account eligibility; manual IDs remain a fallback. The window offers Antigravity and Grok only the reasoning levels their adapters forward unchanged.
- Guided modal configuration through `/external` and `/external config`: agent-first settings, role customization, registry-backed Pi creation, contextual checks, recovery, and Advanced. Existing explicit commands remain available; RPC uses standard dialogs and headless mode retains text output. Opening the window never probes or sends a model request.
- Role customization distinguishes **Same as <agent>** (remove the role's own value and inherit) from **Use <agent> settings** (an explicit native CLI default, even over an agent pin).
- Guided Pi creation (**Add a Pi agent…**) picks a provider and model from Pi's registry, then a name, and saves offline only on **Create agent**. **Send a test message…** is a separately confirmed, potentially paid readonly request from an empty temporary directory, limited to 60 seconds, and writes no run record. Esc cancels it and model listing in the terminal window; RPC dialogs cannot cancel them.
- `/external config text` prints effective configuration, sources, and the settings path in any mode.
- Instruction editing supports an external editor (`$VISUAL`/`$EDITOR`) and keeps the draft if it fails. The window returns to the recovery screen if settings become invalid while it is open.
- CLI harness-wide model/effort defaults, sparse role-on-harness exceptions, role-wide enablement, deterministic create/edit/set/reset/delete operations, impact previews and effective configuration origins.
- Named Pi model/effort exceptions use the same inheritance rules as CLI settings. JSON owns scalars; Markdown owns authored instructions. Fresh CLI defaults are native; converted installations preserve explicit parent effort policy.

### Fixed
- Keep exact-selector exclusions independent from structured binding gates, and fail closed on symlinked configuration/instruction roots.
- Prevent settings-editor version changes from bypassing explicit conversion or downgrade safeguards.
- Preserve enforceable Pi tools during migration, disclose omitted unenforced CLI tools and frozen exact Pi pins, and report unsupported legacy effort with source-specific repair guidance. Include retained-exclusion warnings in conversion previews.
- Preserve scalar settings when role-reset instruction removal fails; report partial file removal if a later settings write fails. Show Pi parent effort policies accurately in text inspection.
- Restrict harness smoke tests explicitly to readonly curated tools; no implicit danger fallback.
- Fingerprint effective inherited effort/budget, conservatively reject replay of unresolved native defaults, and record OpenCode's actual variant/default rather than ignored parent effort.
- Reject malformed settings and unsupported effort instead of silently dropping them; align blocked discovery with selection and validate destructive preview ownership before applying.

## [2.10.0-external.0] - 2026-09-25

### Added
- Add paged Launch inspection through `external_runs` and `/external runs` for queued, active, and historical assignments, including recorded prompts, context, and execution configuration.
- Record requested settings and applied Pi SDK tools/thinking/context, and preserve workflow source and arguments in redacted launch evidence.
- Document the delegation experience north star and visual guidelines.

### Changed
- Make background Agent and workflow cards explicit launch receipts, with inspection routes and clearer workflow purpose, workspace, and access disclosure.
- Improve card legibility with consistent label/value contrast, bounded source paths and run references, and expanded-only usage accounting.
- Add run-detail refresh and recover from stale inspection pages without closing navigation.

## [2.9.0-external.0] - 2026-09-25

### Added

- OpenCode (`opencode`) as a sixth CLI backend, with JSONL progress, verified-final-step completion, session resume, native root-step usage, cancellation, and durable receipts. Targets OpenCode 2 only (verified against `@opencode/cli` 2.0.16); OpenCode 1.x is not supported. Every run uses `--standalone`, a private server the run owns, and never touches the shared background service. Success is verified from the persisted session export: a new user turn for this prompt, a `succeeded` idle outcome, and a clean final assistant message whose text is the result. It never relies on the zero exit code or streamed narration alone. Restricted tiers use native deny-by-default tool rules, not an OS sandbox, and select their agent with `--agent` on every run, including resumes. Unsafe resumes (a restricted resume of a session with its own permission rules, or a danger resume of a restricted session) are refused. A pinned thinking level is passed as the pinned model's `#variant`, which OpenCode validates. Structured schemas are rejected. Nested-subagent total cost is unknown, and budgets are unenforceable.
- Whole-harness toggles through `/external config enable|disable <harness>` and settings v4 `disabledHarnesses`. Disabling preserves definitions, hides executable availability, and rejects direct/exact/resumed selections and new workflow replay without fallback. Active work retains its snapshot. `/external config default <harness>` selects an enabled global default; doctor skips disabled readiness checks.

### Changed — command migration

- Harness-centric configuration is consolidated under `/external config`. Replace `/external settings`, `settings edit`, and `settings convert` with `/external config`, `config edit`, and `config convert`; replace `/external harnesses` and `/external harness create` with `/external config harnesses` and `/external config harness create`. Old routes are removed, not aliases. `/external role …`, runs, workflows, and optional purge remain separate.
- Existing v4 installations need no new storage conversion. Pre-v4 conversion is still explicit, keeps originals, and is available through `/external config convert`. Documentation, command help, tool descriptions, and coordinator guidance use the new surface.

## [2.8.0-external.0] - 2026-09-24

### Added
- Expand `/external doctor` with CLI readiness, supported login-status checks, and secret-safe inherited authentication-setting warnings.
- Report project-scoped historical usage-limit evidence from retained summaries, including reset times and later successful runs. Capture new Claude structured rejections and Antigravity terminal quota errors without live quota probes.

## [2.7.0-external.0] - 2026-09-24

### Added

- `external_help` topic `usage`: a worked delegation playbook for one `Agent` call, an independent review, background supervision through `external_runs`, a parallel workflow that catches a child error, and `resume` where the harness stored a session. Ordinary examples omit `permission` and keep no-edit intent in the prompt; one example confines a tier the harness can enforce. Prefer the configured default harness unless the user or a capability needs another. The always-on coordinator prompt stays a short operating guide and points there.

### Changed

- Active guidance selects a registered `pi-*` harness through `Agent` or `workflow`, the same way as the CLI harnesses. It no longer tells the parent to route Pi-backed work to Pi's native subagent tool.
- Coordinator guidance states that Antigravity rejects `readonly` and `edit`. Release notes record the product owner's choice to ship the settings v4 break as `2.6.0-external.0` with `release:minor`, with the breaking-upgrade notice still required.

### Fixed

- Workflow help supervision uses `runIds` for inspect, wait, and cancel. One id reads any inspect view, including `final`; several ids batch summary only.

## [2.6.0-external.0] - 2026-09-23

### Fixed

- Antigravity's unsupported-tier error tells the caller to pass `permission: "danger"` or change `defaultPermission`. Omitting the call tier keeps the global default.
- Unsupported-permission and resume failures keep resolved permission, parent context, and budget on the run receipt. The same fields are written on a launched finish.
- Conversion reports a malformed short `pi-<role>.md` wildcard template and leaves it in place. Parsed native profiles stay excluded.
- An unresolved delegation intent shows the tier as unresolved instead of borrowing another harness's enforcement label.

### Breaking upgrade

- Removed `/external profiles`, `/external profile create`, and `/pi-flow-profile create` without aliases. Use `/external roles`, `/external role create`, or `/external harness create` instead. Agent/workflow `role`, `harness`, and exact `subagent_type` APIs remain supported.
- Roles describe intent. They no longer declare or enforce a permission floor, and role names no longer raise `edit` to `danger`. The effective tier is the call's `permission`, otherwise settings `defaultPermission` (`danger` unless changed). `permission` and `capabilitySet` in role or override frontmatter are obsolete and rejected. Conversion strips them from copied overrides.
- Antigravity accepts only autonomous `danger`. `readonly` and `edit` are rejected instead of being run unsandboxed. Claude, Codex, Grok, Muse, and named Pi harnesses map a requested tier onto the mode they actually support.
- Named Pi harness registrations select a resource preset, `minimal` or `skills`. `minimal` is the default, including a legacy entry that omits the field, and leaves skills unloaded. `skills` loads installed skills; project skills load only when the project is trusted. Extensions, prompt templates, and themes stay unloaded. The catalog, frozen workflow descriptor, replay fingerprint, and spawn use the registration value. Curated tool lists are not an OS sandbox.
- The 2.5.0 `pi-*` shared-role templates and `piCapabilitySets` / project capability overlays are not a second runtime. Conversion turns `subagents/pi-<role>.md` with `harness: "pi-*"` into an ordinary cross-harness role and does not copy `piCapabilitySets`. Trust threading for project resources and pre-spawn failure evidence remain.
- Execution configuration now has one authoritative file: `pi-flow-external/settings.json` version 4, including named Pi harness model/thinking registrations. Run `/external settings convert` once for an older installation; invalid or conflicting inputs block conversion rather than being discarded.
- The six built-in roles are synthesized for agy, Claude, Codex, Grok, Muse, and registered Pi harnesses. No default profile files or seed markers are written. Shared authored roles live in `pi-flow-external/roles/`; exact overrides live in `pi-flow-external/overrides/`.
- Conversion copies custom external profiles and preserves deleted-default intent, leaving original files in place. Once v4 is active, legacy `subagents/` profiles and `harnesses.json` are ignored, not fallback configuration.
- Optional `/external [danger]purge-old-files` explicitly deletes the listed legacy profiles (including customized copies), seed markers, and old harness registry. Nonstandard names require individual selection. Native/unrelated files and current configuration/evidence are excluded. Downgrading after purge requires your own backup; simultaneous old/new-version configuration is unsupported.

### Added

- Unified role discovery, inspection, offline shared-role authoring, exact override creation, harness registration, and validated settings editing. All execution/discovery consumers use the same effective catalog.
- Frozen workflow catalog/model snapshots and explicit invalid/disabled selection errors prevent hidden fallback to a built-in role or another harness.
- Isolated v4 E2E fixtures and explicit permission selection, including Grok `danger` checks without sandbox workarounds.

## [2.5.0-external.0] - 2026-09-22

Shipped on main as 2.5.0-external.0 (shared Pi role templates and capability sets). 2.6.0-external.0 above replaces that runtime. This entry stays as the record of what 2.5.0 shipped.

### Added

- Shared custom Pi roles as `subagents/pi-<role>.md` with `harness: "pi-*"`, materialized onto registered Pi harnesses only.
- Named `piCapabilitySets` in global settings and trusted project settings, selected by profile `capabilitySet`.
- Pre-spawn workflow failures finish the queued run record instead of leaving it incomplete.

## [2.4.2-external.0] - 2026-09-23

### Fixed

- Simplified model-facing run supervision to one `runIds` selector, including singleton output/final inspection and cancellation. Legacy `runId` callers remain supported; conflicting cancellation selectors fail explicitly.
- Workflow help accepts a supplied harness without blocking, explains its cross-harness scope, and accepts blank filters at the SDK schema boundary.
- Blank Agent resume arguments no longer conflict with context sharing or trigger resume lookup. Real resume/context conflicts remain errors.
- Added SDK argument-validation coverage alongside provider-payload tests. Audited workflow source selection: blank sources already normalize away; multiple real sources still fail. Downstream required-field promotion remains unverified, so #62 stays open.

## [2.4.1-external.0] - 2026-09-23

### Fixed

- Muse rejects effective `thinking: off` before process launch because its `meta` provider does not support `--reasoning-effort none`. The error explains supported profile/parent levels without silently changing reasoning (#60).
- Grok runtime-socket symlink sandbox failures include actionable guidance while retaining the original error, requested permissions, and fail-closed behavior. No socket changes, retries, or sandbox downgrade (#61).
- Added an offline test of the actual Pi `openai-completions` provider payload for optional tool selectors. Client optionality is preserved; the downstream model-facing conversion remains unresolved and tracked in #62. See `docs/tool-schema-compatibility.md`.

## [2.4.0-external.0] - 2026-09-21

Adds `muse` as a fifth external CLI backend, delegating to Muse Code alongside Claude Code, Codex CLI, Antigravity, and Grok Build CLI. Investigation notes: `docs/plans/muse-backend-prep.md`; ex-ante design issue: none filed — additive backend addition following the same shape as the Grok backend.

### Added

- `muse` backend (`src/core/muse.ts`), verified against Muse Code `1.3.0` running its `meta` provider, installed and authenticated independently of Pi. Runs `exec --json`, parsing schema-versioned MSP JSONL envelopes (`payload_type`/`payload`) — a different event shape from claude/codex/grok's flat events. Root-run ownership is established once from the process's own `runtime.command.accepted`/`session.run.linked` bootstrap pair (`command_id` tied to `run_stream.id`) and checked explicitly on every subsequent envelope: only a `run.terminal.completed`/`run.terminal.failed`/`run.output.delta` whose own `payload.run_stream.id` matches can finalize, fail, or contribute partial output to the result, so a nested or foreign-run envelope with an identical shape can never masquerade as the root's own answer, and `sessionId` is captured once from that bootstrap rather than from every envelope. Structured output uses `--output-schema <FILE>` (a temp file path, unlike Grok's inline `--json-schema`); the terminal event's `text` is already the pre-serialized JSON document. Muse has no native system-prompt flag, so a profile's `systemPrompt` is folded into the prompt file content, the same pattern Antigravity uses.
- Native approval/sandbox permission tiers: `readonly` (`--disable-approval --disable-write --disable-shell`), `edit` (`--disable-approval` only, sandbox left enabled), and `danger` (`--yolo`, which disables approval and the sandbox and additionally trusts the workspace for this run — a broader grant than an unsandboxed run alone, disclosed in full permission-help text). Approval and sandbox are ON by default, so every tier bypasses approval to avoid hanging headlessly. `edit` already permits shell execution within the sandbox, so Muse execution-lane roles need no `edit`→`danger` floor.
- `resume` support via Muse's own `exec --session-id <uuid>` flag, verified against the real CLI: two independent `muse exec` processes sharing the same session id shared context, confirmed by the second recalling a fact only told to the first (distinct from the separate, interactive-only `muse resume` command, which is not used here). Muse has never been observed to report token usage or cost on any run, so usage is reported as unknown (`costKnown: false`) rather than a fabricated zero or a locally estimated cost, and — like codex and grok — failed or aborted runs are never automatically retried by this extension; Muse's own `meta` provider integration performs its own internal retries (observed up to 10 attempts with growing backoff on transient errors) entirely inside the `muse` process, surfaced only as activity narration.
- Default roster migration: a pre-existing installation gains only the six new `muse-*` profiles on its next seed pass (30 default profiles total across five backends), without resurrecting any profile the user previously deleted or customized; a fresh installation seeds all 30 directly.
- Offline coverage in `test/muse-backend.test.ts` (including authoritative negative tests for a nested run's own terminal.completed/terminal.failed being ignored, and a terminal event whose run_stream never matches the established root failing closed) plus extended permission/defaults/profiles/resume/spawn-observation/run-inspection regression tests; opt-in real-provider coverage via `npm run e2e -- --backend muse` and `--backend muse --workflow`/`--interrupt`.

### Known limitation

- Nested-agent (sub-delegation) detection for Muse always reports false and never grants the one-time nested-timeout extension: every real probe run observed only internal `reminder.agent.*` skill-reminder tasks, never a genuine agent delegation (the CLI reported "Agent delegation: auto unavailable: workspace is untrusted" in every probe), so there is no confirmed real event shape to key off — a speculative `task_kind` match was deliberately rejected as unsafe (it would let ordinary internal task activity spuriously extend the deadline) and removed after review.

## [2.3.1-external.0] - 2026-09-21

### Fixed
- Resolve permission requests against the profile's minimum authority (`readonly < edit < danger`) across all harnesses. Parent requests can increase permissions but cannot reduce a worker's calibrated permission floor. Agent, workflow, and disclosures share the same resolver; backend-specific floors remain in effect.

## [2.3.0-external.0] - 2026-09-21

Unifies the run experience across direct `Agent`, `workflow`, and `external_runs` per issue #52: a shared projection, shared rendering, and a corrected model/human contract, rather than isolated renderer patches.

### Added

- `Agent`, `workflow`, and `external_runs` now share one normalized run projection (`src/core/run-projection.ts`) for identity/state/timing/output, covering both agents (`projectLiveAgent`/`projectDurableAgent`) and workflows (`projectWorkflowRun`). Every `external_runs` surface — `list`, single `inspect`, batch `inspect`, and `wait` — routes through it instead of independently hand-rolling its own shape; a durable `list`/`inspect` row now also carries the same nested `task`/`state`/`output` shape a live one already had, alongside its existing flat fields for compatibility.
- Run identity now includes the resolved profile and harness end-to-end: `Agent`, workflow children, and every backend (`claude`/`codex`/`agy`/pi) persist an explicit `harness` (registered pi-* config, or equal to backend for external CLIs) on `SubagentProgressNode`/`SubagentToolDetails`/`WorkflowAgentSnapshot` and in run-record metadata — never reparsed or guessed from a profile/subagentType name. `RunTaskProjection.profile`/`.harness` are populated from this real persisted data (`src/profiles.ts`'s `selectorHarness` is the one shared resolution).
- `external_runs` registers its own `renderCall`/`renderResult` for the first time, covering `list`, single/batch `inspect`, `wait`, and `cancel` with the same reusable header/row presentation `Agent`/`workflow` already use (`src/core/run-render.ts`, shared with `/external runs`' own text formatting).
- `external_runs wait` reports bounded live progress through its update channel while waiting — watched targets, completed/pending counts, and recent activity — on a fixed heartbeat independent of any single target settling; it stops on settlement, error, or interruption without ever cancelling watched work.
- Text answers now render as Markdown where a host theme is available (`renderOutputText` in `src/core/subagent-render.ts`, shared by `Agent`'s expanded output, `workflow`'s final text-answer output, and `external_runs`'s `output`/`final` views), falling back to plain text — never throwing — when no theme has been initialized (headless/RPC callers, tests). A workflow's structured (non-string) result stays formatted data, never Markdown-interpreted, per this issue's "no invented prose answer" contract.
- Workflow `agent()` accepts `description` as a compatible alias for `label`, matching direct `Agent`'s common task-name option; setting both to different values is rejected.
- `WorkflowToolDetails` gained an additive `lifecycleStatus` field normalizing the legacy internal `"completed"` state word to the same vocabulary `Agent`'s `details.status` already uses (`"done"`), for a coordinating model reading either tool's details. The internal `status` field and its literal `"completed"` value are unchanged for existing readers (journal replay, rendering internals).
- Documented ccstyle (`pi-cc-extensions`) host-renderer integration: the `excludeRenderers` setting is the supported way to preserve `Agent`/`workflow`/`external_runs`'s own rendering under that host (README "Host renderer integration").
- Added an authoritative cross-surface contract test (`test/run-contract.test.ts`) asserting the same run reports the same identity/status/output facts across `list`, single `inspect`, batch `inspect`, and `wait`, and that a workflow child's identity matches what `external_runs` independently reports for that same child runId.

### Changed

- `external_runs wait` no longer clips every settled outcome to a fixed 512-character `preview`. Each response now spends one shared byte budget (`limitBytes`, default 32768) across all settled outcomes in the caller's REQUESTED order (never settlement race order — two calls with the same targets and final states now spend the budget identically regardless of which target happened to settle first): a result that fits is returned complete under the new `result` field; one that does not is truncated to what remains with `resultTruncated: true`, alongside the existing `outputRef`/`diagnosticsRef` to read the rest. A disk read of a target's evidence is now skipped entirely once the shared budget is already exhausted, rather than reading and then discarding it. The old `preview` field is removed.
- `liveSummary`/`journalSummary`/batch `resolveRunSummaryEntry`'s workflow branch now build their `task`/`state`/`output` through the single shared `projectWorkflowRun`, fixing a real drift: batch inspect previously omitted `output.status` entirely (present on the other two), and `liveSummary` never stated a top-level `live` flag.
- `WorkflowAgentSnapshot` field copying (`workflow/tool.ts`) now goes through shared helpers (`src/core/agent-snapshot.ts`) instead of an inline per-field copy. Fixes a real disclosure/evidence gap: a workflow child's `retries`, `retryOf`, and `permissionRequested` were never copied onto its snapshot at all (silently dropped the moment a retried/elevated child ran inside a workflow instead of as a direct `Agent` call), and `thinkingClamped` was dropped on the running-progress copy.
- Corrected the workflow help's background example: `background` is a `workflow` tool call parameter, never a `meta` field. The previous example's `meta.background: true` was silently ignored and did not run the workflow in the background.

### Fixed

- `preview`'s hidden double-truncation: a full in-memory `outcome.result` under 512 characters was fine, but the exact bug reported in issue #52 (`external_runs wait` returning `kind: "agent"` with a clipped result) is now gone for any result that fits the shared budget.
Adds `grok` as a fourth external CLI backend, delegating to the official Grok Build CLI alongside Claude Code, Codex CLI, and Antigravity. Investigation notes: `docs/plans/grok-backend-prep.md`; implementation plan: `docs/plans/2026-05-21-grok-cli-implementation.md`; ex-ante design issue: [#51](https://github.com/tranhoangnguyen03/pi-flow-external/issues/51).

### Added

- `grok` backend (`src/core/grok.ts`), verified against Grok Build CLI `1.0.40`, installed and authenticated independently of Pi. Normal runs use `--output-format streaming-messages-json` (a Claude-compatible `assistant`/`result` event envelope); structured output uses `--json-schema` and parses the single terminal document's `structuredOutput` field. Prompts are passed through a temporary `--prompt-file` since Grok does not read stdin. Terminal success requires an observed `result` event affirming `subtype: "success"`, `is_error: false`, and `stop_reason: "end_turn"` — never inferred from exit code or accumulated text alone.
- Native kernel-sandbox permission tiers: `readonly` (`--sandbox read-only`), `edit` (`--sandbox workspace`), and `danger` (`--sandbox off`), always paired with `--permission-mode bypassPermissions` — bypass only skips the interactive approval prompt; the sandbox remains the real enforced boundary at every tier. `edit` already permits shell execution, so Grok execution-lane roles need no `edit`→`danger` floor. `readonly`'s network-blocking guarantee is Linux-only, and sandbox startup can fail closed on macOS hosts (for example, a symlinked `/var/run/docker.sock`) rather than silently running unsandboxed.
- `resume` support via Grok's own `--resume <sessionId>` and native cost reporting (`total_cost_usd`); Grok has no budget-enforcement mechanism, so `max_budget_usd` is recorded but unenforceable, and — like codex — failed or aborted runs are never automatically retried (agy's one infra-failure retry exception does not apply to Grok).
- Default roster migration: a pre-existing installation gains only the six new `grok-*` profiles on its next seed pass (24 default profiles total across four backends), without resurrecting any profile the user previously deleted or customized; a fresh installation seeds all 24 directly.
- Offline coverage in `test/grok-backend.test.ts` plus extended permission/defaults/spawn/profile/run-inspection regression tests; opt-in real-provider coverage via `npm run e2e -- --backend grok` and `--backend grok --workflow`.

### Fixed

- Overhauled `scripts/e2e/external.mjs`: the default `npm run e2e -- --backend <...> [--workflow|--interrupt]` lane no longer routes tool selection through a real, paid, nondeterministic root Pi LLM. It now builds an in-process Pi SDK session with a faux, never-prompted root model (via the same public SDK/faux-provider patterns `test/helpers/pi-subagent-harness.ts` already uses) and calls the `Agent`/`workflow`/`external_runs` tool executors directly — only the selected external backend's own child (a real spawned CLI process, or, for `--backend pi`, a real in-process nested Pi child) is real. This also fixes two related failures the old design could hit: concurrent direct/workflow runs colliding on a `Date.now()`-only temporary role name (now `randomUUID()`), and an isolated agent directory hiding a real custom root model/auth and surfacing as an unrelated coordinator startup failure (the new default lane never needs a real root model at all). The prior natural-language, real-root-LLM routing check survives unchanged as an explicit, opt-in `--routing-smoke` flag for when role discovery, tool descriptions, or coordinator guidance changes.

## [2.2.0-external.0] - 2026-09-20

### Added

- `external_runs` `inspect` now accepts a bounded `runIds` batch (up to 20, deduplicated, order preserved) returning one consistent normalized summary entry per target — live, durable, agent, or workflow — without waiting for completion.
- Added a verified `view: "final"` projection that returns only a backend's own canonical terminal answer, separate from combined narration/output; unavailable is a bounded, narration-free empty page (`finalAvailable: false`), never a synthesized sentence.
- Derived explicit queue/elapsed/activity timing (`queueDelayMs`, `elapsedMs`, `activityAgeMs`, `processDurationMs`) from existing evidence, computed only where the underlying timestamps genuinely exist; a registry-confirmed-live run is required before now-relative durations are computed, so an orphaned/crashed durable record is never misreported as actively running.
- `/external runs` list rows now show status, queue/elapsed duration, live activity age, and output/final availability, plus a manual `Refresh` choice that re-reads the current page and resets stale cursors.

### Fixed

- Recorded an explicit `execution_started` evidence boundary (direct `Agent` calls and workflow `agent()` calls) so durable status classification and timing no longer depend solely on `processStartedAt`, which never exists for in-process Pi children.
- A workflow child's own registry entry now transitions `queued` → `running` explicitly at limiter-acquisition time, instead of only incidentally once its backend's first progress event fires.
- Settled `outcome.status` now wins over a possibly-stale ambient `observation.status` once a run has terminated.
- An unresolvable `wf_...` ID now rejects consistently as unknown/unavailable across `inspect`, `cancel`, `wait`, and batch `inspect`, instead of falling through to the agent-only durable reader.

## [2.1.0-external.3] - 2026-09-18

### Fixed

- Prevented Claude `is_error: true` result diagnostic from being mislabeled as assistant output on terminal error.
- Supported Pi `responseId` in `inspectRun` event-stream projection and added regression coverage for live Pi event inspection.
- Handled surrogate-pair boundaries when slicing the interrupted output tail and shared the `OUTPUT_PREVIEW_CHARS` constant across spawn and workflow receipts.
- Pinned spawn-level timeout rewrite behavior and workflow script `assistantOutput` error propagation in automated tests.

## [2.1.0-external.2] - 2026-09-18

### Fixed

- Preserved and exposed available partial assistant output on failure, cancellation, and timeout across all backend adapters (`codex`, `claude`, `agy`, and in-process `pi`). Unsuccessful terminal receipts retain the failure status and error diagnostic while appending a bounded `Interrupted output:` preview.
- Recovered interrupted assistant output in run evidence inspection (`external_runs(action: "inspect", view: "output")`) from completed non-done summary documents, including Pi SDK child runs.
- `ChildRunError` preserves `partialOutput` and `assistantOutput` for workflow scripts to inspect, and uncaught child errors surface the interrupted output preview in workflow failure receipts.
- Hardened CI release workflow polling loop against npm registry replication latency (increased timeout to 150s).

## [2.1.0-external.1] - 2026-09-16

### Fixed

- Coordinator guidance now names all four harnesses (`Agent` description, `buildCoordinatorPrompt` body): registered Pi harnesses are first-class alongside Claude Code/Codex CLI/Antigravity, not "external CLIs only" leftovers of the pre-2.1.0 copy. `test/agent-contract`/`agent-rendering` pin the copy.
- Parent guidance states the blocking default explicitly (`background:true` is opt-in, use `external_runs` on the returned handle) and how same-harness parallel work actually shares the one `maxConcurrentSubagents` limiter: workflow `parallel([() => agent(...), ...])` or separate background `Agent` calls in one turn; sequential awaits stay serial. Includes a three-`agy` workflow example plus fore/background meta examples in `external_help`. Pinned by a new `test/external-help` regression.

## [2.1.0-external.0] - 2026-09-15

Named Pi harness configurations (`pi-*`): a fourth delegation surface running in-process through Pi's own SDK, selectable exactly like `agy`/`claude`/`codex`. Design: `docs/plans/pi-named-configurations-design.md`; plan: `docs/plans/pi-named-configurations-implementation-plan.md`.

### Added

- Named `pi-*` harness configurations: arbitrary labels pinning any `provider/model` resolvable through Pi's model registry (built-in, self-hosted, or OpenAI-compatible) plus an explicit thinking level, registered in `~/.pi/agent/pi-flow-external/harnesses.json`.
- `Agent({ role, harness: "pi-<label>" })` and workflow `agent()` treat `pi-*` names as first-class harnesses; the six canonical roles (`explorer`/`planner`/`implementer`/`reviewer`/`qa`/`worker`) are synthesized automatically for every registered pi harness with no per-harness files.
- A `backend: pi` profile is delegation-eligible only when it declares a registered `harness`; the registry stays authoritative for model/thinking (conflicting on-disk overrides fail rather than silently win).
- Profile creator gains a harness-declaration branch (`pi_flow_harness_create`) and role profiles targeting an existing pi harness, both smoke-tested through the real runtime with atomic staged writes.
- Pi runtime contract: curated built-in-only child tools (no extensions/skills/themes), synchronous model/auth/thinking preflights, tier→tool allow-lists, execution-role `edit`→`danger` floor, per-child in-memory retry disable (never touching user settings), observed non-retrying terminal-event + non-whitespace completion, thinking-clamp disclosure, and backend-aware permission labels that never call an in-process child an "external CLI".
- `/external settings`, `/external doctor`, and `external_help` disclose pi harnesses and their model/thinking; stale or deleted `defaultHarness` fails the delegation explicitly rather than silently rerouting to `agy`.
- Workflow replay fingerprints include the resolved backend/harness/model/thinking/profile body/tools/effective permission plus an SDK-version policy tag; each workflow freezes one complete profile snapshot (synthesized profiles included) for its run.

### Limitations (v1)

- Pi children are built-in tools only; they do not load project/user extensions, skills, prompt templates, themes, or MCP tools. Expansion tracked in issue #43.
- Custom (non-canonical) pi roles are authored per harness in v1.
- Pi children cannot be resumed and enforce no hard budget cap; both are disclosed, not approximated.

## [2.0.0-external.0] - 2026-09-14

Child observation and workflow-aware supervision. Full design: `docs/plans/2026-09-14-child-observation-and-supervision-design.md`.

### Breaking

- Workflows must declare `meta.apiVersion: 1`. Unversioned or unsupported scripts are rejected before any child launches, with recomposition guidance; one current contract, no legacy failure mode.
- `agent()` throws a structured, catchable `ChildRunError` (outcome, run ID, reason, output/diagnostic references) for failed, cancelled, or timed-out children instead of returning `null`. Composition helpers no longer swallow child failures; unhandled errors terminate the workflow and cancel remaining children. Errors escaping user `catch` blocks propagate.
- Replay is a new explicit attempt with longest unchanged successful-prefix reuse; historical cancellations do not carry forward, and replay evidence from another project or an incompatible API contract is rejected.

### Added

- Background (session-owned) `Agent` and `workflow` execution: runs survive tool-call returns and parent turns; interrupting a wait stops waiting only; closing the session cancels its work. Blocking calls keep interruption-cancels semantics.
- `external_runs` tool: `list` (session/project scoped), `inspect` (summary/output/diagnostics with bounded pages and opaque cursors), `wait` (one/any/all selected runs; outcome-only, no routine wake-ups; `all` escalates on unhandled workflow failure), `cancel` (scoped child/workflow, requested vs confirmed distinguished).
- Stable run IDs from queueing through evidence retrieval, including cancelled-while-queued runs.
- Readable partial and final child output recovered from run evidence across failure, cancellation, and timeout for all three backends, with preliminary/final/interrupted labels.
- Interactive `/external runs` navigation: run list, every workflow child, paged output/diagnostics, and selected-run cancellation; expanded receipts show bounded canonical output and freshness.
- Run listings show process-started vs first-activity, activity freshness, and interrupted/uncertain state for crashed or restarted sessions — never falsely `running`.
- POSIX process-tree termination on cancellation (group SIGTERM→SIGKILL regardless of leader exit) and bounded shutdown draining with honest uncertainty reporting.

### Fixed

- Failed executable launches no longer recorded as `process started`; preallocated run records settle on resume-validation failure; discarded workflow chain rejections (including `undefined`) cannot yield successful completion; agy streamed deltas no longer duplicate the canonical result; live vs durable evidence states are reconciled for inspection; cancelled cleanup siblings remain discoverable in workflow journals.

### Notes

- Windows process-tree termination is covered by mocked `taskkill` tests only. Real-provider field checks are opt-in per `docs/field-testing.md`.

## [1.10.0-external.1] - 2026-09-12

Automated releases, adapted from [pi-bro](https://github.com/tranhoangnguyen03/pi-bro)'s pipeline.

### Added

- Automated releases: PR CI validates release metadata (version bump, matching `release:` label, lockfile, CHANGELOG section), and merging a bump PR tags the commit, publishes to npm via OIDC trusted publishing, and creates the GitHub release. `release:none` skips. A daily sync-check watches for npm/GitHub drift.

## [1.10.0-external.0] - 2026-09-12

Lets a trusted project pin its own default external harness, closing [#26](https://github.com/tranhoangnguyen03/pi-flow-external/issues/26).

### Added

- Project default-harness override: `<project>/.pi/pi-flow-external/settings.json` with `defaultHarness` sets the default external harness for trusted projects only. Precedence is unchanged elsewhere: an explicit call `harness` wins, then the trusted project default, then the global setting. The file is read-only to the extension, accepts `defaultHarness` only, and invalid or untrusted overrides are ignored with disclosed warnings — a role without a profile on the effective harness still fails with an actionable error instead of silently switching harnesses.
- `/external settings` reports the effective `defaultHarness` and its source (`(project: <path>)` or `(global)`), plus the project-override location and any project-file warnings.

### Fixed

- Delegating to agy on an older Antigravity CLI now fails with an actionable hint instead of Go's raw `flag provided but not defined: -input-format` usage dump: the error names the unsupported flag, the agy 1.1.15+ requirement for `--input-format stream-json`, and the `agy update` remedy, closing [#36](https://github.com/tranhoangnguyen03/pi-flow-external/issues/36).

## [1.9.0-external.0] - 2026-09-08

Lets the parent decide how much of its own conversation an external child starts with, closing [#30](https://github.com/tranhoangnguyen03/pi-flow-external/issues/30).

### Added

- Opt-in parent-context sharing for `Agent` and workflow `agent()`: `context: { mode: "recent", turns: N }` shares the last N available user turns (including the current one), `{ mode: "full" }` shares available current-branch conversation after compaction, and the default remains no shared history. A user turn starts at a user message and carries its assistant messages and tool exchanges; a linked tool call is retained when its result crosses the selected boundary.
- Context receipts on every surface: the delegation card names the requested mode before launch, compact and expanded rows report mode plus shared/requested turns, messages, bytes, and compaction state, and `summary.json` plus the workflow journal record the same block.
- `docs/field-testing.md` change-triggered context transfer check.

### Changed

- Coordinator guidance and `external_help` workflow help document the context modes, exclusions, and the `resume` exclusion.

### Notes

- Snapshots are frozen before queueing, exclude parent system instructions, thinking blocks, tool-result metadata, and pending tool calls, and fail explicitly on images/unsupported content or snapshots over 1 MiB instead of truncating. Sharing cannot be combined with `resume`. Workflow children select from one snapshot frozen at invocation, and replay fingerprints include the transferred context.
- This is text transfer into a new external conversation, not a native session clone, system-prompt inheritance, or guaranteed prompt-cache reuse.

## [1.8.0-external.1] - 2026-09-08

### Fixed

- agy `--print-timeout` is now derived from the configured `subagentTimeoutMs` instead of a hardcoded 15-minute ceiling that let agy's internal wait timeout preempt the extension's outer subagent deadline. A disabled deadline (`0`) maps to a ~1-year ceiling because agy has no no-timeout flag, and `timeout waiting for response` is pinned as non-retryable.

## [1.8.0-external.0] - 2026-09-08

### Added

- Role-first external delegation with optional harness overrides, a compact configured-role catalog, on-demand `external_help` for roles/permissions/workflows, and settings v3 with the global `defaultHarness` (initially `agy`). Legacy `subagent_type` remains available for exact-profile selection.

## [1.7.0-external.1] - 2026-09-07

### Fixed

- `/external profile clean-up` inverted ownership: it archived native Pi profiles (`backend: pi` or no backend), which belong to Pi's native subagent system, not this extension. It now archives only retired pi-flow default profiles (the former `debugger` role) after confirmation, and never lists or moves native Pi profiles.
- Profile ownership tag: profiles created through `/external profile create` are stamped `owner: user` in frontmatter, and clean-up refuses to archive any `owner: user` profile even when named directly (enforced at the archive mutation point). Hand-written profiles opt in with the same tag.

## [1.7.0-external.0] - 2026-09-07

### Added

- Shipped default profile roster: on first session start the extension seeds five code-oriented roles (explorer, planner, implementer, reviewer, qa) plus the generalist worker for each backend (18 profiles). Seeding is one-time (marker file), never overwrites existing profiles, and leaves `model`/`thinking` unpinned so defaults track the CLI's model and the current Pi thinking level. The `debugger` role is no longer shipped; create it with `/external profile create` if needed.
- `/external profile clean-up`: archives only profiles this extension itself shipped and later retired (currently the former `debugger` role) to `~/.pi/agent/subagents/archive/` after confirmation. Files are moved, never deleted; existing archive files are never overwritten. Native Pi profiles (`backend: pi` or no backend) and `owner: user` profiles are never touched. Non-interactive sessions get a read-only listing.
- Profile ownership tag: profiles created through `/external profile create` are stamped `owner: user` in frontmatter, and clean-up refuses to archive any `owner: user` profile even when named directly. Hand-written profiles can opt in with the same tag.

## [1.6.0-external.0] - 2026-09-07

### Changed

- Antigravity (`agy`) runs unsandboxed in every mode: its default headless sandbox (`proceed-in-sandbox`) hard-denies read-only tools like `read_url_content`, so `buildPermissionArgs` now always passes `--dangerously-skip-permissions` and `resolveEffectivePermissionTier` elevates every agy tier to `danger`. `readonly`/`edit` on agy are advisory profile-body instructions, not a harness boundary.
- Agent-facing surfaces stop promising a boundary agy cannot keep: the delegation roster and the `permission` parameter description now state the backend-honest rules, and the coordinator guidelines note that agy tiers are advisory only.

## [1.5.0-external.0] - 2026-09-06

Keeps Claude execution lanes from starting as guaranteed no-ops under an `edit` override, closing [#19](https://github.com/tranhoangnguyen03/pi-flow-external/issues/19).

### Added

- Claude execution profiles (`implementer`, `debugger`, `qa`, `worker`, or any profile declaring `permission: danger`) maintain a `danger` floor: an explicit `permission: "edit"` override is elevated to `danger` because headless Claude auto-denies all Bash commands at `acceptEdits`.
- Elevated runs are disclosed to the caller, not just the operator: the parent-facing result banner reads `[run run_xxx · permission elevated edit→danger]`, tool details and `summary.json` carry `permissionRequested`, and the pre-launch delegation line shows `(edit→danger floor)`.

### Changed

- Permission tiers now resolve once in the shared spawn primitive (`Agent` and `workflow` pass the requested tier plus the settings default), removing per-caller resolution drift.
- Agent guidelines and the `permission` parameter description now warn about the real remaining hazard: `edit` on non-execution Claude lanes still auto-denies shell commands headlessly.

## [1.4.0-external.0] - 2026-09-06

Routes the receipt's truth into the agent-facing surfaces a delegating parent actually reads, closing the disclosure gaps from [#16](https://github.com/tranhoangnguyen03/pi-flow-external/issues/16).

### Added

- Delegation and workflow rosters now show each profile's backend and default permission tier (e.g. `claude-implementer (claude · danger)`).
- Agent tool result text ends with the run id, plus the permission-denial count when any occurred (`[run run_xxx · N permission denials — commands may have been blocked]`), so a blocked lane is visible without parsing child prose or reading `summary.json`.

### Changed

- The `permission` parameter advice no longer steers callers toward `edit` for implementation tasks; it now states that omitting uses the profile's calibrated default (recommended) and that explicit tiers mean different things per backend (claude headless denies all shell at `edit`).

## [1.3.0-external.0] - 2026-09-06

Adds a bounded retry for the Antigravity backend and documents the standardized external profile role matrix.

### Added

- Single automatic retry for agy infrastructure failures (authentication, eligibility, network timeouts), disclosed in receipt details as `retries` and `retryOf`. Agent-level failures, aborts, and timeouts are never retried.

### Changed

- AGENTS.md records the agy retry exception to the no-auto-retry policy; CONTEXT.md documents the profile role-matrix design stance (guardrails define lanes, not methods) and the known one-file-per-backend format inelegance.

## [1.2.0-external.0] - 2026-08-29

Implements the orchestrator-decided tiers design ([#11](https://github.com/tranhoangnguyen03/pi-flow-external/issues/11)), live-verified against Claude Code 2.1.239, codex-cli 0.150.1, and agy 1.1.22.

### Added

- Orchestrator-decided permission tiers: `permission` (`readonly`/`edit`/`danger`, default `danger`) on `Agent` calls and workflow `agent()` children, enforced via native harness mechanisms (Claude permission modes, Codex single-axis `--sandbox`, agy bypass-flag omission). Unsupported tiers are labeled `advisory, not enforced` instead of blocking the launch; Claude permission denials are surfaced in receipts.
- Per-call and per-profile USD budgets (`max_budget_usd`, settings `defaultMaxBudgetUsd`): passed natively to Claude (`--max-budget-usd`) and recorded elsewhere with an honest `budget unenforceable` label when the backend reports no cost.
- Session resume: `resume` on `Agent`/`agent()` continues a prior run's backend conversation (Claude `--resume`, Codex `exec resume`, agy `--conversation`); session ids are recorded in `summary.json`. Claude sessions now persist in Claude Code's own local storage (live-verified: `--resume` fails after `--no-session-persistence`, so that flag is gone).
- Run-record retention: settings `maxRunRecords` (default 200, `0` keeps everything) prunes oldest completed records at session start and via `/external runs --prune`; incomplete or active records are never pruned.
- Settings v2 with migrate-on-read from v1 files.

### Changed

- Codex `danger` runs now use `--sandbox danger-full-access` (single axis) instead of `--dangerously-bypass-approvals-and-sandbox`, so sandbox and bypass flags can never combine.
- Run summaries replace the `permissionControl` prototype field with the resolved `permission` tier, enforcement flag, budget, session id, and resume provenance.

## [1.1.0-external.3] - 2026-08-28

### Fixed

- Claude runs that spawn background agents no longer fail when a later task-notification result follows the parent turn result; the latest result is used and process exit remains the stream boundary.
- Agy children now run with `--print-timeout 15m`, so Agy's own five-minute print-mode default can no longer end a run early. Runs longer than 15 minutes are cut by Agy itself; the extension timeout still governs below that.
- Agy failures now surface the backend's terminal error (for example "The stream was interrupted") instead of only `agy exited with code 1`.

## [1.1.0-external.2] - 2026-08-24

### Added

- Persistent direct-delegation cards showing the backend, selected profile, task, profile purpose, working directory, and unsandboxed execution boundary.
- Live external-host-access cues for direct agents and workflows.
- Expanded evidence receipts with local record paths and structured backend-event counts.
- Expanded workflow receipts with workflow evidence IDs and journal paths.

### Changed

- Completed external-run identifiers are labeled as `evidence` instead of `run`.
- Recording failures are labeled `evidence incomplete` independently of backend status.
- Backend labels use the recognizable product names Claude Code, Codex CLI, and Antigravity.
- Workflow progress retains explicit done, active, queued, and failed counts while access disclosure is shown once at the workflow level.

### Security

- The new access labels are disclosure only; this release does not add sandboxing or change external CLI permission modes.
- Read-only remains an instruction to an external agent, not an enforced permission boundary.
- Backend execution, timeout behavior, evidence formats, and automatic-retry policy are unchanged.
