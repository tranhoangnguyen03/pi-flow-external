import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Component } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { createSubagentExtension } from "../src/pi-subagent.ts";
import { formatExternalRoleHelp } from "../src/prompts.ts";
import { resolveCtxDefaultHarness } from "../src/settings.ts";
import type { SubagentToolDetails, WorkflowToolDetails } from "../src/types.ts";
import { setupPiSubagentTestHarness } from "./helpers/pi-subagent-harness.ts";

type RenderableTool = {
  renderCall?: (args: Record<string, unknown>, theme: never, context: Record<string, unknown>) => Component;
  renderResult?: (
    result: { content: Array<{ type: "text"; text: string }>; details: unknown },
    options: { expanded: boolean; isPartial: boolean },
    theme: never,
    context: Record<string, unknown>,
  ) => Component;
};

describe("delegation transparency rendering", () => {
  let cwd = "";
  let agentDir = "";
  const { makeMockTheme, renderToText } = setupPiSubagentTestHarness((state) => {
    cwd = state.cwd;
    agentDir = state.agentDir;
  });

  function captureTools(): RenderableTool[] {
    const tools: Array<RenderableTool & { name?: string }> = [];
    const flags = new Map<string, string | boolean>();
    createSubagentExtension()({
      registerTool: (tool: RenderableTool & { name?: string }) => tools.push(tool),
      registerCommand: () => {},
      registerFlag: (name: string, options: { default?: string | boolean }) => {
        if (options.default !== undefined) flags.set(name, options.default);
      },
      getFlag: (name: string) => flags.get(name),
      getThinkingLevel: () => "high",
      getAllTools: () => tools,
      on: () => {},
    } as never);
    return tools;
  }

  it("explains a direct delegation and links its expanded evidence receipt", () => {
    // Render paths read the live catalog without a session, so this fixture is written as v5 directly.
    writeFileSync(join(agentDir, "pi-flow-external", "settings.json"), JSON.stringify({ version: 5 }));
    const profilesDir = join(agentDir, "pi-flow-external", "overrides", "claude");
    mkdirSync(profilesDir, { recursive: true });
    const profilePath = join(profilesDir, "explorer.md");
    writeFileSync(
      profilePath,
      "---\ndescription: Custom cached explorer reason.\n---\nExplore repositories read-only.\n",
    );
    const tool = captureTools().find((candidate) => (candidate as RenderableTool & { name?: string }).name === "external_delegate")!;
    const theme = makeMockTheme() as never;

    const callArgs = {
      description: "Map repository architecture",
      prompt: "Map the repository read-only.",
      role: "explorer",
      harness: "claude",
    };
    const callContext = { cwd, executionStarted: true, state: {} };
    const call = tool.renderCall?.(callArgs, theme, callContext);
    const callText = renderToText(call!);
    expect(callText).toContain("Delegating");
    // Resolution through the v5 catalog names the real backend; the arrow label is the pre-resolution selector display.
    expect(callText).toContain("Delegating Claude Code → ");
    expect(callText).toContain("unsandboxed external CLI");
    expect(callText).toContain("Task Map repository architecture");
    expect(callText).toContain("Role Custom cached explorer reason.");
    expect(callText).toContain(`Workspace ${cwd}`);
    expect(callText).not.toContain("Context");
    const sharedCall = tool.renderCall?.({ ...callArgs, context: { mode: "recent", turns: 5 } }, theme, { ...callContext, state: {} });
    expect(renderToText(sharedCall!)).toContain("Context recent · up to 5 user turns");
    resolveCtxDefaultHarness("agy", { cwd, isProjectTrusted: () => false });
    expect(renderToText(tool.renderCall?.(callArgs, theme, { ...callContext, state: {} })!)).toContain("(untrusted project)");
    expect(renderToText(tool.renderCall?.({ ...callArgs, permission: "readonly" }, theme, { ...callContext, state: {} })!)).not.toContain("(untrusted project)");
    resolveCtxDefaultHarness("agy", { cwd, isProjectTrusted: () => true });
    expect(renderToText(tool.renderCall?.(callArgs, theme, { ...callContext, state: {} })!)).not.toContain("(untrusted project)");

    unlinkSync(profilePath);
    const cachedCall = tool.renderCall?.(callArgs, theme, callContext);
    expect(renderToText(cachedCall!)).toContain("Role Custom cached explorer reason.");

    const running: SubagentToolDetails = {
      description: "Map repository architecture",
      subagentType: "claude-explorer",
      backend: "claude",
      status: "running",
    };
    const progress = {
        id: "live",
        description: "Map repository architecture",
        subagentType: "claude-explorer",
        backend: "claude" as const,
        status: "running" as const,
        startedAt: Date.now() - 10_000,
        lastActivityAt: Date.now() - 5_000,
        activity: ["Reading source"],
        activityCount: 1,
      };
    const live = tool.renderResult?.(
      { content: [{ type: "text", text: "running" }], details: { ...running, progress } },
      { expanded: false, isPartial: true },
      theme,
      { cwd },
    );
    expect(renderToText(live!)).toContain("external host access");
    expect(renderToText(live!)).toMatch(/activity \d+s ago/);
    const sharedLive = tool.renderResult?.(
      { content: [{ type: "text", text: "running" }], details: { ...running, progress: { ...progress, context: { mode: "recent", requestedTurns: 5, sharedTurns: 2, messages: 6, bytes: 512, compacted: false } } } },
      { expanded: false, isPartial: true },
      theme,
      { cwd },
    );
    expect(renderToText(sharedLive!)).toContain("context recent 2/5 turns");

    const details: SubagentToolDetails = {
      ...running,
      status: "done",
      result: "Architecture mapped.",
      runId: "claude_12345678",
      recordPath: "/tmp/pi-flow-runs/claude_12345678",
      backendEventCount: 17,
    };
    const receipt = tool.renderResult?.(
      { content: [{ type: "text", text: details.result! }], details },
      { expanded: true, isPartial: false },
      theme,
      { cwd },
    );
    const receiptText = renderToText(receipt!);
    expect(receiptText).toContain("evidence 12345678");
    expect(receiptText).toContain("Evidence /tmp/pi-flow-runs/claude_12345678");
    expect(receiptText).toContain("17 backend events");
    expect(receiptText).toContain("Final output");
    expect(receiptText).toContain("Architecture mapped.");
    expect(receiptText).toContain("/external runs");
    expect(receiptText).toContain("claude_12345678");
  });

  it("leaves an unresolved delegation unlabeled by another harness's enforcement", () => {
    const tool = captureTools().find((candidate) => (candidate as RenderableTool & { name?: string }).name === "external_delegate")!;
    const call = tool.renderCall?.(
      {
        description: "Unknown delegation",
        prompt: "Do something.",
        role: "not-a-role",
        harness: "claude",
        permission: "readonly",
      },
      makeMockTheme() as never,
      { cwd, executionStarted: true, state: {} },
    );
    const text = renderToText(call!);
    expect(text).toContain("readonly · unresolved");
    expect(text).not.toContain("Bash auto-denied");
    expect(text).not.toContain("unsandboxed external CLI");
    expect(text).not.toContain("external CLI");
  });

  it("discloses a pi-harness delegation as an in-process child, never as an external CLI", () => {
    mkdirSync(join(agentDir, "pi-flow-external"), { recursive: true });
    writeFileSync(
      join(agentDir, "pi-flow-external", "settings.json"),
      JSON.stringify({ version: 5, harnesses: { "pi-deepseek": { model: "deepseek/deepseek-chat", thinking: "high", preset: "minimal" } } }),
    );
    const tool = captureTools().find((candidate) => (candidate as RenderableTool & { name?: string }).name === "external_delegate")!;
    const theme = makeMockTheme() as never;

    const callArgs = {
      description: "Review a diff",
      prompt: "Review the diff read-only.",
      role: "reviewer",
      harness: "pi-deepseek",
    };
    const callContext = { cwd, executionStarted: true, state: {} };
    const call = tool.renderCall?.(callArgs, theme, callContext);
    const callText = renderToText(call!);
    expect(callText).toContain("Delegating");
    expect(callText).toContain("Delegating Pi Agent → ");
    expect(callText).toContain("Pi SDK child");
    expect(callText).not.toContain("external CLI");

    const livePi = tool.renderResult?.(
      {
        content: [{ type: "text", text: "running" }],
        details: {
          description: "Review a diff",
          subagentType: "pi-deepseek/reviewer",
          backend: "pi",
          status: "running",
          progress: {
            id: "pi-live",
            description: "Review a diff",
            subagentType: "pi-deepseek/reviewer",
            backend: "pi" as const,
            status: "running" as const,
            startedAt: Date.now() - 3_000,
            activity: ["Reading diff"],
            activityCount: 1,
          },
        } satisfies SubagentToolDetails,
      },
      { expanded: false, isPartial: true },
      theme,
      { cwd },
    );
    const livePiText = renderToText(livePi!);
    expect(livePiText).toContain("Pi SDK child · host access");
    expect(livePiText).not.toContain("external host access");
    expect(livePiText).not.toContain("external CLI");
  });

  it("states workflow access once and exposes terminal journal evidence on expansion", () => {
    const tool = captureTools().find((candidate) => (candidate as RenderableTool & { name?: string }).name === "external_workflow")!;
    const theme = makeMockTheme() as never;

    const call = tool.renderCall?.({ name: "architecture-review" }, theme, { cwd, executionStarted: true });
    expect(renderToText(call!)).toContain("Mode Foreground");
    expect(renderToText(call!)).toContain(`Workspace ${cwd}`);
    const inline = tool.renderCall?.({ script: "export const meta = { apiVersion: 1, name: 'audit', description: 'Find cancellation races' };", background: true }, theme, { cwd, state: {} });
    expect(renderToText(inline!)).toContain("Find cancellation races");
    expect(renderToText(inline!)).toContain("Mode Background");

    const live: WorkflowToolDetails = {
      name: "architecture-review",
      status: "running",
      agentCount: 4,
      phases: ["Check"],
      currentPhase: "Check",
      plannedPhases: [
        { title: "Check", detail: "Claude reviews the architecture while Codex checks tests; no edits assigned." },
        { title: "Combine", detail: "Compare the findings and return one prioritized report. API_KEY=synthetic-review-only" },
      ],
      agents: [
        { index: 1, label: "map", status: "done" },
        { index: 2, label: "review", status: "running" },
        { index: 3, label: "queued", status: "queued" },
        { index: 4, label: "failed", status: "error" },
      ],
      logs: [],
    };
    const liveComponent = tool.renderResult?.(
      { content: [{ type: "text", text: "running" }], details: live },
      { expanded: false, isPartial: true },
      theme,
      { cwd },
    );
    const liveText = renderToText(liveComponent!);
    expect(renderToText(call!)).toContain("Host access");
    expect(liveText).not.toContain("Host access");
    expect(liveText).toContain("1 done · 1 active · 1 queued · 1 failed / 4");
    expect(liveText).toContain("Claude reviews the architecture while Codex checks tests; no edits assigned.");
    expect(liveText).toContain("Combine planned");
    expect(liveText).toContain("Compare the findings and return one prioritized report. API_KEY=[REDACTED]");
    expect(liveText).not.toContain("synthetic-review-only");
    const background = tool.renderResult?.(
      { content: [], details: { ...live, runId: "wf_background", backgroundReceipt: true, launch: { description: "Saved workflow purpose", workspace: cwd } } },
      { expanded: false, isPartial: false }, theme, { cwd },
    );
    expect(renderToText(background!)).toContain("Launch receipt — not a live monitor");
    expect(renderToText(background!)).toContain("ckground");
    expect(renderToText(background!)).toContain("Saved workflow purpose");
    expect(renderToText(background!)).not.toContain(cwd);
    expect(renderToText(background!)).not.toContain("active ·");

    const completed: WorkflowToolDetails = {
      ...live,
      status: "completed",
      agents: [
        ...live.agents.map((agent) => ({ ...agent, status: agent.status === "error" ? "error" as const : "done" as const })),
        ...Array.from({ length: 4 }, (_, index) => ({ index: index + 5, label: `extra-${index + 5}`, status: "done" as const })),
      ],
      runId: "wf_12345678",
      journalPath: "/tmp/pi-flow-workflows/run-wf_12345678.jsonl",
      result: { answer: "Architecture approved." },
    };
    const receipt = tool.renderResult?.(
      { content: [{ type: "text", text: "complete" }], details: completed },
      { expanded: true, isPartial: false },
      theme,
      { cwd },
    );
    const receiptText = renderToText(receipt!);
    expect(receiptText).toContain("Workflow evidence wf_12345678");
    expect(receiptText).toContain("Journal /tmp/pi-flow-workflows/run-wf_12345678.jsonl");
    expect(receiptText).toContain("Architecture approved.");
    expect(receiptText).toContain("Compare the findings and return one prioritized report. API_KEY=[REDACTED]");
    expect(receiptText).not.toContain("synthetic-review-only");
    expect(receiptText).toContain("2 more");
    expect(receiptText).toContain("/external runs");
  });

  it("formats external_runs inspect views cleanly for humans instead of minified JSON blobs", () => {
    const tool = captureTools().find((candidate) => (candidate as RenderableTool & { name?: string }).name === "external_runs")!;
    const theme = makeMockTheme() as never;

    const summaryCard = tool.renderResult?.(
      {
        content: [{ type: "text", text: "" }],
        details: {
          runId: "run_1",
          view: "summary",
          text: JSON.stringify({ runId: "run_1", task: { description: "Check auth", harness: "claude" }, state: { status: "done" }, timing: { elapsedMs: 12_000 }, output: { available: true, finalAvailable: true } }),
        },
      },
      { expanded: false, isPartial: false },
      theme,
      { cwd },
    );
    const summaryText = renderToText(summaryCard!);
    expect(summaryText).toContain("Status: ✓ done");
    expect(summaryText).toContain("Task: Check auth");
    expect(summaryText).not.toContain('{"runId"');

    const diagCard = tool.renderResult?.(
      {
        content: [{ type: "text", text: "" }],
        details: {
          runId: "run_1",
          view: "diagnostics",
          items: [{ text: JSON.stringify({ timestamp: "2026-08-21T14:09:15.000Z", type: "run_started", data: { backend: "claude" } }) }],
        },
      },
      { expanded: false, isPartial: false },
      theme,
      { cwd },
    );
    const diagText = renderToText(diagCard!);
    expect(diagText).toContain("[14:09:15] run_started");
    expect(diagText).not.toContain('"timestamp"');

    const wfFinalCard = tool.renderResult?.(
      {
        content: [{ type: "text", text: "" }],
        details: {
          runId: "wf_1",
          view: "final",
          finalAvailable: true,
          text: JSON.stringify({ runId: "wf_1", result: { verdict: "pass" }, finalAvailable: true }),
        },
      },
      { expanded: false, isPartial: false },
      theme,
      { cwd },
    );
    const wfFinalText = renderToText(wfFinalCard!);
    expect(wfFinalText).toContain('"verdict": "pass"');
    expect(wfFinalText).not.toContain('{"runId":"wf_1"');
  });
});

