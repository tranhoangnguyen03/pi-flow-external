import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  InMemoryCredentialStore,
  InMemoryModelsStore,
} from "@earendil-works/pi-ai";
import {
  getAgentDir,
  ModelRegistry,
  ModelRuntime,
  type ExtensionAPI,
  type ExtensionContext,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Check as checkSchema, Errors as schemaErrors } from "typebox/value";
import { envelope, redactedText } from "../contract/envelope.ts";
import { PUBLIC_TOOL_NAMES } from "../contract/help.ts";
import { EXTERNAL_FLOW_CHILD_ENV } from "../core/cli-process.ts";
import { drainChildTrees } from "../core/process-tree.ts";
import { createFlowExtension } from "../pi-subagent.ts";
import { EXTERNAL_DELEGATE_TOOL, EXTERNAL_WORKFLOW_TOOL } from "../tool-names.ts";
import type { FlowExtensionOptions, SubagentToolDetails, WorkflowToolDetails } from "../types.ts";

export const EXTERNAL_FLOW_DIR_ENV = "EXTERNAL_FLOW_DIR";
export const EXTERNAL_FLOW_CWD_ENV = "EXTERNAL_FLOW_CWD";
export const EXTERNAL_FLOW_TRUST_PROJECT_ENV = "EXTERNAL_FLOW_TRUST_PROJECT";

const PUBLIC_TOOL_SET: ReadonlySet<string> = new Set(PUBLIC_TOOL_NAMES);
const DELEGATION_TOOL_SET: ReadonlySet<string> = new Set([EXTERNAL_DELEGATE_TOOL, EXTERNAL_WORKFLOW_TOOL]);

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolCallResult {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError: boolean;
  /** When set, the MCP JSON-RPC transport emits a protocol error with this code instead of a tool result. */
  rpcErrorCode?: number;
}

export interface CreateMcpHostOptions {
  /** Workspace directory for tool execution. Defaults to EXTERNAL_FLOW_CWD or process.cwd(). */
  cwd?: string;
  /** Override the shared agent/config directory (sets PI_CODING_AGENT_DIR if provided). */
  agentDir?: string;
  /** Whether project-local .pi settings/workflows are trusted. Defaults to EXTERNAL_FLOW_TRUST_PROJECT === "1". */
  trustProject?: boolean;
  /** Stable session ID for external_runs scoping. Defaults to a per-process UUID. */
  sessionId?: string;
  /** Explicit override for recursive child-process detection. Defaults to EXTERNAL_FLOW_CHILD === "1". */
  childProcess?: boolean;
  /** Options forwarded to createFlowExtension(). */
  extensionOptions?: FlowExtensionOptions;
}

export interface McpProgressUpdate {
  progress: number;
  total?: number;
  message: string;
}

export interface McpFlowHost {
  readonly sessionId: string;
  readonly agentDir: string;
  readonly cwd: string;
  readonly isChildProcess: boolean;
  listTools(): McpToolDescriptor[];
  callTool(
    name: string,
    args?: Record<string, unknown>,
    signal?: AbortSignal,
    onProgress?: (update: McpProgressUpdate) => void,
  ): Promise<McpToolCallResult>;
  shutdown(): Promise<void>;
}

function isTerminalStatus(status: string | undefined): boolean {
  return status === "done" || status === "error" || status === "aborted";
}

function formatElapsedSeconds(startedAt?: number): string | undefined {
  if (startedAt === undefined) return undefined;
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  return `${seconds}s`;
}

function formatUsdCost(cost: number): string {
  return `$${cost >= 0.01 ? cost.toFixed(2) : cost.toFixed(4)}`;
}

