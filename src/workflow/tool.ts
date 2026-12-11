import {
  defineTool,
  getAgentDir,
  type ExtensionAPI,
  type ExtensionContext,
  type Theme,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Container, Text } from "@earendil-works/pi-tui";
import { basename, dirname, resolve } from "node:path";
import type { ConcurrencyLimiter } from "../core/concurrency.ts";
import { isActiveSubagentStatus, isCompletedSubagentStatus, renderOutputText, renderSubagentNode } from "../core/subagent-render.ts";
import { SPINNER_INTERVAL_MS } from "../core/spinner.ts";
import { applySubagentProgressToWorkflowAgent, applySubagentResultToWorkflowAgent } from "../core/agent-snapshot.ts";
import { normalizeRunStatus } from "../core/run-projection.ts";
import { describeMissingModel, filterProfilesForModelRegistry, resolveProfileModel, usesPiBackend } from "../core/model.ts";
import { CHILD_EXCLUDED_TOOLS, spawnSubagent } from "../core/spawn.ts";
import { createRunRecord } from "../core/run-record.ts";
import { runRecordsDirectory } from "../core/retention.ts";
import { captureParentContext } from "../core/parent-context.ts";
import { RunRegistry, type RegisteredRunHandle } from "../core/run-registry.ts";
import { ExpectedFlowError, type FlowErrorCode } from "../core/errors.ts";
import { redactedText, withContract } from "../contract/envelope.ts";
import { workflowOutputSchema, workflowReceipt } from "../contract/workflow.ts";
import { EXTERNAL_WORKFLOW_TOOL } from "../tool-names.ts";
import { loadWorkflowJournal } from "./journal.ts";
import { OUTPUT_PREVIEW_CHARS } from "../core/progress.ts";
import { loadExternalCatalog, resolveExternalProfile, selectorHarness, unknownExternalProfileMessage } from "../profiles.ts";
import { resolveExecutionProfile } from '../execution-config.ts';
import { effectivePiResourcePreset, loadHarnessConfigs } from "../harnesses.ts";
import { WORKFLOW_PROMPT_SNIPPET } from "../prompts.ts";
import { EXTERNAL_HARNESSES, isRetiredHarness, type PermissionTier, type SubagentProfile, type SubagentToolDetails, type SubagentUsage, type WorkflowAgentSnapshot, type WorkflowToolDetails } from "../types.ts";
import { parseWorkflowScript } from "./script-validation.ts";
import { isWorkflowAbortError, runWorkflow } from "./runtime.ts";
import { prepareWorkflowToolSource, workflowToolParameters } from "./source.ts";
import { ChildRunError, type ChildRunOutcome, type WorkflowAgentRunner, type WorkflowSubagentDescriptor } from "./types.ts";
import {
  createStructuredOutputTool,
  STRUCTURED_OUTPUT_CONTRACT,
  WORKFLOW_PLAIN_TEXT_OUTPUT_NOTE,
  type StructuredOutputCapture,
} from "./structured-output.ts";

export interface CreateWorkflowToolOptions {
  registry: RunRegistry;
  getLimiter: () => ConcurrencyLimiter;
  getThinkingLevel: () => ReturnType<ExtensionAPI["getThinkingLevel"]>;
  getSubagentTimeoutMs: () => number;
  updateStatus: (ctx: ExtensionContext, toolCallId: string, usage: SubagentUsage) => void;
  onSessionContext?: (ctx: ExtensionContext, sessionId: string) => void;
  getDefaultPermission: () => PermissionTier;
  getDefaultHarness: (ctx: ExtensionContext) => string;
  getDefaultMaxBudgetUsd: () => number | undefined;
}

/** Frozen execution identity for one resolved profile, including the Pi preset. */
export function toWorkflowSubagentDescriptor(
  profile: SubagentProfile,
  parentThinking?: string,
  defaultMaxBudgetUsd?: number,
): WorkflowSubagentDescriptor {
  profile = resolveExecutionProfile(profile, parentThinking, defaultMaxBudgetUsd);
  return {
    backend: profile.backend,
    harness: profile.harness,
    model: profile.model,
    thinking: profile.thinking,
    ...(profile.backend === "pi" ? { preset: effectivePiResourcePreset(profile.preset) } : {}),
    systemPrompt: profile.systemPrompt,
    tools: profile.tools,
    maxBudgetUsd: profile.maxBudgetUsd ?? defaultMaxBudgetUsd,
  };
}

function workflowResult(text: string, details: WorkflowToolDetails) {
  return {
    content: [{ type: "text" as const, text }],
    details,
  };
}

/** Build an early-return error result, filling the fixed error-snapshot fields. */
/** A failure before registration: no run exists, so the receipt carries `run: null`. */
function prelaunchFailure(code: FlowErrorCode, text: string, details: Partial<WorkflowToolDetails> & { name: string; error: string }) {
  return { ...workflowError(text, details), data: { run: null }, error: { code, message: details.error } };
}

function workflowError(
  text: string,
  details: Partial<WorkflowToolDetails> & { name: string; error: string },
) {
  return workflowResult(text, {
    status: "error",
    lifecycleStatus: "error",
    agentCount: 0,
    phases: [],
    agents: [],
    logs: [],
    ...details,
  });
}

function cloneSnapshot(snapshot: WorkflowToolDetails): WorkflowToolDetails {
  return {
    ...snapshot,
    lifecycleStatus: normalizeRunStatus(snapshot.status),
    phases: [...snapshot.phases],
    plannedPhases: snapshot.plannedPhases?.map((phase) => ({ ...phase })),
    agents: snapshot.agents.map((agent) => ({ ...agent, activity: agent.activity ? [...agent.activity] : undefined })),
    logs: [...snapshot.logs],
  };
}

