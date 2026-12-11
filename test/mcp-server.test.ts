import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { PassThrough } from "node:stream";
import { createMcpHost, type McpFlowHost } from "../src/mcp/host.ts";
import { startMcpStdioServer } from "../src/mcp/server.ts";
import { EXTERNAL_FLOW_CHILD_ENV } from "../src/core/cli-process.ts";

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

function createJsonRpcHarness(host: McpFlowHost) {
  const input = new PassThrough();
  const output = new PassThrough();
  const server = startMcpStdioServer({ host, input, output });
  const waiters = new Map<string, (msg: JsonRpcResponse) => void>();
  const backlog: JsonRpcResponse[] = [];
  const received: JsonRpcResponse[] = [];
  let buf = "";

  output.on("data", (chunk: Buffer | string) => {
    buf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line) as JsonRpcResponse;
      received.push(msg);
      const key = String(msg.id);
      const resolve = waiters.get(key);
      if (resolve) {
        waiters.delete(key);
        resolve(msg);
      } else {
        backlog.push(msg);
      }
    }
  });

  const send = (payload: Record<string, unknown>) => {
    input.write(`${JSON.stringify(payload)}\n`);
  };

  const request = (id: number, method: string, params?: unknown): Promise<JsonRpcResponse> => {
    const key = String(id);
    const existing = backlog.findIndex((m) => String(m.id) === key);
    if (existing >= 0) {
      return Promise.resolve(backlog.splice(existing, 1)[0]);
    }
    return new Promise((resolve) => {
      waiters.set(key, resolve);
      send({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) });
    });
  };

  return { server, input, output, send, request, received };
}

