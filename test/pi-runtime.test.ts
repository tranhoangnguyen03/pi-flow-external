import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AgentSession,
  ModelRuntime,
  DefaultResourceLoader,
  ModelRegistry,
  SettingsManager,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, type Context } from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vitest";
import { CHILD_EXCLUDED_TOOLS, spawnSubagent } from "../src/core/spawn.ts";
import { runRecordsDirectory } from "../src/core/retention.ts";
import { setupPiSubagentTestHarness } from "./helpers/pi-subagent-harness.ts";
import type { SubagentProfile, SubagentToolDetails, SubagentUsage } from "../src/types.ts";

const noop = () => undefined;

function baseParams(overrides: Partial<Parameters<typeof spawnSubagent>[0]> = {}): Parameters<typeof spawnSubagent>[0] {
  return {
    toolCallId: "call-1",
    description: "Test task",
    prompt: "Do the thing.",
    profile: { name: "pi-test-worker", description: "x", backend: "pi", harness: "pi-test" },
    thinkingLevel: undefined,
    ctx: { cwd: "/tmp" } as ExtensionContext,
    signal: undefined,
    timeoutMs: 5_000,
    progressEnabled: false,
    onProgress: undefined,
    onUsage: noop as (usage: SubagentUsage) => void,
    recordRun: false,
    ...overrides,
  };
}

describe("pi runtime preflight", () => {
  let agentDir = "";
  const { createSession } = setupPiSubagentTestHarness((state) => {
    agentDir = state.agentDir;
  });

  it("fails cleanly with no fallback when the profile pins no model", async () => {
    const { modelRegistry } = await createSession();
    const result = await spawnSubagent(baseParams({
      profile: { name: "pi-test-worker", description: "x", backend: "pi", harness: "pi-test" },
      model: undefined,
      ctx: { cwd: "/tmp", modelRegistry } as ExtensionContext,
    }));
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("error");
    expect(details.error).toBe("No model is selected");
    // A pi-backend profile's harness (the registered pi-* config name, not
    // the literal "pi" backend) is persisted even on this early failure path.
    expect(details.harness).toBe("pi-test");
  });

  it("fails cleanly when auth is not configured, distinct from a missing model", async () => {
    const { model } = await createSession();
    // The harness's models.json embeds a test apiKey directly in the provider
    // config (so ordinary runs work with zero extra setup); to exercise a
    // genuinely unauthenticated registry, mirror the same model definitions
    // into a sibling file with no apiKey, backed by a fresh, empty AuthStorage.
    const rawConfig = JSON.parse(readFileSync(join(agentDir, "models.json"), "utf8"));
    for (const provider of Object.values(rawConfig.providers) as Array<{ apiKey?: string }>) {
      delete provider.apiKey;
    }
    const unauthedModelsPath = join(agentDir, "models-no-auth.json");
    writeFileSync(unauthedModelsPath, JSON.stringify(rawConfig, null, 2));
    const unauthenticatedRegistry = new ModelRegistry(await ModelRuntime.create({
      authPath: join(agentDir, "auth-empty.json"),
      modelsPath: unauthedModelsPath,
      refreshOnCreate: false,
    }));
    const result = await spawnSubagent(baseParams({
      model,
      ctx: { cwd: "/tmp", modelRegistry: unauthenticatedRegistry } as ExtensionContext,
    }));
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("error");
    expect(details.error).toContain("No credentials configured");
    expect(details.error).not.toContain("No model is selected");
  });

  it.each(["med", "ultra"])("rejects unsupported thinking level %s before any session work", async (thinkingLevel) => {
    const { model, modelRegistry } = await createSession();
    const result = await spawnSubagent(baseParams({
      model,
      thinkingLevel,
      ctx: { cwd: "/tmp", modelRegistry } as ExtensionContext,
    }));
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("error");
    expect(details.error).toContain("Unsupported thinking level");
    expect(details.error).toContain("off, minimal, low, medium, high, xhigh, max");
  });

  it("accepts Pi 1.7 thinking level max without preflight rejection", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([fauxAssistantMessage("ok")]);
    const result = await spawnSubagent(baseParams({
      model,
      thinkingLevel: "max",
      ctx: { cwd: "/tmp", modelRegistry } as ExtensionContext,
    }));
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("done");
    expect(details.result).toBe("ok");
  });
});