function formatWarnings(warnings: string[]): string {
  if (!warnings.length) {
    return "";
  }
  return `\n\nWarnings:\n${warnings.map((warning) => `- ${warning}`).join("\n")}`;
}

function formatRecentLogs(logs: string[], max = 10): string {
  if (!logs.length) {
    return "";
  }
  const shown = logs.slice(-max);
  const hidden = logs.length - shown.length;
  const prefix = hidden > 0 ? `- ... ${hidden} earlier log(s)\n` : "";
  return `\n\nLogs:\n${prefix}${shown.map((log) => `- ${log}`).join("\n")}`;
}

function formatChildDuration(startedAt?: number, endedAt?: number): string | undefined {
  if (startedAt === undefined || endedAt === undefined) return undefined;
  const ms = Math.max(0, endedAt - startedAt);
  if (ms < 1000) return `${ms}ms`;
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`;
}

function formatUsd(cost: number): string {
  return `$${cost >= 0.01 ? cost.toFixed(2) : cost.toFixed(4)}`;
}

function hasConcurrentOverlap(group: readonly WorkflowAgentSnapshot[]): boolean {
  if (group.length < 2) return false;
  for (let i = 0; i < group.length; i += 1) {
    const a = group[i]!;
    if (a.startedAt === undefined) continue;
    const aEnd = a.endedAt ?? Number.POSITIVE_INFINITY;
    for (let j = i + 1; j < group.length; j += 1) {
      const b = group[j]!;
      if (b.startedAt === undefined) continue;
      const bEnd = b.endedAt ?? Number.POSITIVE_INFINITY;
      if (a.startedAt < bEnd && b.startedAt < aEnd) return true;
    }
  }
  return false;
}

function formatChildSummaryLine(agent: WorkflowAgentSnapshot, includePhasePrefix: boolean): string {
  const icon = agent.status === "done" ? "✓" : agent.status === "error" ? "✗" : agent.status === "aborted" ? "⊘" : "…";
  const phasePrefix = includePhasePrefix && agent.phase ? `[${agent.phase}] ` : "";
  const profile = agent.subagentType ?? agent.harness ?? "agent";
  const meta: string[] = [];
  if (agent.model) meta.push(agent.model);
  if (agent.permission) meta.push(agent.permission);
  const duration = formatChildDuration(agent.startedAt, agent.endedAt);
  if (duration) meta.push(duration);
  if (agent.usage?.costKnown && agent.usage.cost > 0) {
    meta.push(formatUsd(agent.usage.cost));
  }
  if (agent.externalRunId) meta.push(agent.externalRunId);
  const metaSuffix = meta.length ? ` (${meta.join(", ")})` : "";
  const errSuffix = agent.error ? ` — ${agent.error}` : "";
  return `- ${phasePrefix}${icon} ${profile} "${agent.label}"${metaSuffix}${errSuffix}`;
}

function formatWorkflowChildrenSummary(agents: readonly WorkflowAgentSnapshot[]): string {
  if (!agents.length) return "";
  let totalCost = 0;
  let hasKnownCost = false;
  for (const agent of agents) {
    if (agent.usage?.costKnown && agent.usage.cost > 0) {
      totalCost += agent.usage.cost;
      hasKnownCost = true;
    }
  }
  const header = hasKnownCost ? `Children (total cost: ${formatUsd(totalCost)}):` : "Children:";
  const hasPhases = agents.some((agent) => Boolean(agent.phase));
  if (!hasPhases) {
    const lines = agents.map((agent) => formatChildSummaryLine(agent, false));
    return `\n\n${header}\n${lines.join("\n")}`;
  }
  const groups = new Map<string, WorkflowAgentSnapshot[]>();
  for (const agent of agents) {
    const key = agent.phase ?? "(unphased)";
    const list = groups.get(key) ?? [];
    list.push(agent);
    groups.set(key, list);
  }
  const sections: string[] = [];
  for (const [phaseTitle, group] of groups) {
    const modeIcon = hasConcurrentOverlap(group) ? "∥" : "→";
    sections.push(`${modeIcon} [${phaseTitle}]`);
    for (const agent of group) {
      sections.push(`  ${formatChildSummaryLine(agent, false)}`);
    }
  }
  return `\n\n${header}\n${sections.join("\n")}`;
}

function childOutcome(details: SubagentToolDetails): ChildRunOutcome {
  if (details.timedOut) return "timed_out";
  return details.status === "aborted" ? "cancelled" : "failed";
}

export function createWorkflowTool(
  options: CreateWorkflowToolOptions,
): ToolDefinition<typeof workflowToolParameters, WorkflowToolDetails> {
  return defineTool({
    name: EXTERNAL_WORKFLOW_TOOL,
    label: EXTERNAL_WORKFLOW_TOOL,
    description: "Run a saved, persisted, or ad-hoc trusted JavaScript workflow that orchestrates external roles. Before launch, explain purpose, assignments, parallel/sequential order, allowed changes, and deliverable in plain language.",
    promptSnippet: WORKFLOW_PROMPT_SNIPPET,
    parameters: workflowToolParameters,
    outputSchema: workflowOutputSchema,
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      return await withContract<WorkflowToolDetails>({ tool: EXTERNAL_WORKFLOW_TOOL, action: "run", failureData: { run: null }, redact: true }, async () => {
      const parentMessages = captureParentContext(ctx.sessionManager);
      const sessionId = ctx.sessionManager?.getSessionId?.() ?? `unpersisted:${toolCallId}`;
      options.onSessionContext?.(ctx, sessionId);
      const sessionVersion = options.registry.sessionVersion(sessionId);
      const project = resolve(ctx.cwd);
      // modelRegistry must survive into the execution context: the pi backend
      // resolves its child model/auth through it (spawn.ts's pi branch), the
      // same already-populated instance used to resolve models below.
      const executionContext = { cwd: project, modelRegistry: ctx.modelRegistry } as ExtensionContext;
      const catalog = loadExternalCatalog(getAgentDir());
      if (catalog.blocked) return prelaunchFailure("configuration_invalid", catalog.diagnostics.join(" "), { name: "workflow", error: catalog.diagnostics.join(" "), status: "error" });
      const harnessConfigs = catalog.harnessConfigs;
      const configuredHarnessNames: ReadonlySet<string> = new Set([...EXTERNAL_HARNESSES, ...harnessConfigs.keys()]);
      // Freeze one resolved roster snapshot for the whole run: real on-disk
      // external profiles plus synthesized pi-* role profiles, including each
      // registration's resource preset, merged once,
      // BEFORE the models map is built. Building `models` from the pre-merge
      // `profiles` map would leave every synthesized pi role without a model
      // entry, and runAgent's `usesPiBackend(profile) && !model` check would
      // then reject a call that resolveSubagentType already accepted.
      const limiter = options.getLimiter();
      const thinkingLevel = options.getThinkingLevel();
      const timeoutMs = options.getSubagentTimeoutMs();
      const defaultPermission = options.getDefaultPermission();
      const defaultHarness = options.getDefaultHarness(ctx);
      const defaultMaxBudgetUsd = options.getDefaultMaxBudgetUsd();
      const descriptors = new Map([...catalog.profiles].map(([name, profile]) =>
        [name, toWorkflowSubagentDescriptor(profile, thinkingLevel, defaultMaxBudgetUsd)]));
      const profiles = new Map([...catalog.profiles].map(([name, profile]) => {
        const descriptor = descriptors.get(name)!;
        return [name, { ...profile, model: descriptor.model, thinking: descriptor.thinking, maxBudgetUsd: descriptor.maxBudgetUsd }];
      }));
      const models = new Map([...profiles].map(([name, profile]) => [name, resolveProfileModel(profile, ctx)]));
      const background = params.background === true;
      const prepared = await prepareWorkflowToolSource(params, ctx);
      if (!prepared.ok) {
        return prelaunchFailure(prepared.code, prepared.text, prepared.details);
      }

      const {
        script,
        metaName,
        plannedPhases,
        source,
        sourcePath,
        scriptPath,
        warnings,
        identity,
        journalWriter,
        resumeFromRunId,
        resumeAgentResults,
      } = prepared.value;

      const snapshot: WorkflowToolDetails = {
        launch: prepared.value.launch,
        name: metaName,
        status: "running",
        agentCount: 0,
        phases: [],
        plannedPhases,
        agents: [],
        logs: [...warnings],
        source,
        sourcePath,
        scriptPath,
        runId: identity.runId,
        journalPath: journalWriter?.path,
        resumeFromRunId,
        cachedAgentCount: 0,
        childFailures: 0,
      };
      const emit = () => {
        options.registry.update(identity.runId, cloneSnapshot(snapshot));
        if (!background) onUpdate?.(workflowResult(`Workflow "${metaName}" running.`, cloneSnapshot(snapshot)));
      };

      const executeWorkflow = async (runSignal: AbortSignal) => {
        let agentSeq = 0;
        const runAgent: WorkflowAgentRunner = async (call, agentSignal) => {
        try {
        const profile = profiles.get(call.subagentType);
        if (profile?.configurationError) throw new Error(profile.configurationError);
        if (!profile) {
          throw new Error(unknownExternalProfileMessage(call.subagentType, profiles.keys()));
        }
        const model = models.get(call.subagentType);
        if (usesPiBackend(profile) && !model) {
          throw new Error(describeMissingModel(profile, ctx.modelRegistry));
        }

        // Structured output: native pi subagents get an injected schema-validated
        // structured_output tool. External CLI subagents use their native
        // final-response schema validation instead.
        let capture: StructuredOutputCapture | undefined;
        let customTools: ToolDefinition[] | undefined;
        let appendInstructions: string;
        const externalOutputSchema = !usesPiBackend(profile) && call.schema !== undefined && call.schema !== null;
        if (call.schema !== undefined && call.schema !== null && !externalOutputSchema) {
          capture = { value: undefined, called: false, count: 0, duplicateCall: false };
          customTools = [createStructuredOutputTool(call.schema, capture)];
          appendInstructions = STRUCTURED_OUTPUT_CONTRACT;
        } else if (externalOutputSchema) {
          appendInstructions = [
            WORKFLOW_PLAIN_TEXT_OUTPUT_NOTE,
            "Structured output contract:",
            "- Return only JSON matching the schema supplied to the CLI. No markdown fences or prose.",
          ].join("\n");
        } else {
          appendInstructions = WORKFLOW_PLAIN_TEXT_OUTPUT_NOTE;
        }

        const childIndex = call.index ?? ++agentSeq;
        const childId = `${toolCallId}:agent:${childIndex}`;
        const result = await spawnSubagent({
          toolCallId: childId,
          description: call.label,
          prompt: call.prompt,
          context: call.context,
          profile,
          model,
          thinkingLevel: profile.thinking,
          ctx: executionContext,
          signal: agentSignal,
          timeoutMs,
          progressEnabled: true,
          permission: call.permission,
          defaultPermission,
          projectTrusted: (() => {
            try {
              return ctx.isProjectTrusted?.() ?? false;
            } catch {
              return false;
            }
          })(),
          maxBudgetUsd: call.maxBudgetUsd,
          resumeRunId: call.resumeRunId,
          executionStartedAt: call.executionStartedAt,
          onProgress: (partial) => {
            const details = partial.details as SubagentToolDetails;
            const agent = snapshot.agents.find((item) => item.index === childIndex);
            if (agent && details.progress) {
              applySubagentProgressToWorkflowAgent(agent, details.progress);
              if (call.runRecord) options.registry.update(call.runRecord.runId, details.progress);
              emit();
            }
          },
          onUsage: background ? () => undefined : (usage) => options.updateStatus(ctx, childId, usage),
          excludeTools: CHILD_EXCLUDED_TOOLS,
          appendInstructions,
          customTools,
          getStructuredOutputText: capture ? () => (capture.called ? JSON.stringify(capture.value) : undefined) : undefined,
          outputSchema: externalOutputSchema ? call.schema : undefined,
          runRecord: call.runRecord,
        });
        const resultDetails = result.details as SubagentToolDetails;
        const agent = snapshot.agents.find((item) => item.index === childIndex);
        if (agent) {
          applySubagentResultToWorkflowAgent(agent, resultDetails);
          emit();
        }
        if (resultDetails.status !== "done") {
          const runId = resultDetails.runId ?? call.runRecord?.runId ?? childId;
          const partialOutput = resultDetails.assistantOutput?.messages.map((m) => m.text.trim()).filter(Boolean).join("\n\n");
          throw new ChildRunError({
            runId,
            outcome: childOutcome(resultDetails),
            message: resultDetails.error ?? "subagent failed",
            outputRef: { runId, view: "output" },
            diagnosticsRef: { runId, view: "diagnostics" },
            ...(resultDetails.assistantOutput ? { assistantOutput: resultDetails.assistantOutput } : {}),
            ...(partialOutput ? { partialOutput } : {}),
          });
        }
        if (externalOutputSchema) {
          try {
            return JSON.parse(resultDetails.result ?? "null");
          } catch {
            throw new Error("external subagent structured output was not valid JSON");
          }
        }
        if (capture) {
          if (!capture.called) {
            throw new Error("subagent finished without calling structured_output");
          }
          return capture.value;
        }
        return resultDetails.result ?? "";
        } catch (error) {
          if (call.runRecord) {
            const message = error instanceof Error ? error.message : String(error);
            await call.runRecord.finish({
              backend: profiles.get(call.subagentType)?.backend,
              profile: call.subagentType,
              description: call.label,
              status: agentSignal?.aborted ? "aborted" : "error",
              error: message,
              queued: true,
              backendStarted: false,
            });
          }
          throw error;
        }
        };

      // Spinner animation is driven here, by the runtime, not by a UI-render
      // timer: while any agent is running we advance a frame counter and re-emit
      // so the live row redraws. The interval's lifecycle is bound to this
      // execute() call (cleared in the finally below), so it cannot outlive the
      // workflow or a torn-down tool row — and renderResult stays a pure function
      // of the snapshot, which also keeps non-live paths (HTML export) timer-free.
      const heartbeat = setInterval(() => {
        if (snapshot.status === "running" && snapshot.agents.some((agent) => isActiveSubagentStatus(agent.status))) {
          snapshot.frame = (snapshot.frame ?? 0) + 1;
          emit();
        }
      }, SPINNER_INTERVAL_MS);
      (heartbeat as { unref?: () => void }).unref?.();

      try {
        const runResult = await runWorkflow(script, {
          onChildFailureDelivered: () => {
            snapshot.childFailures = (snapshot.childFailures ?? 0) + 1;
            emit();
          },
          args: params.args,
          parentMessages,
          parentToolCallId: toolCallId,
          cwd: project,
          signal: runSignal,
          limiter,
          runAgent,
          startAgentRun: (call, run) => {
            const runRecord = call.runRecord;
            if (!runRecord) throw new Error("workflow child run evidence was not allocated");
            const registered = options.registry.start({
              runId: runRecord.runId,
              kind: "agent",
              sessionId,
              sessionVersion,
              project,
              workflowRunId: identity.runId,
              run,
              failure: (error, childSignal) => ({
                status: runSignal.aborted || childSignal.aborted ? "aborted" : "error",
                outcome: error instanceof ChildRunError
                  ? error.outcome
                  : runSignal.aborted || childSignal.aborted ? "cancelled" : "failed",
                error: childSignal.aborted && childSignal.reason !== undefined
                  ? childSignal.reason instanceof Error ? childSignal.reason.message : String(childSignal.reason)
                  : error instanceof Error ? error.message : String(error),
              }),
            });
            // Seed an initial queued observation immediately, mirroring the
            // direct external_delegate tool's own top-of-executeRun registry.update: a
            // registered entry otherwise carries no observation at all until
            // the backend's first progress event fires deep inside
            // spawnSubagent (after limiter acquisition), so a workflow child
            // still queued on the shared concurrency limiter would default to
            // reporting "running" with no queuedAt instead of being visibly
            // queued. registry.start() runs `run`'s synchronous prefix
            // in-place before returning (it only yields at its first await,
            // limiter.acquire()), so this update is guaranteed to land before
            // any real progress observation from execution.
            const queuedProfile = profiles.get(call.subagentType);
            options.registry.update(runRecord.runId, {
              status: "queued",
              queuedAt: Date.parse(runRecord.queuedAt),
              description: call.label,
              backend: queuedProfile?.backend,
              harness: queuedProfile ? selectorHarness(queuedProfile) : undefined,
            });
            return registered.result;
          },
          defaultSubagentType: null,
          resolveSubagentType: (selection) => {
            if (selection.role && !selection.harness && !isRetiredHarness(defaultHarness) && !configuredHarnessNames.has(defaultHarness)) {
              throw new Error(
                `Default harness "${defaultHarness}" is not registered (missing from settings.json); pass harness explicitly or recreate it via /external config harness create.`,
              );
            }
            return resolveExternalProfile(
              profiles,
              selection,
              defaultHarness,
              { configuredHarnessNames, disabledHarnesses: catalog.disabledHarnesses, retiredExact: catalog.retiredExact },
            ).name;
          },
          describeSubagentType: (name) => descriptors.get(name),
          getDefaultPermission: () => defaultPermission,
          resumeAgentResults,
          onLog: (message) => {
            snapshot.logs.push(message);
            emit();
          },
          onPhase: (title) => {
            if (!snapshot.phases.includes(title)) {
              snapshot.phases.push(title);
            }
            snapshot.currentPhase = title;
            emit();
          },
          onAgentQueued: async (event) => {
            const queuedAt = Date.now();
            const profile = profiles.get(event.subagentType);
            const runRecord = createRunRecord({
              directory: runRecordsDirectory(),
              metadata: {
                kind: "workflow-child",
                parentSessionId: sessionId,
                project,
                workflowRunId: identity.runId,
                description: event.label,
                prompt: event.prompt,
                authoredPrompt: event.authoredPrompt,
                plannedConfiguration: { roleInstructions: profile?.systemPrompt, model: profile?.model, thinking: profile?.thinking, tools: profile?.tools, timeoutMs, permissionRequested: event.permission ?? "default", maxBudgetUsd: event.maxBudgetUsd, outputSchema: event.schema ?? null, outputInstructions: event.schema ? "Schema-constrained output; backend-specific instructions resolved at start" : WORKFLOW_PLAIN_TEXT_OUTPUT_NOTE },
                context: event.context ?? { mode: "none" },
                profile: event.subagentType,
                backend: profile?.backend,
                harness: profile ? selectorHarness(profile) : undefined,
                queuedAt: new Date(queuedAt).toISOString(),
              },
            });
            await runRecord.event("intent_ready");
            event.runRecord = runRecord;
            snapshot.agents.push({
              index: event.index,
              label: event.label,
              phase: event.phase,
              subagentType: event.subagentType,
              backend: profile?.backend,
              harness: profile ? selectorHarness(profile) : undefined,
              model: profile?.model,
              status: "queued",
              externalRunId: runRecord.runId,
              recordPath: runRecord.directory,
              context: event.context,
              queuedAt,
              activity: [],
              activityCount: 0,
            });
            snapshot.agentCount = snapshot.agents.length;
            emit();
            await journalWriter?.appendAgentQueued(event);
          },
          onAgentStart: (event) => {
            const profile = profiles.get(event.subagentType);
            let agent = snapshot.agents.find((item) => item.index === event.index);
            if (!agent) {
              agent = {
                index: event.index,
                label: event.label,
                phase: event.phase,
                subagentType: event.subagentType,
                backend: profile?.backend,
                harness: profile ? selectorHarness(profile) : undefined,
                model: profile?.model,
                status: event.cached ? "done" : "running",
                activity: [],
                activityCount: 0,
              };
              snapshot.agents.push(agent);
            }
            agent.status = event.cached ? "done" : "running";
            if (event.runId) agent.externalRunId = event.runId;
            agent.startedAt = Date.now();
            snapshot.agentCount = snapshot.agents.length;
            if (event.cached) {
              agent.endedAt = agent.startedAt;
              snapshot.cachedAgentCount = (snapshot.cachedAgentCount ?? 0) + 1;
            } else if (event.runId) {
              // Transition this child's OWN registry entry (not just the
              // workflow's aggregate snapshot above) from queued to running
              // immediately after the concurrency limiter granted its slot —
              // mirroring the direct external_delegate tool's own top-of-executeRun
              // registry.update — and BEFORE any backend progress arrives.
              // Without this, the child's entry only left "queued" once
              // spawnSubagent's own onProgress first fired deep inside
              // backend startup, well after the slot was actually granted.
              options.registry.update(event.runId, {
                status: "running",
                queuedAt: agent.queuedAt,
                executionStartedAt: event.executionStartedAt,
                description: event.label,
                backend: profile?.backend,
                harness: profile ? selectorHarness(profile) : undefined,
              });
            }
            emit();
          },
          onAgentEnd: (event) => {
            const agent = snapshot.agents.find((item) => item.index === event.index);
            if (agent) {
              agent.status = event.error?.outcome === "cancelled" || event.error?.outcome === "timed_out"
                ? "aborted"
                : event.failed ? "error" : "done";
              agent.endedAt = Date.now();
              if (event.error) {
                agent.error = event.error.message;
                agent.externalRunId = event.error.runId;
                agent.timedOut = event.error.outcome === "timed_out";
              } else if (event.failed && !agent.error) agent.error = "subagent failed";
            }
            emit();
          },
          onAgentResult: async (event) => {
            const agent = snapshot.agents.find((item) => item.index === event.index);
            if (agent) {
              if (event.context) agent.context = event.context;
              if (event.runId) agent.externalRunId = event.runId;
              emit();
            }
            await journalWriter?.appendAgentResult(event);
          },
        });

        snapshot.status = "completed";
        snapshot.outcome = "succeeded";
        snapshot.agentCount = runResult.agentCount;
        snapshot.result = runResult.result;
        try {
          await journalWriter?.complete(runResult.result, snapshot.childFailures);
        } catch (error) {
          snapshot.logs.push(`workflow journal completion failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        // The registry's last observation is what receipts and external_runs project.
        emit();
        const resultText = JSON.stringify(runResult.result, null, 2);
        const cachedText = snapshot.cachedAgentCount ? ` (${snapshot.cachedAgentCount} cached)` : "";
        // The model reads only content, so a handled failure is stated here as well as in the receipt.
        const handledText = snapshot.childFailures ? ` The script handled ${snapshot.childFailures} failed agent() call(s); check its result before relying on it.` : "";
        const scriptPathText = snapshot.scriptPath ? `\nscriptPath: ${snapshot.scriptPath}` : "";
        const runIdText = snapshot.runId ? `\nrunId: ${snapshot.runId}` : "";
        return workflowResult(
          `Workflow "${runResult.meta.name}" completed with ${runResult.agentCount} agent(s)${cachedText}.${handledText}${scriptPathText}${runIdText}${formatWorkflowChildrenSummary(snapshot.agents)}${formatWarnings(warnings)}${formatRecentLogs(snapshot.logs)}\n\nResult:\n${resultText}`,
          cloneSnapshot(snapshot),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const aborted = runSignal.aborted || isWorkflowAbortError(error);
        const outcome: ChildRunOutcome = error instanceof ChildRunError ? error.outcome : aborted ? "cancelled" : "failed";
        snapshot.status = aborted ? "aborted" : "error";
        snapshot.outcome = outcome;
        snapshot.error = message;
        try {
          await journalWriter?.fail(message, outcome, snapshot.childFailures);
        } catch {
          // Preserve the original workflow failure; journal write failure is secondary.
        }
        for (const agent of snapshot.agents) {
          if (isActiveSubagentStatus(agent.status)) {
            agent.status = aborted ? "aborted" : "error";
            agent.endedAt = Date.now();
          }
        }
        emit();
        const partial = error instanceof ChildRunError && error.partialOutput
          ? `\n\nInterrupted child output (${error.runId}):\n${error.partialOutput.slice(-OUTPUT_PREVIEW_CHARS)}`
          : "";
        const scriptPathText = snapshot.scriptPath ? `\nscriptPath: ${snapshot.scriptPath}` : "";
        const runIdText = snapshot.runId ? `\nrunId: ${snapshot.runId}` : "";
        const resumeHint = snapshot.scriptPath && snapshot.runId
          ? `\nResume: pass scriptPath with resumeFromRunId "${snapshot.runId}" to reuse the completed prefix.`
          : "";
        return workflowResult(
          `Workflow "${metaName}" ${aborted ? "aborted" : "failed"}: ${message}${scriptPathText}${runIdText}${resumeHint}${formatWorkflowChildrenSummary(snapshot.agents)}${partial}${formatRecentLogs(snapshot.logs)}`,
          cloneSnapshot(snapshot),
        );
      } finally {
        clearInterval(heartbeat);
      }
      };

      let registered: RegisteredRunHandle<ReturnType<typeof workflowResult>>;
      try {
        registered = options.registry.start({
          runId: identity.runId,
          kind: "workflow",
          sessionId,
          sessionVersion,
          project,
          background,
          ...(background ? {} : { signal }),
          run: executeWorkflow,
          outcome: (result, workflowSignal) => ({
            status: result.details.status === "completed" ? "done" : result.details.status === "aborted" ? "aborted" : "error",
            outcome: result.details.outcome ?? (result.details.status === "completed" ? "succeeded" : result.details.status === "aborted" ? "cancelled" : "failed"),
            ...(result.details.result !== undefined ? { result: result.details.result } : {}),
            ...(workflowSignal.aborted && workflowSignal.reason !== undefined
              ? { error: workflowSignal.reason instanceof Error ? workflowSignal.reason.message : String(workflowSignal.reason) }
              : result.details.error ? { error: result.details.error } : {}),
          }),
        });
      } catch (error) {
        // The run_start journal line is already written; settle it so the
        // never-started run does not read as interrupted forever.
        const message = error instanceof Error ? error.message : String(error);
        await journalWriter?.fail(message).catch(() => undefined);
        if (!(error instanceof ExpectedFlowError)) throw error;
        return prelaunchFailure(error.code, `Workflow "${metaName}" was not started: ${message}`, { name: metaName, error: message, status: "error", outcome: "failed", runId: identity.runId, journalPath: journalWriter?.path });
      }
      emit();
      if (!background) {
        const settled = await registered.result;
        const outcome = await registered.terminal;
        // Evidence I/O may outlast settlement: observe the registry only after it.
        const journal = journalWriter ? await loadWorkflowJournal(dirname(journalWriter.path), identity.runId).catch(() => undefined) : undefined;
        const entry = options.registry.get(identity.runId);
        const receipt = workflowReceipt(entry ?? { runId: identity.runId, kind: "workflow", sessionId, project, state: "terminal", observation: settled.details, outcome }, {
          integrity: journal?.integrity ?? "unknown",
          inspectable: Boolean(entry || journal),
        });
        return { ...settled, ...receipt };
      }
      return {
        ...workflowResult(
          `Workflow "${metaName}" queued as ${identity.runId}. Do independent local work first, or report the runId and proceed/end your turn without waiting; use external_runs when ready to inspect, wait, or cancel.`,
          { ...cloneSnapshot(snapshot), backgroundReceipt: true },
        ),
        ...workflowReceipt(options.registry.get(identity.runId)!, { inspectable: true }),
      };
      });
    },
    renderCall(args, theme, context) {
      let name = args.name || (args.scriptPath ? basename(args.scriptPath) : "Preparing workflow");
      let purpose = "";
      const state = context.state as { script?: string; meta?: { name: string; description: string } };
      if (typeof args.script === "string") {
        if (state.script !== args.script) {
          state.script = args.script;
          state.meta = undefined;
          try { state.meta = parseWorkflowScript(args.script).meta; } catch { /* Streamed arguments may be incomplete. */ }
        }
        if (state.meta) { name = state.meta.name; purpose = state.meta.description; }
      }
      return new Text([
        `${theme.bold("Workflow")} ${name}`,
        purpose ? `${theme.fg("muted", "Purpose")} ${purpose}` : "",
        `${theme.fg("muted", "Source")} ${args.scriptPath ? (context.expanded ? args.scriptPath : basename(args.scriptPath)) : args.name ?? "Ad-hoc workflow"}`,
        `${theme.fg("muted", "Workspace")} ${context.cwd}`,
        `${theme.fg("muted", "Mode")} ${args.background ? "Background" : "Foreground"}`,
        theme.fg("warning", "Host access · children may execute unsandboxed; inspect effective permissions"),
      ].filter(Boolean).join("\n"), 0, 0);
    },
    renderResult(result, { expanded }, theme, context) {
      // Pure function of the snapshot: the spinner frame is carried on the
      // snapshot itself and advanced by the runtime heartbeat in execute(), so
      // there is no UI-side timer to leak when a row is torn down or rendered in
      // a non-live context (e.g. HTML export).
      const details = result.details as WorkflowToolDetails;
      return renderWorkflowSnapshot(details, theme, details.frame ?? 0, expanded, Boolean((context.state as { meta?: unknown } | undefined)?.meta));
    },
  });
}

