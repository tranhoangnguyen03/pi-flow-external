import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  assistantOutput,
  createProgressEmitter,
  formatInterruptedOutputPreview,
  textResult,
  type AgentToolResult,
} from "./progress.ts";
import type { PermissionTier, SubagentProfile, SubagentUsage, ThinkingLevel } from "../types.ts";
import { selectorHarness } from "../profiles.ts";
import { buildPermissionArgs } from "./permissions.ts";
import { runCliProcess } from "./cli-process.ts";
import { resolveCliChildAccount, verifyCliChildAccount } from "./cli-account.ts";

const CODEX_COMMAND = "codex";

export interface CodexTokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
}

export interface CodexModelPrice {
  /** USD per one million non-cached input tokens. */
  input: number;
  /** USD per one million cached input tokens. */
  cachedInput: number;
  /** USD per one million output tokens. */
  output: number;
}

export const CODEX_MODEL_PRICES_USD_PER_MILLION: Record<string, CodexModelPrice> = {
  "gpt-6.2-astra": { input: 8, cachedInput: 0.4, output: 40 },
  "gpt-6.2-sol": { input: 2, cachedInput: 0.1, output: 10 },
  "gpt-6.1-sol": { input: 2, cachedInput: 0.1, output: 10 },
  "gpt-6.1-terra": { input: 1, cachedInput: 0.05, output: 5 },
  "gpt-6-astra": { input: 10, cachedInput: 1, output: 50 },
  "gpt-6-sol": { input: 2, cachedInput: 0.2, output: 10 },
  "gpt-6-luna": { input: 0.1, cachedInput: 0.01, output: 0.5 },
  "gpt-5.6-sol": { input: 5, cachedInput: 0.5, output: 30 },
  "gpt-5.6-terra": { input: 2, cachedInput: 0.2, output: 12 },
  "gpt-5.6-luna": { input: 0.2, cachedInput: 0.02, output: 1.2 },
  "gpt-5.4": { input: 2.5, cachedInput: 0.25, output: 15 },
  "gpt-5.4-mini": { input: 0.75, cachedInput: 0.075, output: 4.5 },
  "gpt-5.4-nano": { input: 0.2, cachedInput: 0.02, output: 1.25 },
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function buildConfigOverrideArg(key: string, rawValue: string): string {
  return `${key}=${JSON.stringify(rawValue)}`;
}

export function normalizeCodexPriceModel(model: string | undefined): string | undefined {
  const normalized = model?.trim();
  if (!normalized) {
    return undefined;
  }
  const slash = normalized.lastIndexOf("/");
  return slash === -1 ? normalized : normalized.slice(slash + 1);
}

export function estimateCodexCostUsd(model: string | undefined, usage: CodexTokenUsage): number | undefined {
  const priceModel = normalizeCodexPriceModel(model);
  const price = priceModel ? CODEX_MODEL_PRICES_USD_PER_MILLION[priceModel] : undefined;
  if (!price) {
    return undefined;
  }
  const cachedInputTokens = Math.max(0, usage.cachedInputTokens);
  const uncachedInputTokens = Math.max(0, usage.inputTokens - cachedInputTokens);
  const outputTokens = Math.max(0, usage.outputTokens);
  return (
    (uncachedInputTokens * price.input) +
    (cachedInputTokens * price.cachedInput) +
    (outputTokens * price.output)
  ) / 1_000_000;
}

export function codexUsageToSubagentUsage(model: string | undefined, usage: CodexTokenUsage): SubagentUsage {
  const cachedInputTokens = Math.max(0, usage.cachedInputTokens);
  const uncachedInputTokens = Math.max(0, usage.inputTokens - cachedInputTokens);
  const cost = estimateCodexCostUsd(model, usage);
  const promptTokens = uncachedInputTokens + cachedInputTokens;
  return {
    input: uncachedInputTokens,
    output: Math.max(0, usage.outputTokens),
    cacheRead: cachedInputTokens,
    cacheWrite: 0,
    cost: cost ?? 0,
    costKnown: cost !== undefined,
    costEstimated: cost !== undefined,
    latestCacheHitRate: promptTokens > 0 ? (cachedInputTokens / promptTokens) * 100 : undefined,
  };
}

export function buildCodexArgs({
  prompt,
  profile,
  thinkingLevel,
  outputSchemaPath,
  permission = "danger",
  resumeSessionId,
}: {
  prompt: string;
  profile: SubagentProfile;
  thinkingLevel: ThinkingLevel | undefined;
  outputSchemaPath?: string;
  permission?: PermissionTier;
  resumeSessionId?: string;
}): string[] {
  const args = resumeSessionId
    ? ["exec", ...buildPermissionArgs(permission, "codex"), "resume", resumeSessionId, "--json", "--skip-git-repo-check"]
    : ["exec", "--json", "--skip-git-repo-check", ...buildPermissionArgs(permission, "codex")];
  if (profile.systemPrompt) {
    args.push("-c", buildConfigOverrideArg("developer_instructions", profile.systemPrompt));
  }
  if (profile.model) {
    args.push("--model", profile.model);
  }
  if (thinkingLevel) {
    args.push("-c", buildConfigOverrideArg("model_reasoning_effort", thinkingLevel));
  }
  if (outputSchemaPath) {
    args.push("--output-schema", outputSchemaPath);
  }
  // Use stdin for the task prompt: prompts can be large and may begin with
  // '-' (bullet lists), both of which are fragile as argv values.
  void prompt;
  args.push("--", "-");
  return args;
}

export function parseCodexJsonLine(line: string): Record<string, unknown> | undefined {
  const trimmed = line.trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(trimmed);
    return asRecord(parsed);
  } catch {
    return undefined;
  }
}