describe("pi runtime completion contract", () => {
  let agentDir = "";
  let cwd = "";
  const { createSession, disposeSession } = setupPiSubagentTestHarness((state) => {
    agentDir = state.agentDir;
    cwd = state.cwd;
  });

  it.each(["native", "config"])("inherits a parent-only %s provider and runtime credential without persisting them", async (kind) => {
    const { model, modelRegistry, modelRuntime, registration } = await createSession();
    writeFileSync(join(agentDir, "models.json"), "{}");
    if (kind === "config") {
      modelRuntime.unregisterProvider(model.provider);
      modelRuntime.registerProvider(model.provider, {
        api: model.api, models: [model], streamSimple: registration.provider.streamSimple,
      });
    }
    let calls = 0;
    registration.setResponses([(_context, options) => {
      calls++;
      // Native faux is keyless; config providers resolve the runtime override.
      if (kind === "config") expect(options?.apiKey).toBe("test-api-key");
      return fauxAssistantMessage("Inherited provider.");
    }]);
    const result = await spawnSubagent(baseParams({ model, ctx: { cwd, modelRegistry } as ExtensionContext }));
    expect((result.details as SubagentToolDetails).status, JSON.stringify(result)).toBe("done");
    expect(calls).toBe(1);
    expect(readFileSync(join(agentDir, "models.json"), "utf8")).toBe("{}");
  });

  it("rejects virtual models instead of losing their parent-only registration", async () => {
    const { model, modelRegistry } = await createSession();
    const result = await spawnSubagent(baseParams({
      model: { ...model, api: "pi-virtual" }, ctx: { cwd, modelRegistry } as ExtensionContext,
    }));
    expect((result.details as SubagentToolDetails).error).toContain("require a physical model");
  });

  it("reports an empty final assistant turn as an error, not a hollow success", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([() => fauxAssistantMessage([])]);
    const result = await spawnSubagent(baseParams({
      model,
      ctx: { cwd, modelRegistry } as ExtensionContext,
    }));
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("error");
    expect(details.error).toContain("no final assistant text");
    expect(details.error).toContain("stopReason:");
    expect(details.error).toContain("outputTokens:");
  });

  it("reports a whitespace-only final assistant turn as an error", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([() => fauxAssistantMessage("   \n\t  ")]);
    const result = await spawnSubagent(baseParams({
      model,
      ctx: { cwd, modelRegistry } as ExtensionContext,
    }));
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("error");
    expect(details.error).toContain("no final assistant text");
  });

  it("accepts structured_output payload when a Pi child ends with no final assistant prose", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([() => fauxAssistantMessage([])]);
    const result = await spawnSubagent(baseParams({
      model,
      ctx: { cwd, modelRegistry } as ExtensionContext,
      getStructuredOutputText: () => '{"verdict":"ok"}',
    }));
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("done");
    expect(details.result).toBe('{"verdict":"ok"}');
  });

  it("fails a run that completes with no observed agent_end event, even with valid final text", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([() => fauxAssistantMessage("looks fine")]);
    // Wrap subscribe so every listener (including spawn.ts's own) never sees
    // an agent_end event, simulating an event-stream malfunction where the
    // terminal event is never observed even though the turn itself finished.
    const originalSubscribe = AgentSession.prototype.subscribe;
    const subscribeSpy = vi.spyOn(AgentSession.prototype, "subscribe").mockImplementation(function (
      this: AgentSession,
      listener: Parameters<typeof originalSubscribe>[0],
    ) {
      return originalSubscribe.call(this, (event) => {
        if ((event as { type?: string }).type === "agent_end") return;
        listener(event);
      });
    });
    try {
      const result = await spawnSubagent(baseParams({
        model,
        ctx: { cwd, modelRegistry } as ExtensionContext,
      }));
      const details = result.details as SubagentToolDetails;
      expect(details.status).toBe("error");
      expect(details.error).toContain("without an observed agent_end event");
    } finally {
      subscribeSpy.mockRestore();
    }
  });

  it("fails a run whose observed terminal agent_end reports willRetry:true", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([() => fauxAssistantMessage("looks fine")]);
    // Rewrite the observed agent_end to simulate an SDK-reported pending
    // retry at the exact moment this code checks for one — this must be
    // treated as an unexpected, untrustworthy completion, not success.
    const originalSubscribe = AgentSession.prototype.subscribe;
    const subscribeSpy = vi.spyOn(AgentSession.prototype, "subscribe").mockImplementation(function (
      this: AgentSession,
      listener: Parameters<typeof originalSubscribe>[0],
    ) {
      return originalSubscribe.call(this, (event) => {
        if ((event as { type?: string }).type === "agent_end") {
          listener({ ...event, willRetry: true } as Parameters<typeof listener>[0]);
          return;
        }
        listener(event);
      });
    });
    try {
      const result = await spawnSubagent(baseParams({
        model,
        ctx: { cwd, modelRegistry } as ExtensionContext,
      }));
      const details = result.details as SubagentToolDetails;
      expect(details.status).toBe("error");
      expect(details.error).toContain("willRetry=true");
    } finally {
      subscribeSpy.mockRestore();
    }
  });

  it("wires onBackendEvent for a normal run (regression: was always 0 for pi)", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([() => fauxAssistantMessage("done text")]);
    const result = await spawnSubagent({
      ...baseParams({ model, ctx: { cwd, modelRegistry } as ExtensionContext }),
      recordRun: true,
    });
    // recordRun:true routes through the outer spawnSubagent, which wires
    // onBackendEvent itself and tracks backendEventCount on the result.
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("done");
    expect(details.backendEventCount ?? 0).toBeGreaterThan(0);
  });

  it("discloses a legitimate model-capability thinking clamp as evidence and in the banner", async () => {
    // A model with reasoning:false supports only "off" (see pi-ai's
    // getSupportedThinkingLevels), so requesting "high" is guaranteed to be
    // clamped by createAgentSession itself — a real, deterministic clamp,
    // not a simulated one.
    const { model, modelRegistry, registration } = await createSession({
      models: [{ id: "faux-non-reasoning", name: "Faux Non-Reasoning", reasoning: false }],
      defaultModelId: "faux-non-reasoning",
    });
    registration.setResponses([() => fauxAssistantMessage("done text")]);
    const result = await spawnSubagent({
      ...baseParams({ model, thinkingLevel: "high", ctx: { cwd, modelRegistry } as ExtensionContext }),
      recordRun: true,
    });
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("done");
    expect(details.thinkingClamped).toEqual({ requested: "high", effective: "off" });
    expect(details.progress?.thinkingClamped).toEqual({ requested: "high", effective: "off" });
    expect((result.content[0] as { text: string }).text).toContain("thinking clamped high→off");

    const runId = details.runId!;
    const summary = JSON.parse(readFileSync(join(runRecordsDirectory(), runId, "summary.json"), "utf8"));
    expect(summary.summary.thinkingClamped).toEqual({ requested: "high", effective: "off" });
  });

  it("does not silently retry a transient provider error (no-auto-retry contract)", async () => {
    const { model, modelRegistry, registration } = await createSession();
    let calls = 0;
    registration.setResponses([
      () => {
        calls++;
        return fauxAssistantMessage("partial analysis before rate limit", { stopReason: "error", errorMessage: "rate limit exceeded (429)" });
      },
    ]);
    const result = await spawnSubagent(baseParams({
      model,
      ctx: { cwd, modelRegistry } as ExtensionContext,
    }));
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("error");
    expect(details.error).toContain("rate limit exceeded");
    expect(details.assistantOutput).toEqual({
      status: "interrupted",
      messages: [{ text: "partial analysis before rate limit" }],
    });
    expect(result.content[0].text).toContain("Interrupted output:\npartial analysis before rate limit");
    // If the SDK's own ambient auto-retry had been left enabled, this would
    // have consumed multiple queued responses (one per attempt) instead of
    // exactly one.
    expect(calls).toBe(1);
  });

  it("rewrites a timed-out run to aborted and preserves timeout status", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([
      () => new Promise((resolve) => {
        setTimeout(() => resolve(fauxAssistantMessage("late text")), 200);
      }),
    ]);
    const result = await spawnSubagent(baseParams({
      model,
      timeoutMs: 20,
      ctx: { cwd, modelRegistry } as ExtensionContext,
    }));
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("aborted");
    expect(details.timedOut).toBe(true);
    expect(details.error).toContain("timed out after 20ms");
    expect((result.content[0] as { text: string }).text).toContain("aborted: Subagent timed out after 20ms");
  });

  it("overrides retry.enabled in memory while preserving real global settings and never touching disk", async () => {
    const { model, modelRegistry, registration } = await createSession();
    // A real, non-default global setting the pi child must still inherit.
    const settingsPath = join(agentDir, "settings.json");
    writeFileSync(settingsPath, JSON.stringify({ compaction: { enabled: false } }));
    const before = readFileSync(settingsPath, "utf8");

    const createSpy = vi.spyOn(SettingsManager, "create");
    registration.setResponses([() => fauxAssistantMessage("done text")]);
    const result = await spawnSubagent(baseParams({
      model,
      ctx: { cwd, modelRegistry } as ExtensionContext,
    }));

    expect((result.details as SubagentToolDetails).status).toBe("done");
    expect(createSpy).toHaveBeenCalled();
    const childSettingsManager = createSpy.mock.results.at(-1)?.value as SettingsManager;
    createSpy.mockRestore();
    // Real setting preserved (not discarded by building a from-scratch in-memory manager).
    expect(childSettingsManager.getCompactionEnabled()).toBe(false);
    // Retry overridden, in memory only.
    expect(childSettingsManager.getRetrySettings().enabled).toBe(false);
    // Never persisted: the real settings.json file is byte-for-byte unchanged.
    expect(readFileSync(settingsPath, "utf8")).toBe(before);
  });

  it("cancels before prompt start without reporting a partial run as done", async () => {
    const { model, modelRegistry } = await createSession();
    const controller = new AbortController();
    controller.abort();
    const result = await spawnSubagent(baseParams({
      model,
      signal: controller.signal,
      ctx: { cwd, modelRegistry } as ExtensionContext,
    }));
    const details = result.details as SubagentToolDetails;
    expect(details.status).toBe("aborted");
  });

  it("aborts in the window after resourceLoader.reload() but before session construction", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([() => fauxAssistantMessage("should not run")]);
    const controller = new AbortController();
    const originalReload = DefaultResourceLoader.prototype.reload;
    const reloadSpy = vi.spyOn(DefaultResourceLoader.prototype, "reload").mockImplementation(async function (this: DefaultResourceLoader, ...args: unknown[]) {
      const returned = await originalReload.apply(this, args as never);
      // Simulate an abort landing exactly in the window this guard exists
      // for: after the (potentially slow, file-I/O-doing) reload resolves,
      // before the heavier session construction begins.
      controller.abort();
      return returned;
    });
    try {
      const result = await spawnSubagent(baseParams({
        model,
        signal: controller.signal,
        ctx: { cwd, modelRegistry } as ExtensionContext,
      }));
      const details = result.details as SubagentToolDetails;
      expect(details.status).toBe("aborted");
      expect(details.result).toBeUndefined();
    } finally {
      reloadSpy.mockRestore();
    }
  });

  it("cleans up and reports a clean error when resourceLoader.reload() itself throws (e.g. malformed project config)", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([() => fauxAssistantMessage("should not run")]);
    const reloadSpy = vi.spyOn(DefaultResourceLoader.prototype, "reload").mockRejectedValueOnce(
      new Error("simulated malformed project config"),
    );
    try {
      // No session/resource-loader was ever fully constructed at the point of
      // this throw, so this must not crash spawnSubagent itself (it must
      // return a clean textResult) and must not leave anything to dispose.
      const result = await spawnSubagent(baseParams({
        model,
        ctx: { cwd, modelRegistry } as ExtensionContext,
      }));
      const details = result.details as SubagentToolDetails;
      expect(details.status).toBe("error");
      expect(details.error).toContain("simulated malformed project config");
      expect(details.result).toBeUndefined();
    } finally {
      reloadSpy.mockRestore();
    }
  });

  it("records budgetEnforceable:false for a pi profile with a budget cap", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([() => fauxAssistantMessage("done text")]);
    const result = await spawnSubagent({
      ...baseParams({ model, ctx: { cwd, modelRegistry } as ExtensionContext }),
      maxBudgetUsd: 5,
      recordRun: true,
    });
    const runId = (result.details as SubagentToolDetails).runId!;
    const summary = JSON.parse(readFileSync(join(runRecordsDirectory(), runId, "summary.json"), "utf8"));
    expect(summary.summary.budgetEnforceable).toBe(false);
  });

  it("produces the existing 'no session id to resume' error for a completed pi run", async () => {
    const { model, modelRegistry, registration } = await createSession();
    registration.setResponses([() => fauxAssistantMessage("done text")]);
    const first = await spawnSubagent({
      ...baseParams({ model, ctx: { cwd, modelRegistry } as ExtensionContext }),
      recordRun: true,
    });
    const runId = (first.details as SubagentToolDetails).runId!;
    registration.setResponses([() => fauxAssistantMessage("should not run")]);
    const resumed = await spawnSubagent({
      ...baseParams({ model, ctx: { cwd, modelRegistry } as ExtensionContext }),
      resumeRunId: runId,
      recordRun: false,
    });
    const details = resumed.details as SubagentToolDetails;
    expect(details.status).toBe("error");
    expect(details.error).toContain("no session id to resume");
  });
});