function agentRenderPriority(agent: WorkflowAgentSnapshot): number {
  if (agent.status === "error" || agent.status === "aborted") return 0;
  if (agent.status === "running") return 1;
  if (agent.status === "queued") return 2;
  return 3;
}

// Pick which agents to show when a phase exceeds `max` rows. Errors first, then
// running, then done (surface failures and active work over finished agents);
// within a tier keep the EARLIEST-started agents so the visible window reads
// #1..#max with `... N more` standing for the later, hidden ones. (A descending
// tie-break here would keep the highest indices and make the list look like it
// starts mid-way.) The final ascending sort restores numeric order across tiers.
function selectAgentsForRender(agents: WorkflowAgentSnapshot[], max = 6): WorkflowAgentSnapshot[] {
  return agents
    .map((agent, index) => ({ agent, index }))
    .sort((a, b) => agentRenderPriority(a.agent) - agentRenderPriority(b.agent) || a.index - b.index)
    .slice(0, max)
    .sort((a, b) => a.index - b.index)
    .map((item) => item.agent);
}

// Ordered list of phase groups: planned phases first, then entered runtime
// phases, then agent-only phases, then an `undefined` bucket for unphased
// agents. Planned phases are visible before their first agent starts; runtime
// phases are kept even before their first agent starts so live phase() updates
// stay visible. Layout inspired by Michaelliv/pi-dynamic-workflows.
function orderedPhases(details: WorkflowToolDetails): (string | undefined)[] {
  const seen = new Set<string>();
  const order: (string | undefined)[] = [];
  for (const planned of details.plannedPhases ?? []) {
    if (!seen.has(planned.title)) {
      seen.add(planned.title);
      order.push(planned.title);
    }
  }
  for (const phase of details.phases) {
    if (!seen.has(phase)) {
      seen.add(phase);
      order.push(phase);
    }
  }
  for (const agent of details.agents) {
    if (agent.phase && !seen.has(agent.phase)) {
      seen.add(agent.phase);
      order.push(agent.phase);
    }
  }
  if (details.agents.some((agent) => !agent.phase)) order.push(undefined);
  return order;
}

