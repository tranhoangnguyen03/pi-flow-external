import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import type { McpFlowHost } from "./host.ts";

// 2025-06-18 and 2024-11-05 do not require JSON-RPC batching.
const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-06-18", "2024-11-05"]);
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";

export const MCP_SERVER_INSTRUCTIONS = [
  "agy-external-flow delegates tasks to external CLIs (agy, claude, codex) and registered in-process pi-* harnesses.",
  "",
  "Tools:",
  "- external_delegate({ description, prompt, role, harness?, permission?, background?, resume? }): single bounded task.",
  "- external_workflow({ script | name | scriptPath, args?, background? }): multi-step JS orchestration.",
  "- external_runs({ action: 'list' | 'inspect' | 'wait' | 'cancel', ... }): inspect or collect runs.",
  "- external_help({ topic: 'usage' | 'roles' | 'permissions' | 'workflow' | 'contracts' | 'capabilities', harness?, tool? }): live config & docs.",
  "",
  "Workflow quick-start (trusted JS; no imports, fs, Date, or Math.random):",
  "  export const meta = { apiVersion: 1, name: 'short_name', description: '...', phases: [{ title: 'Plan', detail: '...' }] };",
  "  phase('Plan');",
  "  const [a, b] = await parallel([",
  "    () => agent('Prompt...', { description: 'Task A', role: 'worker', harness: 'codex', permission: 'readonly' }),",
  "    () => agent('Prompt...', { description: 'Task B', role: 'reviewer', harness: 'claude', permission: 'readonly', schema: { type: 'object', properties: { verdict: { type: 'string' } }, required: ['verdict'], additionalProperties: false } }),",
  "  ]);",
  "  return { a, b };",
  "",
  "Use `schema` on agent() calls whose output feeds later stages or branching to prevent prose/formatting leakage; with `schema`, agent() returns the parsed, validated JS value (without `schema`, it returns a string).",
  "MCP host notes: context sharing is limited to { mode: 'none' }; background runs do not auto-wake the session (collect via external_runs); check external_help(topic: 'capabilities') for configured harnesses and static model-registry diagnostics.",
].join("\n");
const JSON_NUMBER_PATTERN = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;
const MAX_INTEGER_EXPONENT = 1_000;

type JsonRpcId = string | number | bigint;

const jsonWithRaw = JSON as typeof JSON & { rawJSON?: (text: string) => unknown };

export interface McpServerOptions {
  host: McpFlowHost;
  input?: Readable;
  output?: Writable;
  serverName?: string;
  serverVersion?: string;
}

export interface RunningMcpServer {
  readonly closed: Promise<void>;
  close(): Promise<void>;
}

function readPackageVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(join(here, "../../package.json"), "utf8")) as { version?: string };
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Parses a raw JSON number token as an exact integer (including scientific
 * notation such as `9007199254740993e0` or `1.5e1`). Returns `undefined` for
 * any fractional number (including `1.0000000000000001` that rounds to `1` in
 * IEEE 754) or excessively large exponents.
 */
function parseExactJsonInteger(source: string): bigint | undefined {
  const match = JSON_NUMBER_PATTERN.exec(source.trim());
  if (!match) return undefined;
  const [, sign, intPart, fracPart = "", expPart] = match;
  const rawExp = expPart !== undefined ? Number(expPart) : 0;
  if (!Number.isSafeInteger(rawExp)) return undefined;
  const shift = rawExp - fracPart.length;
  const digits = intPart + fracPart;
  if (shift >= 0) {
    if (shift > MAX_INTEGER_EXPONENT) return undefined;
    const value = BigInt(digits + "0".repeat(shift));
    return sign === "-" && value !== 0n ? -value : value;
  }
  const fracLen = -shift;
  const split = digits.length - fracLen;
  const tail = split >= 0 ? digits.slice(split) : digits;
  if (/[^0]/.test(tail)) return undefined;
  const head = split > 0 ? digits.slice(0, split) : "0";
  const value = BigInt(head);
  return sign === "-" && value !== 0n ? -value : value;
}