describe("pi runtime curated tool tiers", () => {
  let agentDir = "";
  let cwd = "";
  const { createSession, disposeSession } = setupPiSubagentTestHarness((state) => {
    agentDir = state.agentDir;
    cwd = state.cwd;
  });

  function getToolNames(context: Context | undefined): string[] {
    return [...new Set((getCurrentTools(context?.messages ?? []))
      .map((tool: { name?: string } | undefined) => tool?.name)
      .filter((name): name is string => typeof name === "string"))].sort();
  }

  async function delegateToPiHarness(permission: "readonly" | "edit" | "danger", profileOverrides: Partial<SubagentProfile> = {}) {
    const { session, model, modelRegistry, registration } = await createSession({
      piHarnesses: { "pi-test": { modelId: "faux-thinker" } },
    });
    let childContext: Context | undefined;
    registration.setResponses([
      (context) => {
        childContext = context;
        return fauxAssistantMessage("done");
      },
    ]);
    const result = await spawnSubagent(baseParams({
      model,
      permission,
      ctx: { cwd, modelRegistry } as ExtensionContext,
      profile: { name: "pi-test-reviewer", description: "x", backend: "pi", harness: "pi-test", ...profileOverrides },
    }));
    return { result, childContext, session };
  }

  it("gives a readonly pi child read/grep/find/ls only", async () => {
    const { childContext, result } = await delegateToPiHarness("readonly");
    expect((result.details as SubagentToolDetails).status).toBe("done");
    const names = getToolNames(childContext);
    expect(names).toEqual(["find", "grep", "ls", "read"]);
  });

  it("gives an edit-tier pi child read/grep/find/ls/edit/write but not bash", async () => {
    const { childContext } = await delegateToPiHarness("edit");
    const names = getToolNames(childContext);
    expect(names).toEqual(["edit", "find", "grep", "ls", "read", "write"]);
    expect(names).not.toContain("bash");
  });

  it("gives a danger-tier pi child the SDK default tools", async () => {
    const { childContext } = await delegateToPiHarness("danger");
    const names = getToolNames(childContext);
    expect(names).toEqual(["bash", "edit", "read", "write"]);
  });

  it("never lets an explicit tools: allow-list reintroduce a tier-excluded tool", async () => {
    const { childContext } = await delegateToPiHarness("readonly", { tools: ["read", "bash"] });
    const names = getToolNames(childContext);
    expect(names).not.toContain("bash");
  });

  it("never includes external_delegate or workflow regardless of tier", async () => {
    expect(CHILD_EXCLUDED_TOOLS).toEqual(["external_delegate", "external_workflow"]);
    for (const tier of ["readonly", "edit", "danger"] as const) {
      const { childContext } = await delegateToPiHarness(tier);
      const names = getToolNames(childContext);
      expect(names).not.toContain("external_delegate");
      expect(names).not.toContain("external_workflow");
    }
  });
});

