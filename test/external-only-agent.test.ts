import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { SessionManager, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { restoreRenamedLaunchers } from "../src/pi-subagent.ts";
import { setupPiSubagentTestHarness } from "./helpers/pi-subagent-harness.ts";

describe("external-only external_delegate policy", () => {
  const { createSession, disposeSession } = setupPiSubagentTestHarness();

  it("rejects an unknown exact profile instead of sending the caller to native subagents", async () => {
    const { session, registration } = await createSession();
    let rootContinuation = "";
    registration.setResponses([
      fauxAssistantMessage([fauxToolCall("external_delegate", {
        description: "Explore repo",
        subagent_type: "explorer",
        prompt: "Map the repository.",
      })], { stopReason: "toolUse" }),
      (context) => {
        rootContinuation = JSON.stringify(context.messages);
        return fauxAssistantMessage("reported");
      },
    ]);

    await session.prompt("Use the old explorer profile.");

    expect(rootContinuation).toContain("Unknown external subagent_type");
    expect(rootContinuation).not.toContain("native subagent");
    disposeSession(session);
  });
});

describe("tool loadout restored from a pre-rename transcript", () => {
  const { createSession } = setupPiSubagentTestHarness();
  const builtins = ["read", "bash", "edit", "write"];

  // Pi restores the transcript loadout when it opens a saved session, and again
  // on tree navigation after extensions are bound. `tools` reaches both Pi and
  // the extension, as `--tools` does.
  async function restoredLoadouts(
    transcriptToolNames: string[],
    options: { transcriptRemovedToolNames?: string[]; tools?: string[] } = {},
  ) {
    const argv = process.argv;
    if (options.tools) process.argv = [...argv, "--tools", options.tools.join(",")];
    try {
      const { session } = await createSession({
        transcriptToolNames,
        transcriptRemovedToolNames: options.transcriptRemovedToolNames,
        tools: options.tools,
      });
      const opened = session.getActiveToolNames();
      await session.navigateTree(session.sessionManager.getEntries()[0].id);
      return { opened, afterTree: session.getActiveToolNames() };
    } finally {
      process.argv = argv;
    }
  }

  it("activates renamed launchers and keeps wizard-only creator tools inactive across tree navigation", async () => {
    const { opened, afterTree } = await restoredLoadouts([...builtins, "Agent", "workflow"]);
    for (const active of [opened, afterTree]) {
      expect(active).toEqual(expect.arrayContaining(["external_delegate", "external_workflow"]));
      expect(active).not.toContain("pi_flow_role_create");
      expect(active).not.toContain("pi_flow_harness_create");
    }
  });

  it("keeps launchers explicitly removed in the transcript off across open and tree navigation", async () => {
    const partial = await restoredLoadouts([...builtins, "Agent", "external_help"], {
      transcriptRemovedToolNames: ["external_workflow"],
    });
    for (const active of [partial.opened, partial.afterTree]) {
      expect(active).toContain("external_delegate");
      expect(active).not.toContain("external_workflow");
    }

    const none = await restoredLoadouts([...builtins, "external_help", "external_runs"], {
      transcriptRemovedToolNames: ["external_delegate", "external_workflow"],
    });
    for (const active of [none.opened, none.afterTree]) {
      expect(active).not.toContain("external_delegate");
      expect(active).not.toContain("external_workflow");
    }
  });

  it("keeps a launcher excluded by a --tools modifier off on open", async () => {
    const { opened } = await restoredLoadouts([...builtins, "Agent", "workflow"], { tools: ["-external_delegate"] });
    expect(opened).not.toContain("external_delegate");
    expect(opened).toContain("external_workflow");
  });

  it("restoreRenamedLaunchers activates only unmentioned legacy replacements and respects toolsRemoved and CLI exclusions", () => {
    function runRestore(
      toolsAdded: string[],
      { toolsRemoved = [], initialActive = [...builtins], argv = ["node", "pi"] }: { toolsRemoved?: string[]; initialActive?: string[]; argv?: string[] } = {},
    ) {
      const sessionManager = SessionManager.inMemory();
      sessionManager.appendMessage({
        role: "system",
        content: "",
        toolsAdded: toolsAdded.map((name) => ({ name, description: name, parameters: { type: "object", properties: {} } })),
        ...(toolsRemoved.length > 0 ? { toolsRemoved: toolsRemoved.map((name) => ({ name })) } : {}),
        timestamp: Date.now(),
      } as Parameters<typeof sessionManager.appendMessage>[0]);
      let active = [...initialActive];
      const pi = {
        getActiveTools: () => active,
        setActiveTools: (names: string[]) => { active = names; },
      } as unknown as ExtensionAPI;
      restoreRenamedLaunchers(pi, { sessionManager } as unknown as ExtensionContext, argv);
      return active;
    }

    expect(runRestore([...builtins, "Agent", "external_help"])).toEqual([...builtins, "external_delegate"]);
    expect(runRestore([...builtins, "Agent"], { toolsRemoved: ["external_delegate"] })).toEqual(builtins);
    expect(runRestore([...builtins, "Agent", "workflow"], { argv: ["node", "pi", "--tools", "-external_delegate"] }))
      .toEqual([...builtins, "external_workflow"]);
  });
});