function resolveJsonRpcId(
  container: Record<string, unknown>,
  key: string,
  rawSources: WeakMap<object, Map<string, string>>,
): JsonRpcId | undefined {
  const value = container[key];
  if (typeof value === "string") return value;
  if (typeof value !== "number") return undefined;
  const source = rawSources.get(container)?.get(key);
  if (source !== undefined) {
    return parseExactJsonInteger(source);
  }
  return Number.isSafeInteger(value) ? value : undefined;
}

function requestKey(id: JsonRpcId): string {
  return typeof id === "string" ? `s:${id}` : `n:${id.toString()}`;
}

function parseJsonRpcLine(line: string): { parsed: unknown; rawSources: WeakMap<object, Map<string, string>> } {
  const rawSources = new WeakMap<object, Map<string, string>>();
  const parsed = JSON.parse(line, function (key, value, context?: { source?: string }) {
    if (
      (key === "id" || key === "requestId") &&
      typeof value === "number" &&
      typeof context?.source === "string" &&
      this &&
      typeof this === "object"
    ) {
      let map = rawSources.get(this);
      if (!map) {
        map = new Map<string, string>();
        rawSources.set(this, map);
      }
      map.set(key, context.source);
    }
    return value;
  });
  return { parsed, rawSources };
}

function serializeJsonRpc(payload: Record<string, unknown>): string {
  return JSON.stringify(payload, (_key, value) =>
    typeof value === "bigint" && typeof jsonWithRaw.rawJSON === "function"
      ? jsonWithRaw.rawJSON(value.toString())
      : value,
  );
}

function validateInitializeParams(params: Record<string, unknown> | undefined): string | undefined {
  if (!params) return "Invalid params: initialize requires protocolVersion, capabilities, and clientInfo";
  if (typeof params.protocolVersion !== "string" || params.protocolVersion.length === 0) {
    return "Invalid params: protocolVersion must be a non-empty string";
  }
  const capabilities = asObject(params.capabilities);
  if (!capabilities) {
    return "Invalid params: capabilities must be an object";
  }
  if (capabilities.roots !== undefined) {
    const roots = asObject(capabilities.roots);
    if (!roots) return "Invalid params: capabilities.roots must be an object";
    if (roots.listChanged !== undefined && typeof roots.listChanged !== "boolean") {
      return "Invalid params: capabilities.roots.listChanged must be a boolean";
    }
  }
  if (capabilities.sampling !== undefined && !asObject(capabilities.sampling)) {
    return "Invalid params: capabilities.sampling must be an object";
  }
  if (capabilities.elicitation !== undefined && !asObject(capabilities.elicitation)) {
    return "Invalid params: capabilities.elicitation must be an object";
  }
  if (capabilities.experimental !== undefined && !asObject(capabilities.experimental)) {
    return "Invalid params: capabilities.experimental must be an object";
  }
  const clientInfo = asObject(params.clientInfo);
  if (!clientInfo || typeof clientInfo.name !== "string" || clientInfo.name.length === 0 || typeof clientInfo.version !== "string") {
    return "Invalid params: clientInfo must be an object with name and version strings";
  }
  return undefined;
}

/**
 * Minimal, zero-dependency stdio JSON-RPC 2.0 MCP server for pi-flow-external.
 * Handles concurrent tool calls, client cancellation notifications, stream
 * errors/closure, and orderly process-tree shutdown.
 */