const tempDirs: string[] = [];
const savedAgentDir = process.env.PI_CODING_AGENT_DIR;
const savedPath = process.env.PATH;

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = savedAgentDir;
  if (savedPath === undefined) delete process.env.PATH;
  else process.env.PATH = savedPath;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("agy-external-flow MCP adapter", () => {
  it("validates MCP lifecycle/envelopes without creating user files, exposes only the 4 public tools, and returns -32602 for unknown tools", async () => {
    const agentDir = makeTempDir("mcp-agent-");
    const cwd = makeTempDir("mcp-cwd-");
    // Place models.json without models-store.json to verify startup leaves models-store.json absent.
    writeFileSync(join(agentDir, "models.json"), JSON.stringify({ providers: {} }), "utf8");

    const host = await createMcpHost({ agentDir, cwd, childProcess: false });
    const rpc = createJsonRpcHarness(host);

    try {
      // Pre-initialize tool calls and malformed initialize payloads are rejected.
      const preInit = await rpc.request(0, "tools/list");
      expect(preInit.error?.code).toBe(-32002);

      const badInit = await rpc.request(100, "initialize", { protocolVersion: "2025-06-18" });
      expect(badInit.error?.code).toBe(-32602);

      const badCaps = await rpc.request(102, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: { roots: { listChanged: "yes" } },
        clientInfo: { name: "test-client", version: "1.0.0" },
      });
      expect(badCaps.error?.code).toBe(-32602);

      // Large integer IDs (including scientific notation) are preserved losslessly,
      // while fractional IDs (1.0000000000000001 and 1.5) are rejected with -32600.
      const nextRawLine = (rawLine: string): Promise<string> =>
        new Promise((resolve) => {
          let rawBuf = "";
          const onRaw = (chunk: Buffer | string) => {
            rawBuf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
            const nl = rawBuf.indexOf("\n");
            if (nl >= 0) {
              rpc.output.off("data", onRaw);
              resolve(rawBuf.slice(0, nl));
            }
          };
          rpc.output.on("data", onRaw);
          rpc.input.write(`${rawLine}\n`);
        });

      const bigIdRaw = await nextRawLine('{"jsonrpc":"2.0","id":9007199254740993e0,"method":"ping"}');
      expect(bigIdRaw).toMatch(/"id":9007199254740993[,}]/);

      const roundedFrac = JSON.parse(
        await nextRawLine('{"jsonrpc":"2.0","id":1.0000000000000001,"method":"ping"}'),
      ) as JsonRpcResponse;
      expect(roundedFrac.id).toBeNull();
      expect(roundedFrac.error?.code).toBe(-32600);

      const fracId = JSON.parse(
        await nextRawLine('{"jsonrpc":"2.0","id":1.5,"method":"ping"}'),
      ) as JsonRpcResponse;
      expect(fracId.id).toBeNull();
      expect(fracId.error?.code).toBe(-32600);

      // Scalar params are rejected with -32602.
      const scalarParams = await rpc.request(101, "ping", "bad");
      expect(scalarParams.error?.code).toBe(-32602);

      const init = await rpc.request(1, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      });
      expect(init.error).toBeUndefined();
      expect(init.result?.protocolVersion).toBe("2025-06-18");

      rpc.send({ jsonrpc: "2.0", method: "notifications/initialized" });

      const listed = await rpc.request(2, "tools/list");
      const tools = (listed.result?.tools as Array<{ name: string; inputSchema: { type?: string } }>) ?? [];
      expect(tools.map((t) => t.name).sort()).toEqual([
        "external_delegate",
        "external_help",
        "external_runs",
        "external_workflow",
      ]);
      for (const tool of tools) {
        expect(tool.inputSchema.type).toBe("object");
      }

      // Startup + tools/list must never create auth.json or models-store.json.
      expect(existsSync(join(agentDir, "auth.json"))).toBe(false);
      expect(existsSync(join(agentDir, "models-store.json"))).toBe(false);
      expect(readdirSync(agentDir)).toEqual(["models.json"]);

      const help = await rpc.request(3, "tools/call", {
        name: "external_help",
        arguments: { topic: "capabilities" },
      });
      const result = help.result as { isError: boolean; structuredContent: { ok: boolean; tool: string } };
      expect(result.isError).toBe(false);
      expect(result.structuredContent.ok).toBe(true);
      expect(result.structuredContent.tool).toBe("external_help");

      const unknown = await rpc.request(4, "tools/call", {
        name: "nonexistent_tool",
        arguments: {},
      });
      expect(unknown.error?.code).toBe(-32602);
    } finally {
      await rpc.server.close();
    }
  });

  it("rejects invalid permission tiers (including null) without coercion, and enforces child-nesting & context guards", async () => {
    const agentDir = makeTempDir("mcp-agent-");
    const cwd = makeTempDir("mcp-cwd-");

    const parentHost = await createMcpHost({ agentDir, cwd, childProcess: false });
    try {
      for (const badPermission of ["read-only", null]) {
        const res = await parentHost.callTool("external_delegate", {
          description: "invalid permission",
          prompt: "hi",
          role: "explorer",
          harness: "codex",
          permission: badPermission,
        });
        expect(res.isError).toBe(true);
        expect(res.rpcErrorCode).toBe(-32602);
      }

      const ctxRes = await parentHost.callTool("external_delegate", {
        description: "ctx check",
        prompt: "hi",
        role: "explorer",
        harness: "agy",
        context: { mode: "recent", turns: 1 },
      });
      expect(ctxRes.isError).toBe(true);
      expect((ctxRes.structuredContent?.error as { code?: string })?.code).toBe("context_invalid");
    } finally {
      await parentHost.shutdown();
    }

    const childHost = await createMcpHost({ agentDir, cwd, childProcess: true });
    try {
      expect(childHost.listTools().map((t) => t.name).sort()).toEqual([
        "external_help",
        "external_runs",
      ]);

      const blockedDelegate = await childHost.callTool("external_delegate", {
        description: "nested",
        prompt: "hi",
        role: "explorer",
        harness: "agy",
      });
      expect(blockedDelegate.isError).toBe(true);
      expect(blockedDelegate.structuredContent).toMatchObject({
        contractVersion: 1,
        tool: "external_delegate",
        action: "delegate",
        ok: false,
        data: { run: null },
        error: { code: "request_invalid" },
      });
      expect(blockedDelegate.content[0].text).toContain(EXTERNAL_FLOW_CHILD_ENV);

      const help = await childHost.callTool("external_help", { topic: "usage" });
      expect(help.isError).toBe(false);
    } finally {
      await childHost.shutdown();
    }
  });

  it("delegates to a CLI harness with EXTERNAL_FLOW_CHILD=1 set and scopes external_runs to the MCP session", async () => {
    const agentDir = makeTempDir("mcp-agent-");
    const cwd = makeTempDir("mcp-cwd-");
    const binDir = makeTempDir("mcp-bin-");

    const fakeAgy = join(binDir, "agy");
    writeFileSync(
      fakeAgy,
      [
        "#!/usr/bin/env node",
        `const childFlag = process.env.${EXTERNAL_FLOW_CHILD_ENV} ?? "";`,
        'console.log(JSON.stringify({ event: "result", result: { status: "success", response: `CHILD_ENV=${childFlag}` } }));',
      ].join("\n"),
      "utf8",
    );
    chmodSync(fakeAgy, 0o755);
    process.env.PATH = `${binDir}${delimiter}${savedPath ?? ""}`;

    const host = await createMcpHost({ agentDir, cwd, childProcess: false });
    try {
      const run = await host.callTool("external_delegate", {
        description: "smoke agy",
        prompt: "Reply with marker",
        role: "explorer",
        harness: "agy",
        permission: "danger",
      });
      expect(run.isError).toBe(false);
      expect(run.structuredContent?.ok).toBe(true);
      const data = run.structuredContent?.data as { run?: { runId?: string; output?: { value?: string } } };
      expect(data.run?.output?.value).toBe("CHILD_ENV=1");
      expect(data.run?.runId).toMatch(/^run_/);

      const listed = await host.callTool("external_runs", { action: "list" });
      expect(listed.isError).toBe(false);
      const listData = listed.structuredContent?.data as { runs?: Array<{ runId: string }> };
      expect(listData.runs?.some((r) => r.runId === data.run?.runId)).toBe(true);
    } finally {
      await host.shutdown();
    }
  });

  it("preserves split multibyte UTF-8 chunks, suppresses cancelled responses, and absorbs delayed output EPIPE during shutdown", async () => {
    let seenPrompt: unknown;
    let aborted = false;
    let shutdownCount = 0;
    let releaseShutdown!: () => void;
    const shutdownGate = new Promise<void>((resolve) => {
      releaseShutdown = resolve;
    });

    const fakeHost: McpFlowHost = {
      sessionId: "mcp_test",
      agentDir: "/tmp",
      cwd: "/tmp",
      isChildProcess: false,
      listTools: () => [],
      callTool: (name, args, signal) => {
        if (name === "echo") {
          seenPrompt = args?.text;
          return Promise.resolve({ content: [{ type: "text", text: String(args?.text ?? "") }], isError: false });
        }
        return new Promise((resolve) => {
          signal?.addEventListener(
            "abort",
            () => {
              aborted = true;
              resolve({ content: [{ type: "text", text: "cancelled" }], isError: true });
            },
            { once: true },
          );
        });
      },
      shutdown: async () => {
        shutdownCount++;
        await shutdownGate;
      },
    };

    const rpc = createJsonRpcHarness(fakeHost);
    try {
      await rpc.request(1, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      });

      // Split a 2-byte UTF-8 character ("é" = 0xC3 0xA9) across two buffer writes.
      const payload = Buffer.from(
        `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "echo", arguments: { text: "café" } } })}\n`,
        "utf8",
      );
      const splitAt = payload.indexOf(0xc3) + 1;
      const echoPromise = new Promise<JsonRpcResponse>((resolve) => {
        const check = setInterval(() => {
          const found = rpc.received.find((m) => m.id === 2);
          if (found) {
            clearInterval(check);
            resolve(found);
          }
        }, 5);
      });
      rpc.input.write(payload.subarray(0, splitAt));
      rpc.input.write(payload.subarray(splitAt));
      const echoRes = await echoPromise;
      expect(echoRes.error).toBeUndefined();
      expect(seenPrompt).toBe("café");

      // Cancel an in-flight call and verify no response is sent for id 9.
      rpc.send({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "slow", arguments: {} } });
      await new Promise((r) => setTimeout(r, 20));
      rpc.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 9, reason: "user aborted" } });
      const pong = await rpc.request(10, "ping");
      expect(pong.error).toBeUndefined();
      expect(aborted).toBe(true);
      expect(rpc.received.some((m) => m.id === 9)).toBe(false);

      // Delay a write callback until after server.closed resolves, then fire
      // the callback with EPIPE BEFORE emitting "error" (real Node Writable order).
      let releaseWrite!: (err?: Error | null) => void;
      const origWrite = rpc.output.write.bind(rpc.output);
      rpc.output.write = ((chunk: unknown, cb?: (err?: Error | null) => void) => {
        releaseWrite = (err) => cb?.(err);
        return true;
      }) as typeof rpc.output.write;

      rpc.send({ jsonrpc: "2.0", id: 11, method: "ping" });
      await new Promise((r) => setTimeout(r, 10));
      rpc.input.end();
      releaseShutdown();
      await rpc.server.closed;
      expect(shutdownCount).toBe(1);

      const epipe = new Error("EPIPE");
      releaseWrite(epipe);
      rpc.output.emit("error", epipe);
      rpc.output.write = origWrite;
    } finally {
      releaseShutdown();
      await rpc.server.close();
    }
  });

  it("emits initialize instructions, MCP-tailored help with missing-model diagnostics, progress notifications, and workflow child summaries", async () => {
    const agentDir = makeTempDir("mcp-agent-");
    const cwd = makeTempDir("mcp-cwd-");
    const binDir = makeTempDir("mcp-bin-");

    // Register a pi-* harness with a model pin not present in the registry.
    mkdirSync(join(agentDir, "pi-flow-external"), { recursive: true });
    writeFileSync(
      join(agentDir, "pi-flow-external", "settings.json"),
      JSON.stringify({
        version: 5,
        defaultHarness: "agy",
        defaultPermission: "danger",
        harnesses: {
          "pi-missing": {
            model: "missing-provider/no-such-model",
            preset: "minimal",
          },
        },
      }),
      "utf8",
    );

    const fakeAgy = join(binDir, "agy");
    writeFileSync(
      fakeAgy,
      [
        "#!/usr/bin/env node",
        'console.log(JSON.stringify({ event: "result", result: { status: "success", response: "OK_FROM_AGY" } }));',
      ].join("\n"),
      "utf8",
    );
    chmodSync(fakeAgy, 0o755);
    process.env.PATH = `${binDir}${delimiter}${savedPath ?? ""}`;

    const host = await createMcpHost({ agentDir, cwd, childProcess: false });
    const rpc = createJsonRpcHarness(host);
    try {
      const init = await rpc.request(1, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      });
      expect(init.error).toBeUndefined();
      const instructions = init.result?.instructions;
      expect(typeof instructions).toBe("string");
      expect(instructions).toContain("external_workflow");
      expect(instructions).toContain("schema");
      expect(instructions).toContain("auto-wake");

      const rolesRes = await host.callTool("external_help", { topic: "roles" });
      expect(rolesRes.isError).toBe(false);
      expect(rolesRes.content[0].text).toContain("Configured harnesses:");
      expect(rolesRes.content[0].text).toContain('Pinned model "missing-provider/no-such-model" was not found in the model registry.');

      const capsRes = await host.callTool("external_help", { topic: "capabilities" });
      expect(capsRes.isError).toBe(false);
      expect(capsRes.content[0].text).toContain("In MCP mode");
      expect(capsRes.content[0].text).not.toContain("/external doctor");
      expect(capsRes.content[0].text).toContain('Pinned model "missing-provider/no-such-model" was not found in the model registry.');
      const capsData = capsRes.structuredContent?.data as { harnesses?: Array<{ context?: { modes?: string[] } }> };
      expect(capsData.harnesses?.every((h) => JSON.stringify(h.context?.modes) === JSON.stringify(["none"]))).toBe(true);

      const wfHelpRes = await host.callTool("external_help", { topic: "workflow" });
      expect(wfHelpRes.isError).toBe(false);
      expect(wfHelpRes.content[0].text).toContain("In MCP mode, background runs do not auto-wake");
      expect(wfHelpRes.content[0].text).toContain("additionalProperties: false");
      expect(wfHelpRes.content[0].text).toContain("parsed, validated JS value");

      const secretToken = "sk-proj-secret1234567890abcdef";
      const wfCall = await rpc.request(2, "tools/call", {
        name: "external_workflow",
        arguments: {
          script: [
            'export const meta = { apiVersion: 1, name: "progress_demo", description: "Progress smoke", phases: [{ title: "Run", detail: "Run one agy worker." }] };',
            'phase("Run");',
            `const out = await agent("Reply OK", { description: "Agy check API_KEY=${secretToken}", role: "explorer", harness: "agy", permission: "danger" });`,
            "return { out };",
          ].join("\n"),
        },
        _meta: { progressToken: "tok-wf-1" },
      });
      expect(wfCall.error).toBeUndefined();
      const callResult = wfCall.result as { content?: Array<{ text: string }>; isError?: boolean };
      expect(callResult.isError).toBe(false);
      const text = callResult.content?.[0]?.text ?? "";
      expect(text).toContain("Children:");
      expect(text).toMatch(/→ \[Run\]\n  - ✓ agy\/explorer "Agy check API_KEY=\[REDACTED\].*\(danger, .*run_/);

      const progressNotes = rpc.received.filter((m) => m.method === "notifications/progress" && m.params?.progressToken === "tok-wf-1");
      expect(progressNotes.length).toBeGreaterThan(0);
      expect(progressNotes.some((m) => String(m.params?.message ?? "").includes("Phase 1/1: Run"))).toBe(true);
      expect(progressNotes.every((m) => !String(m.params?.message ?? "").includes(secretToken))).toBe(true);
      const progressNums = progressNotes.map((m) => Number(m.params?.progress));
      for (let i = 1; i < progressNums.length; i++) {
        expect(progressNums[i]).toBeGreaterThan(progressNums[i - 1]);
      }

      // Direct external_delegate also emits strictly increasing MCP progress notifications.
      const delegateCall = await rpc.request(3, "tools/call", {
        name: "external_delegate",
        arguments: {
          description: "Direct agy progress",
          prompt: "Reply OK",
          role: "explorer",
          harness: "agy",
          permission: "danger",
        },
        _meta: { progressToken: "tok-del-1" },
      });
      expect(delegateCall.error).toBeUndefined();
      const delNotes = rpc.received.filter((m) => m.method === "notifications/progress" && m.params?.progressToken === "tok-del-1");
      expect(delNotes.length).toBeGreaterThan(0);
      expect(delNotes.some((m) => String(m.params?.message ?? "").includes("agy/explorer"))).toBe(true);
      const delNums = delNotes.map((m) => Number(m.params?.progress));
      for (let i = 1; i < delNums.length; i++) {
        expect(delNums[i]).toBeGreaterThan(delNums[i - 1]);
      }
    } finally {
      await rpc.server.close();
    }
  });

  it("kills a real spawned CLI child process when MCP client sends notifications/cancelled", async () => {
    const agentDir = makeTempDir("mcp-agent-");
    const cwd = makeTempDir("mcp-cwd-");
    const binDir = makeTempDir("mcp-bin-");
    const pidFile = join(cwd, "child.pid");

    const fakeAgy = join(binDir, "agy");
    writeFileSync(
      fakeAgy,
      [
        "#!/usr/bin/env node",
        `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid), "utf8");`,
        "setInterval(() => {}, 1000);",
      ].join("\n"),
      "utf8",
    );
    chmodSync(fakeAgy, 0o755);
    process.env.PATH = `${binDir}${delimiter}${savedPath ?? ""}`;

    const host = await createMcpHost({ agentDir, cwd, childProcess: false });
    const rpc = createJsonRpcHarness(host);
    try {
      await rpc.request(1, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      });

      rpc.send({
        jsonrpc: "2.0",
        id: 50,
        method: "tools/call",
        params: {
          name: "external_delegate",
          arguments: {
            description: "Slow cancellable agy",
            prompt: "Sleep forever",
            role: "explorer",
            harness: "agy",
            permission: "danger",
          },
        },
      });

      // Wait until the real CLI child process has started and written its PID.
      const deadline = Date.now() + 5000;
      while (!existsSync(pidFile) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(existsSync(pidFile)).toBe(true);
      const childPid = Number(readFileSync(pidFile, "utf8").trim());
      expect(Number.isInteger(childPid) && childPid > 0).toBe(true);

      rpc.send({
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: 50, reason: "user cancelled" },
      });

      const exitDeadline = Date.now() + 5000;
      let alive = true;
      while (alive && Date.now() < exitDeadline) {
        try {
          process.kill(childPid, 0);
          await new Promise((r) => setTimeout(r, 25));
        } catch {
          alive = false;
        }
      }
      expect(alive).toBe(false);
      expect(rpc.received.some((m) => m.id === 50)).toBe(false);
    } finally {
      await rpc.server.close();
    }
  });
});