function isFailedWorkflowAgent(agent: WorkflowAgentSnapshot): boolean {
  return agent.status === "error" || agent.status === "aborted";
}

function workflowRunningCount(details: WorkflowToolDetails): number {
  return details.agents.filter((agent) => agent.status === "running").length;
}

function formatAgentCounts(done: number, active: number, queued: number, failed: number, total: number): string {
  return `${done} done · ${active} active · ${queued} queued · ${failed} failed / ${total}`;
}

function hiddenFailureCount(agents: WorkflowAgentSnapshot[], shown: WorkflowAgentSnapshot[]): number {
  const visible = new Set(shown);
  return agents.filter((agent) => !visible.has(agent) && isFailedWorkflowAgent(agent)).length;
}

function renderPhaseTree(container: Container, details: WorkflowToolDetails, theme: Theme, frame: number, expanded: boolean): void {
  const runningCount = workflowRunningCount(details);
  for (const phase of orderedPhases(details)) {
    const agents = details.agents.filter((agent) => agent.phase === phase);
    const pDone = agents.filter((agent) => isCompletedSubagentStatus(agent.status)).length;
    const pErr = agents.filter(isFailedWorkflowAgent).length;
    const pRun = agents.filter((agent) => agent.status === "running").length;
    const pQueued = agents.filter((agent) => agent.status === "queued").length;
    const isCurrent = phase !== undefined && details.currentPhase === phase;
    const reached = phase === undefined || details.phases.includes(phase);
    const workflowRunning = details.status === "running";
    const workflowFailed = details.status === "error" || details.status === "aborted";
    const phaseStatus = pErr > 0 || (workflowFailed && isCurrent && agents.length === 0)
      ? "failed"
      : pRun > 0 || pQueued > 0 || (workflowRunning && isCurrent)
        ? "running"
        : agents.length > 0 || reached
          ? "done"
          : "planned";
    const marker = phaseStatus === "failed" ? "✗" : phaseStatus === "done" ? "✓" : phaseStatus === "running" ? "▶" : "·";
    container.addChild(
      new Text(
        `  ${theme.fg(pErr ? "error" : "muted", `${marker} ${phase ?? "unphased"} ${phaseStatus} · ${formatAgentCounts(pDone, pRun, pQueued, pErr, agents.length)}`)}`,
        0,
        0,
      ),
    );
    const detail = details.plannedPhases?.find((planned) => planned.title === phase)?.detail;
    if (detail) container.addChild(new Text(`    ${theme.fg("muted", redactedText(detail))}`, 0, 0));
    const shown = selectAgentsForRender(agents);
    for (const agent of shown) {
      container.addChild(renderSubagentNode(agent, theme, frame, runningCount, "    ", Date.now(), expanded, false));
    }
    const hidden = agents.length - shown.length;
    if (hidden > 0) {
      const hiddenFailed = hiddenFailureCount(agents, shown);
      container.addChild(new Text(`    ${theme.fg("muted", `... ${hidden} more${hiddenFailed ? ` (${hiddenFailed} failed)` : ""}`)}`, 0, 0));
    }
  }
}