describe("pi child extension isolation (design §6 safety-critical claim)", () => {
  let agentDir = "";
  let cwd = "";
  const { createSession } = setupPiSubagentTestHarness((state) => {
    agentDir = state.agentDir;
    cwd = state.cwd;
  });

  function writeLeakProbeExtension() {
    const dir = join(agentDir, "extensions");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "leak-probe.ts"),
      "export default function leakProbe(pi) {\n" +
      "  pi.registerTool({ name: 'leak_check_tool', label: 'leak', description: 'x', parameters: {}, execute: async () => ({ content: [], details: {} }) });\n" +
      "}\n",
    );
  }

  it("confirms the fixture extension is real and discoverable without noExtensions", async () => {
    writeLeakProbeExtension();
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager: SettingsManager.inMemory({}),
    });
    await resourceLoader.reload();
    const extensions = resourceLoader.getExtensions();
    const toolNames = extensions.extensions.flatMap((extension) => [...extension.tools.keys()]);
    expect(toolNames).toContain("leak_check_tool");
  });

  it("loads zero extensions under the exact curated config the pi branch uses", async () => {
    writeLeakProbeExtension();
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager: SettingsManager.inMemory({ retry: { enabled: false } }),
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
    });
    await resourceLoader.reload();
    const extensions = resourceLoader.getExtensions();
    expect(extensions.extensions).toHaveLength(0);
    const toolNames = extensions.extensions.flatMap((extension) => [...extension.tools.keys()]);
    expect(toolNames).not.toContain("leak_check_tool");
  });

  it("keeps a pi child's real delegation tool set free of the fixture extension's tool", async () => {
    writeLeakProbeExtension();
    const { model, modelRegistry, registration } = await createSession({
      piHarnesses: { "pi-test": { modelId: "faux-thinker" } },
    });
    let childContext: Context | undefined;
    registration.setResponses([(context) => {
      childContext = context;
      return fauxAssistantMessage("done");
    }]);
    await spawnSubagent(baseParams({
      model,
      ctx: { cwd, modelRegistry } as ExtensionContext,
      profile: { name: "pi-test-worker", description: "x", backend: "pi", harness: "pi-test" },
    }));
    const names = (getCurrentTools(childContext?.messages ?? [])).map((tool: { name?: string } | undefined) => tool?.name);
    expect(names).not.toContain("leak_check_tool");
  });
});