describe("on-demand delegation role help", () => {
  it("describes role availability and exact-only profiles when requested", () => {
    const profiles = new Map([
      ["claude/implementer", {
        name: "claude/implementer", role: "implementer", harness: "claude", configVersion: 5 as const,
        description: "Code implementation through Claude Code.",
        backend: "claude" as const,
        permission: "danger" as const,
      }],
      ["agy/reviewer", {
        name: "agy/reviewer", role: "reviewer", harness: "agy", configVersion: 5 as const,
        description: "Code review through Antigravity.",
        backend: "agy" as const,
        permission: "readonly" as const,
      }],
      ["claude/reviewer", {
        name: "claude/reviewer", role: "reviewer", harness: "claude", configVersion: 5 as const,
        description: "Different reviewer instructions remain profile-specific.",
        backend: "claude" as const,
        permission: "danger" as const,
      }],
      ["specialist", {
        name: "specialist",
        description: "Legacy exact profile.",
        backend: "codex" as const,
      }],
    ]);
    const roster = formatExternalRoleHelp(profiles, "agy");
    expect(roster).toContain("External roles. Default harness: agy.");
    expect(roster).toContain("- implementer (claude)");
    expect(roster).toContain("- reviewer (agy, claude)");
    expect(roster).toContain("- specialist (codex): Legacy exact profile.");
    expect(roster).toContain("Code review through Antigravity.");
    expect(roster).not.toContain("native Pi subagents");
    expect(roster).not.toContain("advisory");
  });
});