function renderFlatAgents(container: Container, details: WorkflowToolDetails, theme: Theme, frame: number, expanded: boolean): void {
  const runningCount = workflowRunningCount(details);
  const renderedAgents = selectAgentsForRender(details.agents);
  for (const agent of renderedAgents) {
    container.addChild(renderSubagentNode(agent, theme, frame, runningCount, "  ", Date.now(), expanded, false));
  }
  // selectAgentsForRender keeps the earliest agents, so the hidden ones are the
  // later indices — the "not shown" marker belongs after the visible rows (as in
  // renderPhaseTree), standing for what continues below.
  const hiddenAgents = details.agents.length - renderedAgents.length;
  if (hiddenAgents > 0) {
    const hiddenFailed = hiddenFailureCount(details.agents, renderedAgents);
    container.addChild(new Text(`  ${theme.fg("muted", `... ${hiddenAgents} agent(s) not shown${hiddenFailed ? ` (${hiddenFailed} failed)` : ""}`)}`, 0, 0));
  }
}

function renderWorkflowSnapshot(details: WorkflowToolDetails, theme: Theme, frame: number, expanded: boolean, purposeShown = false): Container {
  const container = new Container();
  const launch = details.launch as { description?: string } | undefined;
  if (!purposeShown && launch?.description) container.addChild(new Text(`${theme.fg("muted", "Purpose")} ${launch.description}`, 0, 0));
  const inspect = `${theme.fg("muted", "Run")} ${expanded ? details.runId : details.runId?.slice(-8)} · ${theme.fg("accent", "/external runs")} ${theme.fg("muted", "to inspect or follow")}`;
  if (details.backgroundReceipt) {
    container.addChild(new Text(`${theme.bold("Started in background")}\n${theme.fg("muted", "Launch receipt — not a live monitor")}\n${inspect}`, 0, 0));
    return container;
  }
  if (details.runId) container.addChild(new Text(inspect, 0, 0));
  if (!details.agents.length && details.status === "running") container.addChild(new Text("Preparing workflow · No assignments launched yet", 0, 0));
  const done = details.agents.filter((agent) => isCompletedSubagentStatus(agent.status)).length;
  const active = workflowRunningCount(details);
  const queued = details.agents.filter((agent) => agent.status === "queued").length;
  const failed = details.agents.filter(isFailedWorkflowAgent).length;
  const counts = formatAgentCounts(done, active, queued, failed, details.agents.length);
  const access = "";
  container.addChild(
    new Text(
      `${theme.bold(`Workflow(${details.name})`)} ${theme.fg("dim", `${normalizeRunStatus(details.status)} · ${access}${counts}`)}`,
      0,
      0,
    ),
  );

  // Phase-grouped tree when the workflow uses phase() (including before the first
  // agent in a phase starts); otherwise keep the flat list.
  if ((details.plannedPhases?.length ?? 0) > 0 || details.phases.length > 0 || details.agents.some((agent) => agent.phase)) {
    renderPhaseTree(container, details, theme, frame, expanded);
  } else {
    renderFlatAgents(container, details, theme, frame, expanded);
  }

  for (const line of details.logs.slice(-3)) {
    container.addChild(new Text(`  ${theme.fg("muted", line)}`, 0, 0));
  }

  if (details.error) {
    container.addChild(new Text(`  ${theme.fg("error", details.error)}`, 0, 0));
  }

  if (expanded && details.status !== "running") {
    if (details.result !== undefined) {
      const isTextAnswer = typeof details.result === "string";
      const output = isTextAnswer ? details.result as string : JSON.stringify(details.result, null, 2);
      const preview = output.length > 4_000 ? `${output.slice(0, 4_000)}\n… ${output.length - 4_000} more characters` : output;
      container.addChild(new Text(`  ${theme.bold("Final output")}`, 0, 0));
      // A text answer renders as Markdown (see subagent-render.ts's shared
      // renderOutputText); a structured (object/array/etc) result stays
      // formatted data, never Markdown-interpreted prose, per this issue's
      // "render structured workflow results as formatted data without
      // inventing a prose answer" contract.
      container.addChild(isTextAnswer ? renderOutputText(preview, 2) : new Text(preview.split("\n").map((line) => `  ${line}`).join("\n"), 0, 0));
    }
    if (details.runId) {
      container.addChild(new Text(`  ${theme.fg("dim", `Workflow evidence ${details.runId}`)}`, 0, 0));
      container.addChild(new Text(`  ${theme.fg("dim", `Run ${details.runId} · /external runs for all children, full paged output, diagnostics, and cancellation`)}`, 0, 0));
    }
    if (details.journalPath) {
      container.addChild(new Text(`  ${theme.fg("dim", `Journal ${details.journalPath}`)}`, 0, 0));
    }
  }

  return container;
}
