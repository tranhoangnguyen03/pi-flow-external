/**
 * Human-facing row/line and detail formatting shared between `/external runs`
 * and the `external_runs` tool's `renderCall`/`renderResult` cards — one
 * formatting source reused across both surfaces instead of two drifting
 * presentations. Machine contracts (`page.text`, `structuredContent`) stay raw.
 */

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return undefined;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

export function statusIcon(status: string): string {
  switch (status) {
    case "done":
    case "completed":
      return "✓";
    case "running":
      return "●";
    case "queued":
      return "◌";
    case "aborted":
    case "cancelled":
      return "⊘";
    case "interrupted_or_uncertain":
      return "⚠";
    case "error":
    case "failed":
    case "timed_out":
      return "✗";
    default:
      return "·";
  }
}

export function formatStatusLabel(status: string): string {
  if (status === "interrupted_or_uncertain") return "interrupted";
  if (status === "timed_out") return "timed out";
  return status;
}

/** ~s/m/h duration label for a millisecond value, or undefined when absent/invalid. Human-readable only — never a second timing source. */
export function formatDurationMs(value: unknown): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  if (value < 1_000) return `${Math.round(value)}ms`;
  const seconds = value / 1_000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = seconds / 60;
  if (minutes < 60) return `${minutes.toFixed(1)}m`;
  return `${(minutes / 60).toFixed(1)}h`;
}

function formatTimestamp(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value).toISOString();
  return undefined;
}

function formatShortTime(timestamp: unknown): string | undefined {
  const iso = formatTimestamp(timestamp);
  if (!iso) return undefined;
  const match = /T(\d{2}:\d{2}:\d{2})/.exec(iso);
  return match ? match[1] : iso;
}

function extractDescription(item: Record<string, unknown>): string | undefined {
  const task = object(item.task);
  return stringValue(item.description)
    ?? stringValue(task.description)
    ?? stringValue(task.name)
    ?? stringValue(item.name);
}

function extractHarness(item: Record<string, unknown>): string | undefined {
  const task = object(item.task);
  return stringValue(task.harness)
    ?? stringValue(item.harness)
    ?? stringValue(task.backend)
    ?? stringValue(item.backend);
}

function extractTimingParts(item: Record<string, unknown>, status: string): { primary?: string; activityAge?: string } {
  const state = object(item.state);
  const timing = object(item.timing ?? state.timing);
  // Compute live queue age only when the registry itself confirms the entry is still live.
  const queuedAtMs = typeof timing.queuedAt === "string" ? Date.parse(timing.queuedAt) : NaN;
  const queueAgeMs = item.live === true && status === "queued" && Number.isFinite(queuedAtMs)
    ? Math.max(0, Date.now() - queuedAtMs)
    : undefined;
  const primary = typeof timing.elapsedMs === "number"
    ? `elapsed ${formatDurationMs(timing.elapsedMs)}`
    : queueAgeMs !== undefined
      ? `queued ${formatDurationMs(queueAgeMs)}`
      : typeof timing.queueDelayMs === "number"
        ? `queued ${formatDurationMs(timing.queueDelayMs)}`
        : undefined;
  const activityAge = typeof timing.activityAgeMs === "number"
    ? `active ${formatDurationMs(timing.activityAgeMs)} ago`
    : undefined;
  return { primary, activityAge };
}