function formatToolProgressMessage(toolName: string, update: unknown): string | undefined {
  const details = (update as { details?: unknown } | undefined)?.details;
  if (!details || typeof details !== "object") return undefined;

  if (toolName === EXTERNAL_WORKFLOW_TOOL) {
    const wf = details as Partial<WorkflowToolDetails>;
    const agents = Array.isArray(wf.agents) ? wf.agents : [];
    const settled = agents.filter((a) => isTerminalStatus(a.status)).length;
    const running = agents.filter((a) => a.status === "running");
    const queued = agents.filter((a) => a.status === "queued");

    let phasePrefix = wf.name ? `[${wf.name}]` : "[workflow]";
    if (wf.currentPhase) {
      const planned = wf.plannedPhases ?? [];
      const phaseIdx = planned.findIndex((p) => p.title === wf.currentPhase);
      phasePrefix = phaseIdx >= 0
        ? `[Phase ${phaseIdx + 1}/${planned.length}: ${wf.currentPhase}]`
        : `[Phase: ${wf.currentPhase}]`;
    }

    const parts: string[] = [];
    if (agents.length > 0) {
      parts.push(`${settled}/${agents.length} done`);
    }
    if (running.length > 0) {
      const modePrefix = running.length > 1 ? "∥ " : "";
      const shown = running.slice(0, 3).map((a) => {
        const elapsed = formatElapsedSeconds(a.startedAt);
        const info = elapsed ? `${a.label}, ${elapsed}` : a.label;
        return `${a.subagentType ?? a.harness ?? "agent"} (${info})`;
      });
      const extra = running.length > 3 ? ` +${running.length - 3}` : "";
      parts.push(`${modePrefix}running: ${shown.join(", ")}${extra}`);
    } else if (queued.length > 0) {
      parts.push(`${queued.length} queued`);
    }

    let totalCost = 0;
    let hasKnownCost = false;
    for (const a of agents) {
      if (a.usage?.costKnown && a.usage.cost > 0) {
        totalCost += a.usage.cost;
        hasKnownCost = true;
      }
    }
    if (hasKnownCost) {
      parts.push(formatUsdCost(totalCost));
    }

    return parts.length > 0 ? `${phasePrefix} ${parts.join(" · ")}` : `${phasePrefix} running`;
  }

  if (toolName === EXTERNAL_DELEGATE_TOOL) {
    const sub = details as Partial<SubagentToolDetails>;
    const node = sub.progress;
    const profile = node?.subagentType ?? sub.subagentType ?? "agent";
    const status = node?.status ?? sub.status ?? "running";
    const perm = node?.permission ?? sub.permission;
    const tierTag = perm ? ` · ${perm}` : "";
    const elapsed = !isTerminalStatus(status) ? formatElapsedSeconds(node?.startedAt) : undefined;
    const elapsedTag = elapsed ? ` · ${elapsed}` : "";
    const latestActivity = node?.activity?.length ? node.activity[node.activity.length - 1] : undefined;
    const detail = latestActivity ? ` — ${latestActivity}` : "";
    return `[${profile}${tierTag}${elapsedTag}] ${status}${detail}`;
  }

  return undefined;
}

type EventHandler = (event: unknown, ctx: ExtensionContext) => unknown;

function toJsonSchema(schema: unknown): Record<string, unknown> {
  const plain = JSON.parse(JSON.stringify(schema ?? { type: "object", properties: {} })) as Record<string, unknown>;
  if (plain && typeof plain === "object" && !Array.isArray(plain)) {
    if (!plain.type) plain.type = "object";
    return plain;
  }
  return { type: "object", properties: {} };
}

function normalizeTextContent(content: unknown): Array<{ type: "text"; text: string }> {
  if (!Array.isArray(content)) return [{ type: "text", text: "" }];
  const textBlocks: Array<{ type: "text"; text: string }> = [];
  for (const item of content) {
    if (item && typeof item === "object" && (item as { type?: unknown }).type === "text" && typeof (item as { text?: unknown }).text === "string") {
      textBlocks.push({ type: "text", text: (item as { text: string }).text });
    }
  }
  return textBlocks.length > 0 ? textBlocks : [{ type: "text", text: "" }];
}

function blockedChildResult(tool: string): McpToolCallResult {
  const message = `Recursive delegation is disabled inside an ${EXTERNAL_DELEGATE_TOOL}/${EXTERNAL_WORKFLOW_TOOL} child process (${EXTERNAL_FLOW_CHILD_ENV}=1).`;
  const action = tool === EXTERNAL_DELEGATE_TOOL ? "delegate" : "run";
  const structuredContent = envelope({
    tool,
    action,
    data: { run: null },
    error: { code: "request_invalid", message },
  });
  return {
    content: [{ type: "text", text: message }],
    structuredContent,
    isError: true,
  };
}

function protocolErrorResult(code: number, message: string): McpToolCallResult {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
    rpcErrorCode: code,
  };
}

