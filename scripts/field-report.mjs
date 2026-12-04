#!/usr/bin/env node

import { readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const json = args.includes("--json");
const explicitDirectory = args.find((arg) => arg !== "--json");
const agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const directory = resolve(
  explicitDirectory ||
  process.env.PI_FLOW_EXTERNAL_RUNS_DIR ||
  join(agentDir, "pi-flow-external", "runs"),
);

const records = await loadRecords(directory);
const report = summarize(records, directory);

if (json) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} else {
  printHumanReport(report);
}

async function loadRecords(baseDirectory) {
  let entries;
  try {
    entries = await readdir(baseDirectory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }

  const loaded = await Promise.all(entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("run_"))
    .map((entry) => loadRecord(baseDirectory, entry.name)));
  return loaded.filter(Boolean);
}

async function loadRecord(baseDirectory, runId) {
  const events = await loadEvents(baseDirectory, runId);
  try {
    const document = JSON.parse(await readFile(join(baseDirectory, runId, "summary.json"), "utf8"));
    const summary = document?.summary;
    if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
      return loadIncompleteRecord(runId, events);
    }

    const problems = [];
    if (document.version !== 1) problems.push("unsupported or missing record version");
    if (document.runId !== runId) problems.push("run ID mismatch");
    if (typeof document.startedAt !== "string" || typeof document.finishedAt !== "string") {
      problems.push("missing timestamps");
    }
    const writeErrorCount = finite(document.writeErrorCount);
    const eventCount = finite(document.eventCount);
    const attemptedEventCount = finite(document.attemptedEventCount);
    const backendEventCount = events.filter((event) => event.type === "backend_event").length;
    // Active CLIs, named Pi harnesses ("pi"), and retired CLIs are all valid report inputs.
    if (!["claude", "codex", "agy", "pi", "grok", "muse", "opencode"].includes(summary.backend)) problems.push("missing or unknown backend");
    if (typeof summary.profile !== "string" || !summary.profile) problems.push("missing profile");
    if (!["done", "error", "aborted"].includes(summary.status)) problems.push("missing or unknown status");
    if (writeErrorCount === undefined) problems.push("missing write error count");
    else if (writeErrorCount > 0) problems.push(`${writeErrorCount} record write errors`);
    if (eventCount === undefined || attemptedEventCount === undefined) {
      problems.push("missing event counts");
    } else {
      if (eventCount !== attemptedEventCount) problems.push(`${attemptedEventCount - eventCount} events were not persisted`);
      if (eventCount !== events.length) problems.push(`summary counts ${eventCount} events but ${events.length} are readable`);
    }
    if (finite(summary.backendEventCount) !== backendEventCount) {
      problems.push(`summary counts ${finite(summary.backendEventCount) ?? 0} backend events but ${backendEventCount} are readable`);
    }

    return {
      ...summary,
      runId,
      backendEventCount,
      startedAt: document.startedAt,
      finishedAt: document.finishedAt,
      ...(problems.length ? { error: [summary.error, ...problems].filter(Boolean).join("; ") } : {}),
      recordIncomplete: problems.length > 0,
    };
  } catch {
    return loadIncompleteRecord(runId, events);
  }
}