/** One list-row label: status marker and task description first, then harness, status, timing, availability, and run ID. */
export function formatRunRow(kind: "Run" | "Workflow", item: Record<string, unknown>): string {
  const state = object(item.state);
  const status = String(state.status ?? item.status ?? "unknown");
  const runId = String(item.runId);
  const description = extractDescription(item);
  const harness = kind === "Run" ? extractHarness(item) : undefined;
  const { primary: timingLabel, activityAge } = extractTimingParts(item, status);
  const output = object(item.output);
  const outputAvailable = item.outputAvailable === true || output.available === true;
  const finalAvailable = item.finalAvailable === true || output.finalAvailable === true;
  const outputLabel = finalAvailable ? "final ready" : outputAvailable ? "output available" : undefined;
  const icon = statusIcon(status);
  const headline = description
    ? `${icon} ${kind === "Workflow" ? `Workflow: ${description}` : description}`
    : `${icon} ${kind} ${runId}`;
  return [
    headline,
    harness,
    formatStatusLabel(status),
    timingLabel,
    activityAge,
    outputLabel,
    description ? runId : undefined,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
}

/** Two-line header for `/external runs` detail menu: readable title on line 1, status/timing/availability summary on line 2. */
export function formatRunMenuTitle(runId: string, summary: Record<string, unknown>): string {
  const kindLabel = summary.kind === "workflow" || runId.startsWith("wf_") ? "Workflow" : "Run";
  const state = object(summary.state);
  const status = String(state.status ?? summary.status ?? "unknown");
  const description = extractDescription(summary);
  const harness = kindLabel === "Run" ? extractHarness(summary) : undefined;
  const { primary: timingLabel, activityAge } = extractTimingParts(summary, status);
  const output = object(summary.output);
  const finalAvailable = output.finalAvailable === true || summary.finalAvailable === true;
  const outputAvailable = output.available === true || summary.outputAvailable === true;
  const outputLabel = finalAvailable ? "final ready" : outputAvailable ? "output available" : "no output yet";
  const heading = description ? `${kindLabel} · ${description}` : `${kindLabel} · ${runId}`;
  const subtitle = [
    `${statusIcon(status)} ${formatStatusLabel(status)}`,
    harness,
    timingLabel,
    activityAge,
    outputLabel,
    description ? runId : undefined,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
  return `${heading}\n${subtitle}`;
}

/** One workflow child menu entry with status icon, label, status, and run ID. */
export function formatChildChoice(child: Record<string, unknown>): string {
  const runId = String(child.runId);
  const label = stringValue(child.label);
  const status = stringValue(child.status);
  const prefix = status ? `${statusIcon(status)} ` : "";
  return [
    `${prefix}Child: ${label ?? runId}`,
    status ? formatStatusLabel(status) : undefined,
    label ? runId : undefined,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
}

function formatKeyValueBlock(value: unknown, indent = "  "): string[] {
  if (value === null || value === undefined) return [`${indent}none`];
  if (typeof value !== "object") return [`${indent}${String(value)}`];
  if (Array.isArray(value)) {
    if (!value.length) return [`${indent}(empty)`];
    return JSON.stringify(value, null, 2).split("\n").map((line) => `${indent}${line}`);
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined);
  if (!entries.length) return [`${indent}(empty)`];
  const lines: string[] = [];
  for (const [key, item] of entries) {
    if (item !== null && typeof item === "object") {
      const jsonLines = JSON.stringify(item, null, 2).split("\n");
      lines.push(`${indent}${key}: ${jsonLines[0]}`);
      for (const rest of jsonLines.slice(1)) lines.push(`${indent}${rest}`);
    } else {
      lines.push(`${indent}${key}: ${String(item)}`);
    }
  }
  return lines;
}

/** Clean labeled human summary of an agent or workflow run projection (never a minified JSON wall). */
export function formatRunSummary(summary: Record<string, unknown>, observedAt?: string): string {
  const task = object(summary.task);
  const state = object(summary.state);
  const timing = object(summary.timing ?? state.timing);
  const output = object(summary.output);
  const runId = stringValue(summary.runId);
  const status = String(state.status ?? summary.status ?? "unknown");
  const outcome = stringValue(state.outcome ?? summary.outcome);
  const description = extractDescription(summary);
  const harness = extractHarness(summary);
  const profile = stringValue(task.profile ?? summary.profile);
  const source = stringValue(task.source ?? summary.source);
  const workflowRunId = stringValue(task.workflowRunId ?? summary.workflowRunId);
  const project = stringValue(task.project ?? summary.project);
  const integrity = stringValue(state.integrity ?? summary.integrity);
  const error = stringValue(state.error ?? summary.error);
  const finalAvailable = output.finalAvailable === true || summary.finalAvailable === true;
  const outputAvailable = output.available === true || summary.outputAvailable === true;

  const lines: string[] = [];
  if (observedAt) lines.push(`Snapshot: ${observedAt} · Refresh for current state`);
  const statusText = `${statusIcon(status)} ${formatStatusLabel(status)}${outcome && outcome !== status ? ` (${outcome})` : ""}`;
  lines.push(`Status: ${statusText}`);
  if (description) lines.push(`Task: ${description}`);
  if (harness) lines.push(`Harness: ${profile && profile !== harness ? `${harness} (${profile})` : harness}`);
  else if (profile) lines.push(`Profile: ${profile}`);
  if (source) lines.push(`Source: ${source}`);
  if (runId) lines.push(`Run ID: ${runId}`);
  if (workflowRunId && workflowRunId !== runId) lines.push(`Workflow: ${workflowRunId}`);

  const timingParts = [
    typeof timing.elapsedMs === "number" ? `elapsed ${formatDurationMs(timing.elapsedMs)}` : undefined,
    typeof timing.queueDelayMs === "number" ? `queue delay ${formatDurationMs(timing.queueDelayMs)}` : undefined,
    typeof timing.processDurationMs === "number" ? `process ${formatDurationMs(timing.processDurationMs)}` : undefined,
    typeof timing.activityAgeMs === "number" ? `last activity ${formatDurationMs(timing.activityAgeMs)} ago` : undefined,
  ].filter((part): part is string => Boolean(part));
  if (timingParts.length) lines.push(`Timing: ${timingParts.join(" · ")}`);

  const outputText = finalAvailable
    ? "final answer available"
    : outputAvailable
      ? "output available (no verified final answer yet)"
      : "no output yet";
  lines.push(`Output: ${outputText}`);
  if (integrity) lines.push(`Integrity: ${integrity}`);
  if (project) lines.push(`Project: ${project}`);
  if (error) lines.push(`Error: ${error}`);

  const timestamps = [
    ["Queued", formatTimestamp(timing.queuedAt ?? state.queuedAt)],
    ["Started", formatTimestamp(timing.executionStartedAt ?? timing.processStartedAt ?? state.processStartedAt)],
    ["Last activity", formatTimestamp(timing.lastActivityAt ?? state.lastActivityAt)],
    ["Finished", formatTimestamp(timing.finishedAt ?? state.finishedAt ?? state.settledAt)],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));
  if (timestamps.length) {
    lines.push("", "Timestamps:");
    for (const [label, value] of timestamps) lines.push(`  ${label}: ${value}`);
  }

  const children = Array.isArray(summary.children)
    ? summary.children.map(object).filter((child) => typeof child.runId === "string")
    : [];
  if (children.length) {
    lines.push("", `Children (${children.length}):`);
    for (const child of children) {
      const childStatus = stringValue(child.status);
      const childLabel = stringValue(child.label);
      const prefix = childStatus ? `${statusIcon(childStatus)} ` : "• ";
      const row = [
        `${prefix}${childLabel ?? String(child.runId)}`,
        childStatus ? formatStatusLabel(childStatus) : undefined,
        childLabel ? String(child.runId) : undefined,
      ].filter((part): part is string => Boolean(part)).join(" · ");
      lines.push(`  ${row}`);
    }
  }

  return lines.join("\n");
}

/** Clean labeled human view of `view: "launch"` JSON payload. */
export function formatRunLaunch(data: Record<string, unknown>): string {
  const lines: string[] = [];
  if (stringValue(data.runId)) lines.push(`Run ID: ${String(data.runId)}`);
  const sections: Array<[string, string]> = [
    ["intent", "Intent"],
    ["execution", "Execution"],
    ["applied", "Applied"],
    ["launch", "Launch"],
  ];
  for (const [key, label] of sections) {
    if (!(key in data) || data[key] === undefined) continue;
    lines.push("", `${label}:`, ...formatKeyValueBlock(data[key]));
  }
  const handled = new Set(["runId", "intent", "execution", "applied", "launch", "backendInternalContext"]);
  for (const [key, value] of Object.entries(data)) {
    if (handled.has(key) || value === undefined) continue;
    lines.push("", `${key}:`, ...formatKeyValueBlock(value));
  }
  return lines.join("\n").trim();
}

function summarizeEventData(data: unknown): string[] {
  if (data === undefined || data === null) return [];
  if (typeof data !== "object") return [`  ${String(data)}`];
  const record = data as Record<string, unknown>;
  const entries = Object.entries(record).filter(([, value]) => value !== undefined);
  if (!entries.length) return [];
  const compact = JSON.stringify(record);
  if (compact.length <= 120) return [`  ${compact}`];
  return formatKeyValueBlock(record, "  ");
}

/** Clean human view of `view: "diagnostics"` (either workflow JSON summary or NDJSON evidence stream). */
export function formatRunDiagnostics(text: string): string {
  const whole = parseJsonObject(text);
  if (whole && !("type" in whole && "timestamp" in whole)) {
    const lines: string[] = [];
    if (stringValue(whole.runId)) lines.push(`Run ID: ${String(whole.runId)}`);
    if (stringValue(whole.status)) {
      const status = String(whole.status);
      lines.push(`Status: ${statusIcon(status)} ${formatStatusLabel(status)}`);
    }
    if (stringValue(whole.error)) lines.push(`Error: ${String(whole.error)}`);
    const handled = new Set(["runId", "status", "error"]);
    for (const [key, value] of Object.entries(whole)) {
      if (handled.has(key) || value === undefined) continue;
      lines.push(`${key}:`, ...formatKeyValueBlock(value));
    }
    return lines.join("\n").trim() || text;
  }

  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const event = parseJsonObject(rawLine);
    if (!event || typeof event.type !== "string") {
      out.push(rawLine);
      continue;
    }
    const time = formatShortTime(event.timestamp);
    out.push(time ? `[${time}] ${event.type}` : event.type);
    out.push(...summarizeEventData(event.data));
  }
  return out.join("\n") || text;
}

/** Format a single inspect page for human display across `/external runs` and `external_runs` chat cards. */
export function formatInspectView(view: string, text: string): { text: string; markdown: boolean } {
  if (!text) return { text: "", markdown: false };
  if (view === "summary") {
    const parsed = parseJsonObject(text);
    return { text: parsed ? formatRunSummary(parsed) : text, markdown: false };
  }
  if (view === "launch") {
    const parsed = parseJsonObject(text);
    return { text: parsed ? formatRunLaunch(parsed) : text, markdown: false };
  }
  if (view === "diagnostics") {
    return { text: formatRunDiagnostics(text), markdown: false };
  }
  if (view === "output" || view === "final") {
    const parsed = parseJsonObject(text);
    if (parsed && typeof parsed.runId === "string" && "result" in parsed) {
      if (typeof parsed.result === "string") return { text: parsed.result, markdown: true };
      return { text: JSON.stringify(parsed, null, 2), markdown: false };
    }
    return { text, markdown: true };
  }
  return { text, markdown: false };
}

/** One wait-target row: marker-free status word, description/id, and freshness — the same shape whether the target is settled or still being watched. */
export function formatWaitTargetRow(target: Record<string, unknown>): string {
  const description = typeof target.description === "string" && target.description ? target.description : String(target.runId);
  const status = String(target.status ?? "unknown");
  const activity = Array.isArray(target.activity) ? target.activity.filter((line): line is string => typeof line === "string") : [];
  const lastActivityAt = typeof target.lastActivityAt === "number" ? target.lastActivityAt : undefined;
  const age = lastActivityAt !== undefined ? `activity ${formatDurationMs(Math.max(0, Date.now() - lastActivityAt))} ago` : undefined;
  const outcome = typeof target.outcome === "string" ? target.outcome : undefined;
  const parts = [description, status, outcome, age].filter((part): part is string => Boolean(part));
  const line = parts.join(" · ");
  return activity.length ? `${line}\n    ${activity[activity.length - 1]}` : line;
}