function parseUsageRecord(value: unknown): CodexTokenUsage | undefined {
  const usage = asRecord(value);
  if (!usage) {
    return undefined;
  }
  const inputTokens = asFiniteNumber(usage.input_tokens);
  const cachedInputTokens = asFiniteNumber(usage.cached_input_tokens ?? 0);
  const outputTokens = asFiniteNumber(usage.output_tokens);
  const reasoningOutputTokens = asFiniteNumber(usage.reasoning_output_tokens ?? 0);
  if (inputTokens === undefined || cachedInputTokens === undefined || outputTokens === undefined || reasoningOutputTokens === undefined) {
    return undefined;
  }
  return { inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens };
}

export function extractCodexUsage(event: Record<string, unknown>): CodexTokenUsage | undefined {
  if (event.type === "turn.completed") {
    return parseUsageRecord(event.usage);
  }
  if (event.type !== "event_msg") {
    return undefined;
  }
  const payload = asRecord(event.payload);
  if (!payload || payload.type !== "token_count") {
    return undefined;
  }
  const info = asRecord(payload.info);
  return info ? parseUsageRecord(info.last_token_usage) : undefined;
}

export function extractCodexSessionId(event: Record<string, unknown>): string | undefined {
  if (event.type !== "thread.started") {
    return undefined;
  }
  return typeof event.thread_id === "string" && event.thread_id ? event.thread_id : undefined;
}

function textFromCodexValue(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    const parts = value.map(textFromCodexValue).filter((part): part is string => part !== undefined);
    return parts.length > 0 ? parts.join("") : undefined;
  }
  const record = asRecord(value);
  if (!record) {
    return undefined;
  }
  if (typeof record.text === "string") {
    return record.text;
  }
  if (typeof record.message === "string") {
    return record.message;
  }
  if (record.type === "text" && typeof record.content === "string") {
    return record.content;
  }
  return undefined;
}

function structuredTextFromCodexValue(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function extractCodexFinalText(event: Record<string, unknown>): string | undefined {
  const item = asRecord(event.item);
  if (event.type !== "item.completed" || !item || item.type !== "agent_message") {
    return undefined;
  }
  return (
    textFromCodexValue(item.text) ??
    textFromCodexValue(item.message) ??
    textFromCodexValue(item.content) ??
    structuredTextFromCodexValue(item.structured_content) ??
    ""
  );
}

export function extractCodexError(event: Record<string, unknown>): string | undefined {
  if (event.type === "turn.failed") {
    const error = asRecord(event.error);
    return `Codex failed: ${typeof error?.message === "string" ? error.message : "turn failed"}`;
  }
  if (event.type === "error") {
    return `Codex error: ${typeof event.message === "string" ? event.message : "unknown error"}`;
  }
  return undefined;
}

function getPreviewFromRecord(record: Record<string, unknown>): string {
  const candidates = [
    record.command,
    record.cmd,
    record.path,
    record.pattern,
    record.query,
    record.text,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.replace(/\s+/g, " ").trim();
    }
  }
  const input = asRecord(record.input) ?? asRecord(record.arguments) ?? asRecord(record.args);
  return input ? getPreviewFromRecord(input) : "";
}