export function startMcpStdioServer(options: McpServerOptions): RunningMcpServer {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const serverName = options.serverName ?? "agy-external-flow";
  const serverVersion = options.serverVersion ?? readPackageVersion();
  const { host } = options;

  const inflight = new Map<string, AbortController>();
  const decoder = new StringDecoder("utf8");
  let buffer = "";
  let initialized = false;
  let closing: Promise<void> | undefined;
  let resolveClosed!: () => void;
  let rejectClosed!: (error: unknown) => void;
  const closed = new Promise<void>((resolve, reject) => {
    resolveClosed = resolve;
    rejectClosed = reject;
  });

  const writeMessage = (payload: Record<string, unknown>) => {
    if (closing || output.writableEnded || output.destroyed) return;
    try {
      output.write(`${serializeJsonRpc(payload)}\n`, (err) => {
        if (err) void close().catch(() => {});
      });
    } catch {
      void close().catch(() => {});
    }
  };

  const writeResult = (id: JsonRpcId, result: unknown) => {
    writeMessage({ jsonrpc: "2.0", id, result });
  };

  const writeError = (id: JsonRpcId | null, code: number, message: string) => {
    writeMessage({ jsonrpc: "2.0", id, error: { code, message } });
  };

  const handleMessage = async (
    msg: Record<string, unknown>,
    rawSources: WeakMap<object, Map<string, string>>,
  ) => {
    const hasIdProp = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
    const resolvedId = hasIdProp ? resolveJsonRpcId(msg, "id", rawSources) : undefined;

    if (msg.jsonrpc !== "2.0") {
      writeError(resolvedId ?? null, -32600, "Invalid Request: jsonrpc must be \"2.0\"");
      return;
    }

    if (hasIdProp && resolvedId === undefined) {
      writeError(null, -32600, "Invalid Request: id must be a string or integer");
      return;
    }

    const method = msg.method;
    if (typeof method !== "string" || method.length === 0) {
      writeError(resolvedId ?? null, -32600, "Invalid Request: missing method");
      return;
    }

    const hasParamsProp = Object.prototype.hasOwnProperty.call(msg, "params") && msg.params !== undefined;
    const params = hasParamsProp ? asObject(msg.params) : undefined;
    if (hasParamsProp && !params) {
      if (hasIdProp) {
        writeError(resolvedId!, -32602, "Invalid params: params must be an object");
      }
      return;
    }

    if (method === "notifications/initialized") {
      if (hasIdProp) {
        writeError(resolvedId!, -32600, "Invalid Request: notifications/initialized must not include an id");
      }
      return;
    }

    if (method === "notifications/cancelled") {
      if (hasIdProp) {
        writeError(resolvedId!, -32600, "Invalid Request: notifications/cancelled must not include an id");
        return;
      }
      if (params) {
        const cancelId = resolveJsonRpcId(params, "requestId", rawSources);
        if (cancelId !== undefined) {
          const controller = inflight.get(requestKey(cancelId));
          if (controller) {
            const reason = typeof params.reason === "string" ? params.reason : "Cancelled by MCP client";
            controller.abort(new Error(reason));
          }
        }
      }
      return;
    }

    // Ignore any other notifications (no id).
    if (!hasIdProp) return;
    const reqId = resolvedId!;

    if (method === "initialize") {
      const validationError = validateInitializeParams(params);
      if (validationError) {
        writeError(reqId, -32602, validationError);
        return;
      }
      const requested = params!.protocolVersion as string;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested)
        ? requested
        : DEFAULT_PROTOCOL_VERSION;
      initialized = true;
      writeResult(reqId, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: serverName,
          version: serverVersion,
        },
        instructions: MCP_SERVER_INSTRUCTIONS,
      });
      return;
    }

    if (method === "ping") {
      writeResult(reqId, {});
      return;
    }

    if (!initialized) {
      writeError(reqId, -32002, "Server not initialized");
      return;
    }

    if (method === "tools/list") {
      writeResult(reqId, { tools: host.listTools() });
      return;
    }

    if (method === "tools/call") {
      const name = typeof params?.name === "string" ? params.name : undefined;
      if (!name) {
        writeError(reqId, -32602, "Invalid params: missing tool name");
        return;
      }
      const rawArgs = params?.arguments;
      if (rawArgs !== undefined && !asObject(rawArgs)) {
        writeError(reqId, -32602, "Invalid params: arguments must be an object");
        return;
      }

      const key = requestKey(reqId);
      if (inflight.has(key)) {
        writeError(reqId, -32600, `Duplicate in-flight request id: ${reqId.toString()}`);
        return;
      }

      const meta = asObject(params?._meta);
      const rawProgressToken = meta?.progressToken;
      const progressToken =
        typeof rawProgressToken === "string" || (typeof rawProgressToken === "number" && Number.isFinite(rawProgressToken))
          ? rawProgressToken
          : undefined;

      const controller = new AbortController();
      inflight.set(key, controller);
      const onProgress = progressToken !== undefined
        ? (update: { progress: number; total?: number; message: string }) => {
            if (controller.signal.aborted || closing) return;
            writeMessage({
              jsonrpc: "2.0",
              method: "notifications/progress",
              params: {
                progressToken,
                progress: update.progress,
                ...(update.total !== undefined ? { total: update.total } : {}),
                message: update.message,
              },
            });
          }
        : undefined;
      try {
        const result = await host.callTool(name, asObject(rawArgs), controller.signal, onProgress);
        if (controller.signal.aborted || closing) return;
        if (result.rpcErrorCode !== undefined) {
          writeError(reqId, result.rpcErrorCode, result.content[0]?.text ?? "Invalid params");
          return;
        }
        const { rpcErrorCode: _ignored, ...payload } = result;
        writeResult(reqId, payload);
      } catch (error) {
        if (controller.signal.aborted || closing) return;
        writeError(reqId, -32603, error instanceof Error ? error.message : String(error));
      } finally {
        inflight.delete(key);
      }
      return;
    }

    writeError(reqId, -32601, `Method not found: ${method}`);
  };

  const onLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: unknown;
    let rawSources: WeakMap<object, Map<string, string>>;
    try {
      ({ parsed, rawSources } = parseJsonRpcLine(trimmed));
    } catch {
      writeError(null, -32700, "Parse error");
      return;
    }
    const obj = asObject(parsed);
    if (!obj) {
      writeError(null, -32600, "Invalid Request");
      return;
    }
    void handleMessage(obj, rawSources);
  };

  const close = (): Promise<void> => {
    if (closing) return closing;
    closing = (async () => {
      input.off("data", onData);
      input.off("end", onEnd);
      input.off("close", onEnd);
      input.pause();
      for (const controller of inflight.values()) {
        controller.abort(new Error("MCP server shutting down"));
      }
      inflight.clear();
      try {
        await host.shutdown();
        resolveClosed();
      } catch (error) {
        rejectClosed(error);
        throw error;
      } finally {
        input.off("error", onStreamFailure);
        // Keep output error listener attached until output closes so a delayed
        // EPIPE from an already-queued write cannot crash the process after
        // write's callback fires or after host.shutdown() resolves.
      }
    })();
    return closing;
  };

  const onData = (chunk: Buffer | string) => {
    buffer += typeof chunk === "string" ? chunk : decoder.write(chunk);
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) onLine(line);
  };

  const onEnd = () => {
    buffer += decoder.end();
    if (buffer.trim()) {
      onLine(buffer);
      buffer = "";
    }
    void close().catch(() => {});
  };

  const onStreamFailure = () => {
    void close().catch(() => {});
  };

  const onOutputClosed = () => {
    output.off("error", onStreamFailure);
    output.off("close", onOutputClosed);
    void close().catch(() => {});
  };

  input.on("data", onData);
  input.on("end", onEnd);
  input.on("close", onEnd);
  input.on("error", onStreamFailure);
  output.on("error", onStreamFailure);
  output.on("close", onOutputClosed);
  input.resume();

  return { closed, close };
}
