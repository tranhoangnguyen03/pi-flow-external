# Documentation

Guides and references for `pi-flow-external`, ordered from first run to advanced orchestration and programmatic integration.

---

## 1. Start Here

| Document | Purpose |
| --- | --- |
| **[Quickstart & Overview](../README.md)** | Install, verify CLIs, pick defaults, and run your first delegation. |
| **[Harness Reference](harness-reference.md)** | Supported harnesses (`claude`, `codex`, `agy`, `pi-*`), permission enforcement, and session resume. |
| **[Configuration Reference](configuration-reference.md)** | Interactive `/external config` UI, settings v5 schema, sparse overrides, and full command reference. |

## 2. Everyday Use & Workflows

| Document | Purpose |
| --- | --- |
| **[Supervision & Runtime](supervision-and-runtime.md)** | Live progress cards, background runs, `external_runs`, and local receipt storage. |
| **[Workflows](workflows.md)** | `external_workflow` JavaScript API, `parallel()`, `ChildRunError`, phases, and replay cache. |
| **[Orchestration Playbook](orchestration-playbook.md)** | Choosing delegation patterns and using the bundled [pi-flow-orchestration skill](../skills/pi-flow-orchestration/SKILL.md) and [recipes](../skills/pi-flow-orchestration/recipes). |
| **[Troubleshooting](troubleshooting.md)** | Common errors, CLI auth checks, and `pi-cc-extensions` renderer compatibility. |

## 3. Programmatic & Codemode Integration

| Document | Purpose |
| --- | --- |
| **[Public Contract v1](public-contract.md)** | Normative tool envelopes (`{ ok, data, error }`), `external_help` contract/capability discovery, and context handoff for Pi codemode consumers. |

## 4. Upgrading & Migrations

| Document | Purpose |
| --- | --- |
| **[Changelog](../CHANGELOG.md)** | Release notes, retired backends (`grok`, `opencode`, `muse`), and the `0.7.0-external.0` version series reset. |
| **[Settings v4 → v5](migration-v4-to-v5.md)** | Converting v4 settings, pre-v4 upgrade path, backups, and command mappings. |
| **[`Agent` → `external_delegate`](migration-agent-to-external-delegate.md)** | Updating codemode calls, hooks, and renderer exclusions. |
| **[`workflow` → `external_workflow`](migration-workflow-to-external-workflow.md)** | Updating workflow callers, hooks, and renderer exclusions. |

---

## Maintainers & Archives *(Repository only — excluded from npm)*

- **[Maintainer Index](https://github.com/tranhoangnguyen03/pi-flow-external/blob/main/docs/maintainer/README.md)** — Architecture spec, contracts, field testing, release automation, and active RFCs.
- **[Historical Archive](https://github.com/tranhoangnguyen03/pi-flow-external/blob/main/docs/archive/README.md)** — Dated milestone plans and superseded design records.