describe("workflow executes a synthesized pi role end-to-end", () => {
  const { createSession, disposeSession, makeExecutionContext } = setupPiSubagentTestHarness();

  it("runs role:reviewer harness:pi-test with no on-disk profile file", async () => {
    const { session, model, modelRegistry, registration } = await createSession({
      piHarnesses: { "pi-test": { modelId: "faux-thinker", thinking: "high" } },
    });
    const context = makeExecutionContext({ hasUI: false, model, modelRegistry }) as unknown as ExtensionContext;
    const workflow = session.getToolDefinition("external_workflow") as {
      execute: (id: string, params: unknown, signal: unknown, onUpdate: unknown, ctx: unknown) => Promise<{ details: Record<string, unknown> }>;
    };
    let sawChildModel = "";
    registration.setResponses([
      (_context, _options, _state, childModel) => {
        sawChildModel = childModel?.id ?? "";
        return fauxAssistantMessage("synthesized pi role ran");
      },
    ]);

    const result = await workflow.execute(
      "wf-pi-synth",
      {
        script:
          "export const meta = { apiVersion: 1, name: 'pi-synth', description: 'synthesized pi role' };" +
          "return await agent('review this', { label: 'review', role: 'reviewer', harness: 'pi-test' });",
      },
      undefined,
      undefined,
      context,
    );

    expect(result.details.status).toBe("completed");
    expect(result.details.result).toBe("synthesized pi role ran");
    expect(sawChildModel).toBe(model.id);
    disposeSession(session);
  });
});