async function loadEvents(baseDirectory, runId) {
  try {
    return (await readFile(join(baseDirectory, runId, "events.ndjson"), "utf8"))
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return undefined;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function loadIncompleteRecord(runId, events) {
  const started = events.find((event) => event.type === "run_started");
  const finished = events.findLast((event) => event.type === "run_finished");
  const recoveredSummary = finished?.data?.summary || {};
  return {
    ...recoveredSummary,
    runId,
    backend: recoveredSummary.backend || started?.data?.profile?.backend || "unknown",
    profile: recoveredSummary.profile || started?.data?.profile?.name || "unknown",
    description: recoveredSummary.description || started?.data?.description,
    status: recoveredSummary.status || "incomplete",
    error: recoveredSummary.error || "summary.json is missing, unreadable, or malformed",
    backendEventCount: events.filter((event) => event.type === "backend_event").length,
    startedAt: started?.timestamp,
    finishedAt: finished?.timestamp,
    recordIncomplete: true,
  };
}

function summarize(records, baseDirectory) {
  const chronological = [...records].sort((left, right) =>
    String(left.finishedAt || left.startedAt || "").localeCompare(String(right.finishedAt || right.startedAt || "")));
  const byStatus = countBy(records, (record) => record.status || "unknown");
  const byBackend = countBy(records, (record) => record.backend || "unknown");
  const durations = records.map((record) => finite(record.durationMs)).filter((value) => value !== undefined);
  const usage = records.reduce((totals, record) => {
    totals.input += finite(record.usage?.input) || 0;
    totals.output += finite(record.usage?.output) || 0;
    totals.cacheRead += finite(record.usage?.cacheRead) || 0;
    const cost = finite(record.usage?.cost) || 0;
    totals.cost += cost;
    if (record.usage?.costEstimated === true) totals.estimatedCost += cost;
    else if (record.usage?.costKnown === true) totals.reportedCost += cost;
    if (record.usage?.costKnown !== true) totals.unknownCostRuns++;
    return totals;
  }, { input: 0, output: 0, cacheRead: 0, cost: 0, reportedCost: 0, estimatedCost: 0, unknownCostRuns: 0 });

  return {
    directory: baseDirectory,
    runs: records.length,
    byStatus,
    byBackend,
    averageDurationMs: durations.length
      ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)
      : 0,
    usage,
    incompleteRecords: records.filter((record) => record.recordIncomplete === true).length,
    runsWithNoBackendEvents: records.filter((record) => !finite(record.backendEventCount)).length,
    runsWithNestedActivity: records.filter((record) => record.nestedActivitySeen === true).length,
    runsWithExtendedTimeout: records.filter((record) => record.nestedTimeoutExtended === true).length,
    recentFailures: chronological
      .filter((record) => record.recordIncomplete || (record.status && record.status !== "done"))
      .slice(-5)
      .map((record) => ({
        runId: record.runId,
        backend: record.backend,
        profile: record.profile,
        status: record.status,
        error: record.error,
      })),
  };
}

function countBy(values, keyFor) {
  const counts = {};
  for (const value of values) {
    const key = keyFor(value);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function printHumanReport(report) {
  const status = Object.entries(report.byStatus).map(([key, value]) => `${key}=${value}`).join(", ") || "none";
  const backend = Object.entries(report.byBackend).map(([key, value]) => `${key}=${value}`).join(", ") || "none";
  process.stdout.write([
    `pi-flow-external field report`,
    `records: ${report.directory}`,
    `runs: ${report.runs}`,
    `status: ${status}`,
    `backends: ${backend}`,
    `average duration: ${(report.averageDurationMs / 1000).toFixed(1)}s`,
    `tokens: input=${report.usage.input} output=${report.usage.output} cache-read=${report.usage.cacheRead}`,
    `cost: reported=$${report.usage.reportedCost.toFixed(4)} estimated=$${report.usage.estimatedCost.toFixed(4)} unknown-cost runs=${report.usage.unknownCostRuns}`,
    `missing/unreadable summaries: ${report.incompleteRecords}`,
    `no structured backend events: ${report.runsWithNoBackendEvents}`,
    `nested activity observed: ${report.runsWithNestedActivity}`,
    `nested timeout extended: ${report.runsWithExtendedTimeout}`,
  ].join("\n") + "\n");
  if (report.recentFailures.length) {
    process.stdout.write("recent failures:\n");
    for (const failure of report.recentFailures) {
      process.stdout.write(`- ${failure.runId} ${failure.backend}/${failure.profile} ${failure.status}: ${failure.error || "unknown error"}\n`);
    }
  }
}