function formatSchemaValidationError(toolName: string, schema: unknown, value: unknown): string {
  const issues: string[] = [];
  for (const err of schemaErrors(schema as never, value)) {
    const path = err.instancePath ? err.instancePath.replace(/^\//, "").replace(/\//g, ".") : "(root)";
    issues.push(`${path}: ${err.message}`);
    if (issues.length >= 5) break;
  }
  return issues.length > 0
    ? `Invalid arguments for tool "${toolName}": ${issues.join("; ")}`
    : `Invalid arguments for tool "${toolName}"`;
}

/**
 * Builds a ModelRuntime without creating auth.json or models-store.json when
 * they do not already exist on disk ("Reads never create files").
 */
async function createReadOnlyModelRuntime(agentDir: string): Promise<{
  runtime: ModelRuntime;
  hasAuthFile: boolean;
  hasModelsFile: boolean;
  hasModelsStoreFile: boolean;
}> {
  const authPath = join(agentDir, "auth.json");
  const modelsPath = join(agentDir, "models.json");
  const modelsStorePath = join(agentDir, "models-store.json");
  const hasAuthFile = existsSync(authPath);
  const hasModelsFile = existsSync(modelsPath);
  const hasModelsStoreFile = existsSync(modelsStorePath);
  const runtime = await ModelRuntime.create({
    ...(hasAuthFile ? { authPath } : { credentials: new InMemoryCredentialStore() }),
    modelsPath: hasModelsFile || hasModelsStoreFile ? modelsPath : null,
    ...(hasModelsStoreFile ? { modelsStorePath } : { modelsStore: new InMemoryModelsStore() }),
  });
  return { runtime, hasAuthFile, hasModelsFile, hasModelsStoreFile };
}

/**
 * Mounts pi-flow-external's shared engine behind a headless host adapter
 * suitable for Antigravity's stdio MCP server. Supports both external CLI
 * harnesses (claude, codex, agy) and in-process pi-* harnesses via Pi's
 * ModelRuntime/ModelRegistry against the shared agent directory.
 */
export async function createMcpHost(options: CreateMcpHostOptions = {}): Promise<McpFlowHost> {
  const configuredAgentDir = options.agentDir ?? process.env[EXTERNAL_FLOW_DIR_ENV];
  if (configuredAgentDir) {
    process.env.PI_CODING_AGENT_DIR = configuredAgentDir;
  }

  const agentDir = getAgentDir();
  const cwd = resolve(options.cwd ?? process.env[EXTERNAL_FLOW_CWD_ENV] ?? process.cwd());
  const sessionId = options.sessionId ?? `mcp_${randomUUID()}`;
  const trustProject = options.trustProject ?? process.env[EXTERNAL_FLOW_TRUST_PROJECT_ENV] === "1";
  const isChildProcess = options.childProcess ?? process.env[EXTERNAL_FLOW_CHILD_ENV] === "1";

  let runtimeState = await createReadOnlyModelRuntime(agentDir);
  let modelRegistry = new ModelRegistry(runtimeState.runtime);

  const refreshModelRegistry = async () => {
    const authExists = existsSync(join(agentDir, "auth.json"));
    const modelsExists = existsSync(join(agentDir, "models.json"));
    const modelsStoreExists = existsSync(join(agentDir, "models-store.json"));
    if (
      authExists !== runtimeState.hasAuthFile ||
      modelsExists !== runtimeState.hasModelsFile ||
      modelsStoreExists !== runtimeState.hasModelsStoreFile
    ) {
      runtimeState = await createReadOnlyModelRuntime(agentDir);
      modelRegistry = new ModelRegistry(runtimeState.runtime);
      return;
    }
    if (authExists || modelsExists || modelsStoreExists) {
      await modelRegistry.refresh({ allowNetwork: false });
    }
  };

  const tools = new Map<string, ToolDefinition>();
  const flags = new Map<string, string | boolean>();
  const handlers = new Map<string, EventHandler[]>();

  const api = {
    registerFlag(name: string, def: { default?: string | boolean }) {
      flags.set(name, def.default ?? "");
    },
    getFlag(name: string) {
      return flags.get(name);
    },
    registerTool(tool: ToolDefinition) {
      tools.set(tool.name, tool);
    },
    registerCommand() {
      // Interactive Pi slash commands are not exposed in headless MCP mode.
    },
    on(event: string, handler: EventHandler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
    getThinkingLevel() {
      return "off";
    },
    getAllTools() {
      return [...tools.values()].map((tool) => ({ name: tool.name }));
    },
    getActiveTools() {
      return [...tools.keys()];
    },
    setActiveTools() {
      // No-op in headless MCP mode.
    },
    sendMessage() {
      // MCP is request/response; background wakes are collected via external_runs.
    },
    appendEntry() {
      // No Pi session journal to append to.
    },
  } as unknown as ExtensionAPI;

  const sessionDir = join(agentDir, "sessions", "mcp");
  const ctx = {
    cwd,
    hasUI: false,
    isProjectTrusted: () => trustProject,
    get modelRegistry() {
      return modelRegistry;
    },
    model: undefined,
    sessionManager: {
      getSessionId: () => sessionId,
      getSessionDir: () => sessionDir,
      isPersisted: () => true,
    },
    ui: {
      setStatus() {},
      notify() {},
      getAllThemes: () => [],
      confirm: async () => false,
    },
  } as unknown as ExtensionContext;

  const extension = createFlowExtension({
    backgroundWake: false,
    hostMode: "mcp",
    ...options.extensionOptions,
  });
  extension(api);

  for (const handler of handlers.get("session_start") ?? []) {
    await handler({}, ctx);
  }

  let closed = false;
  let callCounter = 0;

  return {
    sessionId,
    agentDir,
    cwd,
    isChildProcess,

    listTools(): McpToolDescriptor[] {
      const result: McpToolDescriptor[] = [];
      for (const name of PUBLIC_TOOL_NAMES) {
        if (isChildProcess && DELEGATION_TOOL_SET.has(name)) continue;
        const tool = tools.get(name);
        if (!tool) continue;
        result.push({
          name: tool.name,
          description: tool.description,
          inputSchema: toJsonSchema(tool.parameters),
        });
      }
      return result;
    },

    async callTool(
      name: string,
      args?: Record<string, unknown>,
      signal?: AbortSignal,
      onProgress?: (update: McpProgressUpdate) => void,
    ): Promise<McpToolCallResult> {
      if (!PUBLIC_TOOL_SET.has(name)) {
        return protocolErrorResult(-32602, `Unknown tool "${name}". Available tools: ${PUBLIC_TOOL_NAMES.join(", ")}.`);
      }
      const tool = tools.get(name);
      if (!tool) {
        return protocolErrorResult(-32602, `Unknown tool "${name}". Available tools: ${PUBLIC_TOOL_NAMES.join(", ")}.`);
      }
      if (isChildProcess && DELEGATION_TOOL_SET.has(name)) {
        return blockedChildResult(name);
      }

      const rawArgs = structuredClone(args ?? {});
      if (!checkSchema(tool.parameters as never, rawArgs)) {
        return protocolErrorResult(-32602, formatSchemaValidationError(tool.name, tool.parameters, rawArgs));
      }

      if (signal?.aborted) {
        return { content: [{ type: "text", text: "Cancelled before launch" }], isError: true };
      }

      if (DELEGATION_TOOL_SET.has(name)) {
        await refreshModelRegistry();
        if (signal?.aborted) {
          return { content: [{ type: "text", text: "Cancelled before launch" }], isError: true };
        }
      }

      const toolCallId = `mcp_call_${++callCounter}`;
      let lastProgressMessage = "";
      let progressSeq = 0;
      const handleUpdate = onProgress
        ? (update: unknown) => {
            if (signal?.aborted) return;
            const rawMessage = formatToolProgressMessage(name, update);
            if (!rawMessage) return;
            const message = redactedText(rawMessage);
            if (message === lastProgressMessage) return;
            lastProgressMessage = message;
            onProgress({ progress: ++progressSeq, message });
          }
        : undefined;
      try {
        const raw = await tool.execute(
          toolCallId,
          rawArgs as never,
          signal,
          handleUpdate as Parameters<ToolDefinition["execute"]>[3],
          ctx as Parameters<ToolDefinition["execute"]>[4],
        ) as {
          content?: unknown;
          structuredContent?: Record<string, unknown>;
          isError?: boolean;
        };
        const content = normalizeTextContent(raw?.content);
        const structuredContent = raw?.structuredContent;
        const isError = typeof raw?.isError === "boolean"
          ? raw.isError
          : structuredContent?.ok === false;
        return {
          content,
          ...(structuredContent !== undefined ? { structuredContent } : {}),
          isError,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          content: [{ type: "text", text: message }],
          isError: true,
        };
      }
    },

    async shutdown(): Promise<void> {
      if (closed) return;
      closed = true;
      try {
        for (const handler of handlers.get("session_shutdown") ?? []) {
          await handler({}, ctx);
        }
      } finally {
        drainChildTrees();
      }
    },
  };
}