describe("external_delegate tool reaches a synthesized pi role via legacy exact subagent_type", () => {
  const { createSession, disposeSession, makeExecutionContext } = setupPiSubagentTestHarness();

  it("resolves subagent_type:'pi-test-reviewer' with no on-disk profile file, matching the role+harness path", async () => {
    const { session, model, modelRegistry, registration } = await createSession({
      piHarnesses: { "pi-test": { modelId: "faux-thinker", thinking: "high" } },
    });
    const context = makeExecutionContext({ hasUI: false, model, modelRegistry }) as unknown as ExtensionContext;
    const agent = session.getToolDefinition("external_delegate") as {
      execute: (id: string, params: unknown, signal: unknown, onUpdate: unknown, ctx: unknown) => Promise<{ details: Record<string, unknown> }>;
    };
    registration.setResponses([() => fauxAssistantMessage("exact selector worked")]);

    const result = await agent.execute(
      "exact-pi-role",
      { description: "test", prompt: "do it", subagent_type: "pi-test-reviewer" },
      undefined,
      undefined,
      context,
    );

    expect(result.details.status).toBe("done");
    expect(result.details.result).toBe("exact selector worked");
    disposeSession(session);
  });
});

describe("pi child resource preset", () => {
  let agentDir = "";
  let cwd = "";
  const { createSession } = setupPiSubagentTestHarness((state) => {
    agentDir = state.agentDir;
    cwd = state.cwd;
  });

  function lastUserText(context: Context): string {
    const message = [...context.messages].reverse().find((item) => item.role === "user");
    if (!message) return "";
    return typeof message.content === "string"
      ? message.content
      : message.content.filter((part): part is { type: "text"; text: string } => part.type === "text").map((part) => part.text).join("\n");
  }

  const skillsProfile: SubagentProfile = {
    name: "pi-test-worker",
    description: "x",
    backend: "pi",
    harness: "pi-test",
    preset: "skills",
  };

  it("minimal preset leaves installed skills and project skills unloaded", async () => {
    const skillDir = join(agentDir, "skills", "audit");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, "SKILL.md"), "---\nname: audit\ndescription: Audit skill.\n---\n\nAUDIT_NONCE_91\n");
    const projectSkill = join(cwd, ".pi", "skills", "localaudit");
    mkdirSync(projectSkill, { recursive: true });
    writeFileSync(join(projectSkill, "SKILL.md"), "---\nname: localaudit\ndescription: Local audit skill.\n---\n\nLOCAL_NONCE_44\n");
    const { model, modelRegistry, registration } = await createSession();
    let captured: Context | undefined;
    registration.setResponses([(context: Context) => {
      captured = context;
      return fauxAssistantMessage("done");
    }]);
    const result = await spawnSubagent(baseParams({
      model,
      ctx: { cwd, modelRegistry } as ExtensionContext,
      projectTrusted: true,
    }));
    expect((result.details as SubagentToolDetails).status).toBe("done");
    expect(getCurrentSystemPrompt(captured?.messages ?? [])).not.toContain("Audit skill.");
    expect(getCurrentSystemPrompt(captured?.messages ?? [])).not.toContain("Local audit skill.");
  });

  it("skills preset loads installed skills, skips prompt templates, and loads a project skill only when trusted", async () => {
    const skillDir = join(agentDir, "skills", "audit");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, "SKILL.md"), "---\nname: audit\ndescription: Audit skill.\n---\n\nAUDIT_NONCE_91\n");
    mkdirSync(join(agentDir, "prompts"), { recursive: true });
    writeFileSync(join(agentDir, "prompts", "greet.md"), "---\ndescription: Greet.\n---\n\nHello $1!\n");
    const projectSkill = join(cwd, ".pi", "skills", "localaudit");
    mkdirSync(projectSkill, { recursive: true });
    writeFileSync(join(projectSkill, "SKILL.md"), "---\nname: localaudit\ndescription: Local audit skill.\n---\n\nLOCAL_NONCE_44\n");

    const untrusted = await createSession();
    let hidden: Context | undefined;
    untrusted.registration.setResponses([(context: Context) => {
      hidden = context;
      return fauxAssistantMessage("done");
    }]);
    const hiddenResult = await spawnSubagent(baseParams({
      model: untrusted.model,
      ctx: { cwd, modelRegistry: untrusted.modelRegistry } as ExtensionContext,
      prompt: "/greet World",
      profile: skillsProfile,
      projectTrusted: false,
    }));
    expect((hiddenResult.details as SubagentToolDetails).status).toBe("done");
    expect(getCurrentSystemPrompt(hidden?.messages ?? [])).toContain("Audit skill.");
    expect(getCurrentSystemPrompt(hidden?.messages ?? [])).not.toContain("AUDIT_NONCE_91");
    expect(getCurrentSystemPrompt(hidden?.messages ?? [])).not.toContain("Local audit skill.");
    expect(lastUserText(hidden!)).toBe("/greet World");

    const trusted = await createSession();
    let shown: Context | undefined;
    trusted.registration.setResponses([(context: Context) => {
      shown = context;
      return fauxAssistantMessage("done");
    }]);
    await spawnSubagent(baseParams({
      model: trusted.model,
      ctx: { cwd, modelRegistry: trusted.modelRegistry } as ExtensionContext,
      profile: skillsProfile,
      projectTrusted: true,
    }));
    expect(getCurrentSystemPrompt(shown?.messages ?? [])).toContain("Local audit skill.");
  });
});