export function codexActivityFromEvent(event: Record<string, unknown>): string | undefined {
  const item = asRecord(event.item);
  if ((event.type === "item.started" || event.type === "item.completed") && item && item.type !== "agent_message") {
    const itemType = typeof item.type === "string" ? item.type : "item";
    const preview = getPreviewFromRecord(item);
    return `${itemType}${preview ? ` ${preview}` : ""}`;
  }
  const error = extractCodexError(event);
  return error ? error : undefined;
}

function emptyUsage(model: string | undefined): SubagentUsage {
  return codexUsageToSubagentUsage(model, {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
  });
}

async function createOutputSchemaFile(schema: unknown): Promise<{ path: string; cleanup: () => Promise<void> } | undefined> {
  if (schema === undefined || schema === null) {
    return undefined;
  }
  const dir = await mkdtemp(join(tmpdir(), "pi-subagents-codex-schema-"));
  const schemaPath = join(dir, "schema.json");
  await writeFile(schemaPath, JSON.stringify(schema), "utf8");
  return {
    path: schemaPath,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export async function spawnCodexSubagent(params: {
  toolCallId: string;
  description: string;
  prompt: string;
  profile: SubagentProfile;
  thinkingLevel: ThinkingLevel | undefined;
  ctx: ExtensionContext;
  signal: AbortSignal | undefined;
  progressEnabled: boolean;
  onProgress: ((result: AgentToolResult) => void) | undefined;
  onUsage: (usage: SubagentUsage) => void;
  onBackendEvent?: (event: unknown) => void;
  onProcessStart?: (pid: number | undefined) => void;
  appendInstructions?: string;
  outputSchema?: unknown;
  permission?: PermissionTier;
  resumeSessionId?: string;
  executionStartedAt?: number;
}): Promise<AgentToolResult> {
  const subagentType = params.profile.name;
  const taskPrompt = params.appendInstructions ? `${params.prompt}\n\n${params.appendInstructions}` : params.prompt;
  const emitter = createProgressEmitter({
    toolCallId: params.toolCallId,
    description: params.description,
    subagentType,
    backend: params.profile.backend,
    harness: selectorHarness(params.profile),
    enabled: params.progressEnabled,
    onProgress: params.onProgress,
    executionStartedAt: params.executionStartedAt,
  });
  const progress = emitter.progress;
  let latestUsage = emptyUsage(params.profile.model);
  let resultText = "";
  const assistantMessages: Array<{ id?: string; text: string }> = [];
  let sessionId: string | undefined;
  let sawTerminalEvent = false;
  let terminalSucceeded = false;
  let eventError: string | undefined;
  let diagnosticError: string | undefined;
  let protocolError: string | undefined;
  let schemaFile: Awaited<ReturnType<typeof createOutputSchemaFile>> = undefined;

  const handleEvent = (event: Record<string, unknown>) => {
    try {
      params.onBackendEvent?.(event);
    } catch {
      // Observation hooks must not change the backend result.
    }
    if (sawTerminalEvent) {
      protocolError ??= "codex emitted an event after its terminal event";
      return;
    }
    const isTerminal = event.type === "turn.completed" || event.type === "turn.failed";
    if (isTerminal) {
      sawTerminalEvent = true;
      terminalSucceeded = event.type === "turn.completed";
    }
    const eventSessionId = extractCodexSessionId(event);
    if (eventSessionId) {
      sessionId = eventSessionId;
    }
    const activity = codexActivityFromEvent(event);
    if (activity) {
      emitter.addActivity(activity);
      emitter.emitSoon();
    }
    const usage = extractCodexUsage(event);
    if (usage) {
      latestUsage = codexUsageToSubagentUsage(params.profile.model, usage);
      if (progress) {
        progress.usage = latestUsage;
      }
      params.onUsage(latestUsage);
      emitter.emitSoon();
    }
    const text = extractCodexFinalText(event);
    if (text !== undefined) {
      resultText = text;
      const item = asRecord(event.item);
      if (text.trim()) assistantMessages.push({ ...(typeof item?.id === "string" ? { id: item.id } : {}), text });
      if (text.trim()) {
        emitter.addActivity(text.split("\n").find((line) => line.trim()) ?? text);
        emitter.emitSoon();
      }
    }
    if (event.type === "turn.failed") {
      eventError ??= extractCodexError(event);
    } else if (event.type === "error") {
      diagnosticError ??= extractCodexError(event);
    }
  };

  try {
    if (params.signal?.aborted) {
      throw new Error("Subagent aborted before prompt start");
    }

    schemaFile = await createOutputSchemaFile(params.outputSchema);
    if (params.signal?.aborted) {
      throw new Error("Subagent aborted before prompt start");
    }
    const args = buildCodexArgs({
      prompt: taskPrompt,
      profile: params.profile,
      thinkingLevel: params.thinkingLevel,
      outputSchemaPath: schemaFile?.path,
      permission: params.permission,
      resumeSessionId: params.resumeSessionId,
    });

    const childAccount = resolveCliChildAccount("codex");
    await verifyCliChildAccount("codex", childAccount, params.ctx.cwd, params.signal);
    emitter.emit();
    emitter.startHeartbeat();
    const closeResult = await runCliProcess({
      label: "codex",
      command: CODEX_COMMAND,
      args,
      env: childAccount.env,
      cwd: params.ctx.cwd,
      stdin: taskPrompt,
      signal: params.signal,
      onSpawn: (pid) => {
        if (progress) progress.processStartedAt = Date.now();
        params.onProcessStart?.(pid);
      },
      onLine: (line) => {
        const event = parseCodexJsonLine(line);
        if (event) handleEvent(event);
      },
    });

    if (protocolError) {
      throw new Error(protocolError);
    }
    if (eventError) {
      throw new Error(eventError);
    }
    if (closeResult.code !== 0) {
      const stderr = closeResult.stderr.trim();
      const diagnostic = diagnosticError ? `: ${diagnosticError}` : "";
      throw new Error(`codex exited with code ${closeResult.code}${closeResult.signal ? ` (signal ${closeResult.signal})` : ""}${stderr ? `: ${stderr}` : diagnostic}`);
    }
    if (!sawTerminalEvent) {
      throw new Error(diagnosticError ?? "codex exited without a terminal JSON event");
    }
    if (!terminalSucceeded) {
      throw new Error("codex terminal event did not affirm success");
    }
    if (!resultText.trim()) {
      throw new Error("codex reported completion without a final result");
    }

    params.onUsage(latestUsage);
    const result = resultText.trim();
    const output = assistantOutput(assistantMessages, "final", result);
    if (progress) {
      progress.status = "done";
      progress.result = result;
      progress.usage = latestUsage;
      progress.assistantOutput = output;
      progress.endedAt = Date.now();
    }
    return textResult(`Subagent "${params.description}" (${subagentType}) completed:\n\n${result}`, {
      description: params.description,
      subagentType,
      backend: params.profile.backend,
      harness: selectorHarness(params.profile),
      status: "done",
      result,
      usage: latestUsage,
      assistantOutput: output,
      ...(sessionId ? { sessionId } : {}),
      ...(progress ? { progress } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = params.signal?.aborted ? "aborted" : "error";
    const output = assistantOutput(assistantMessages, "interrupted", resultText);
    params.onUsage(latestUsage);
    if (progress) {
      progress.status = status;
      progress.error = message;
      progress.usage = latestUsage;
      progress.assistantOutput = output;
      progress.endedAt = Date.now();
    }
    const verb = status === "aborted" ? "aborted" : "failed";
    const preview = formatInterruptedOutputPreview(output);
    return textResult(`Subagent "${params.description}" (${subagentType}) ${verb}: ${message}${preview}`, {
      description: params.description,
      subagentType,
      backend: params.profile.backend,
      harness: selectorHarness(params.profile),
      status,
      error: message,
      usage: latestUsage,
      assistantOutput: output,
      ...(sessionId ? { sessionId } : {}),
      ...(progress ? { progress } : {}),
    });
  } finally {
    emitter.stop();
    await schemaFile?.cleanup().catch(() => undefined);
  }
}