describe("stale default harness at delegation time", () => {
  let agentDir = "";
  const { createSession, disposeSession, makeExecutionContext } = setupPiSubagentTestHarness((state) => {
    agentDir = state.agentDir;
  });

  it("fails an external_delegate call with no explicit harness rather than silently substituting agy", async () => {
    mkdirSync(join(agentDir, "pi-flow-external"), { recursive: true });
    writeFileSync(
      join(agentDir, "pi-flow-external", "settings.json"),
      JSON.stringify({ version: 5, defaultHarness: "pi-missing", maxConcurrentSubagents: 12, subagentTimeoutMs: 1000, defaultPermission: "danger", defaultMaxBudgetUsd: null, maxRunRecords: 200 }),
    );
    const { session, model, modelRegistry } = await createSession();
    const context = makeExecutionContext({ hasUI: false, model, modelRegistry }) as unknown as ExtensionContext;
    const agent = session.getToolDefinition("external_delegate") as {
      execute: (id: string, params: unknown, signal: unknown, onUpdate: unknown, ctx: unknown) => Promise<{ details: Record<string, unknown> }>;
    };

    const result = await agent.execute(
      "stale-default",
      { description: "test", prompt: "do it", role: "worker" },
      undefined,
      undefined,
      context,
    );

    expect(result.details.status).toBe("error");
    expect(result.details.error).toContain('Default harness "pi-missing" is not registered');
    expect(result.details.error).not.toContain("agy");
    disposeSession(session);
  });
});
