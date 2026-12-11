import { Type, type Static } from "typebox";
import { EXTERNAL_DELEGATE_TOOL, EXTERNAL_WORKFLOW_TOOL } from "../tool-names.ts";
import { contractEnvelope, stringEnum, strings } from "./envelope.ts";
import { EXTERNAL_RUNS_ACTION_SPECS } from "./runs.ts";
import { formatWorkflowHelpersLine, WORKFLOW_HELPERS } from "./workflow.ts";

export const EXTERNAL_HELP_TOOL = "external_help" as const;
export const EXTERNAL_HELP_TOPICS = ["usage", "roles", "permissions", "workflow", "contracts", "capabilities"] as const;
export const PUBLIC_TOOL_NAMES = [
  EXTERNAL_DELEGATE_TOOL,
  EXTERNAL_WORKFLOW_TOOL,
  "external_runs",
  EXTERNAL_HELP_TOOL,
] as const;

export type PublicToolName = (typeof PUBLIC_TOOL_NAMES)[number];

/** Maximum UTF-8 byte budget for both `content` text and serialized `data` on the contracts index. */
export const CONTRACT_INDEX_MAX_BYTES = 1536;

export const externalHelpParameters = Type.Object({
  topic: stringEnum(EXTERNAL_HELP_TOPICS, {
    description:
      "Help topic: usage playbook, role descriptions/configured profile availability, harness permissions, workflow syntax and saved workflows, public tool contracts, or per-harness capabilities.",
  }),
  harness: Type.Optional(Type.String({
    description:
      "Optional harness filter for roles, permissions, or capabilities: agy, claude, codex, or a registered pi-* harness. Omit on capabilities for the compact index. usage, workflow, and contracts describe every harness.",
  })),
  tool: Type.Optional(Type.String({
    description:
      "Optional public tool name for topic 'contracts': external_delegate, external_workflow, external_runs, or external_help. Omit for the compact contracts index.",
  })),
});

export type ExternalHelpParams = Static<typeof externalHelpParameters>;

export const contractIndexToolSchema = Type.Object({
  name: strings(...PUBLIC_TOOL_NAMES),
  actions: Type.Array(Type.String()),
  contractVersion: Type.Literal(1),
  purpose: Type.String(),
  registered: Type.Boolean(),
});

export const contractIndexSchema = Type.Object({
  contractVersion: Type.Literal(1),
  tools: Type.Array(contractIndexToolSchema),
  rules: Type.Array(Type.String()),
  nativeDiscovery: Type.String(),
});

export type ContractIndex = Static<typeof contractIndexSchema>;

export const workflowHelpersSchema = Type.Object({
  functions: Type.Object({
    agent: Type.String(),
    parallel: Type.String(),
    pipeline: Type.String(),
    phase: Type.String(),
    log: Type.String(),
  }),
  globals: Type.Array(Type.String()),
  agentOptions: Type.Array(Type.String()),
});

export const toolContractDetailSchema = Type.Object({
  tool: strings(...PUBLIC_TOOL_NAMES),
  contractVersion: Type.Literal(1),
  registered: Type.Boolean(),
  actions: Type.Array(Type.String()),
  purpose: Type.String(),
  semantics: Type.Array(Type.String()),
  helpers: Type.Optional(workflowHelpersSchema),
});

export type ToolContractDetail = Static<typeof toolContractDetailSchema>;

const proseTopicDataSchema = Type.Object({
  topic: strings("usage", "roles", "permissions", "workflow"),
  harness: Type.Optional(Type.String()),
  tool: Type.Optional(Type.String()),
  text: Type.String(),
});

const contractsTopicDataSchema = Type.Union([
  Type.Object({
    topic: Type.Literal("contracts"),
    index: contractIndexSchema,
  }),
  Type.Object({
    topic: Type.Literal("contracts"),
    tool: strings(...PUBLIC_TOOL_NAMES),
    contract: toolContractDetailSchema,
  }),
]);

export const permissionTierCapabilitySchema = Type.Object({
  supported: Type.Boolean(),
  enforced: Type.Boolean(),
  caveat: Type.Optional(Type.String()),
  tools: Type.Optional(Type.Array(Type.String())),
});

export const capabilityRecordSchema = Type.Object({
  harness: Type.String(),
  backend: strings("agy", "claude", "codex", "pi"),
  boundary: strings("external_cli", "pi_sdk"),
  configuration: Type.Object({
    state: strings("built_in", "registered", "invalid"),
    enabled: Type.Boolean(),
    diagnostics: Type.Optional(Type.Array(Type.String())),
    model: Type.Optional(Type.String()),
    thinking: Type.Optional(Type.String()),
    preset: Type.Optional(strings("minimal", "skills")),
  }),
  readiness: Type.Literal("not_probed"),
  workflowChildSchema: Type.Object({
    support: strings("supported", "unsupported"),
    mechanism: strings("cli_flag", "schema_file", "injected_tool", "none"),
  }),
  resume: Type.Object({
    support: strings("supported", "unsupported"),
    mechanism: Type.Optional(Type.String()),
    conditions: Type.Array(Type.String()),
  }),
  budget: strings("enforced", "not_enforced"),
  cost: Type.Object({
    kind: strings("native", "estimated", "partial", "unknown"),
    conditions: Type.Array(Type.String()),
  }),
  retries: Type.Object({
    extension: strings("none", "once_on_infrastructure"),
    native: strings("none", "internal", "unknown"),
  }),
  nestedAgentDetection: Type.Boolean(),
  permissions: Type.Object({
    default: strings("readonly", "edit", "danger"),
    tiers: Type.Object({
      readonly: permissionTierCapabilitySchema,
      edit: permissionTierCapabilitySchema,
      danger: permissionTierCapabilitySchema,
    }),
    caveats: Type.Array(Type.String()),
  }),
  context: Type.Object({
    modes: Type.Union([
      Type.Tuple([Type.Literal("none")]),
      Type.Tuple([Type.Literal("none"), Type.Literal("recent"), Type.Literal("full")]),
    ]),
    maxBytes: Type.Integer({ minimum: 1 }),
    resumeConflict: Type.Literal(true),
  }),
  resources: Type.Optional(
    Type.Object({
      skills: strings("none", "user", "user_and_project"),
      extensions: Type.Literal("none"),
      promptTemplates: Type.Literal("none"),
      themes: Type.Literal("none"),
    }),
  ),
});

export type CapabilityRecordSchema = Static<typeof capabilityRecordSchema>;

const capabilitiesTopicDataSchema = Type.Object({
  topic: Type.Literal("capabilities"),
  harness: Type.Optional(Type.String()),
  harnesses: Type.Array(capabilityRecordSchema),
});

export const externalHelpOutputSchema = contractEnvelope(
  EXTERNAL_HELP_TOOL,
  Type.Literal("help"),
  Type.Union([proseTopicDataSchema, contractsTopicDataSchema, capabilitiesTopicDataSchema]),
  Type.Null(),
);

export type ExternalHelpReceipt = Static<typeof externalHelpOutputSchema>;

export const CONTRACT_INDEX_RULES = [
  "Check receipt.ok on every call; expected failures resolve with ok:false and error:{code,message}.",
  "Host schema validation, tool_call blocks, interrupted waits, and unexpected bugs still throw.",
  "Canonical output is inline (<=16 KiB UTF-8 JSON after redaction) or delivery:'reference' via refs.final.",
  "Background ok:true means accepted, not finished; supervise with external_runs.",
  "Follow cursors to completion; concatenate JSON page fragments before parsing.",
  "Operation ok, target state.outcome, and task acceptance are distinct: inspecting or waiting on a failed run is ok:true.",
] as const;

export const CONTRACT_NATIVE_DISCOVERY_NOTE =
  "Use native searchTools/describeTool for TS declarations; pass tool:'<name>' here for behavioral semantics.";

export interface PublicToolSpec {
  tool: PublicToolName;
  contractVersion: 1;
  actions: readonly string[];
  purpose: string;
  semantics: readonly string[];
  helpers?: typeof WORKFLOW_HELPERS;
}

export const PUBLIC_TOOLS: Record<PublicToolName, PublicToolSpec> = {
  [EXTERNAL_DELEGATE_TOOL]: {
    tool: EXTERNAL_DELEGATE_TOOL,
    contractVersion: 1,
    actions: ["delegate"],
    purpose: "Delegate one task to an external CLI or registered Pi role.",
    semantics: [
      "Select role (with optional harness) or legacy exact subagent_type, never both; subagent_type also forbids harness.",
      "Foreground ok:true means the child settled with status:'done' and a non-empty canonical result; background ok:true means accepted and registered.",
      "Foreground child failure, cancellation, or timeout resolves with ok:false, error.code set to that outcome, and data.run preserved for inspection.",
      "Pre-registration validation/configuration failures resolve with ok:false and data.run:null.",
      "Canonical output is inline up to 16 KiB UTF-8 JSON after secret redaction (warning 'output_redacted' when changed), else delivery:'reference' via refs.final.",
      "Context sharing ({mode:'recent',turns} or {mode:'full'}) excludes thinking, system instructions, and pending calls, rejects images/>1 MiB, and cannot combine with resume.",
    ],
  },
  [EXTERNAL_WORKFLOW_TOOL]: {
    tool: EXTERNAL_WORKFLOW_TOOL,
    contractVersion: 1,
    actions: ["run"],
    purpose: "Run trusted JS orchestration across external roles.",
    semantics: [
      "Provide exactly one non-empty source: script, name, or scriptPath; resumeFromRunId requires scriptPath.",
      "Every script starts with export const meta = { apiVersion: 1, name, description }, calls agent() at least once, awaits every started call, and returns JSON-serializable data.",
      "Foreground ok:true means the workflow root succeeded; if the script caught child failures, children.failed > 0 and warnings includes 'handled_child_failures'.",
      "Uncaught child failures or fatal errors resolve with ok:false and keep data.run; pre-registration source/script failures return data.run:null.",
      "All workflow children share one frozen invocation-time catalog and parent-context snapshot; earlier child results must be passed explicitly in prompts.",
    ],
    helpers: WORKFLOW_HELPERS,
  },
  external_runs: {
    tool: "external_runs",
    contractVersion: 1,
    actions: ["list", "inspect", "wait", "cancel"],
    purpose: "List, inspect, wait for, or cancel session-owned runs.",
    semantics: [
      "ok:true means the supervision operation succeeded, even when an inspected or waited target run failed, was cancelled, or timed out.",
      ...EXTERNAL_RUNS_ACTION_SPECS.map((spec) => `${spec.label}: required [${spec.required.join(", ")}], optional [${spec.optional.join(", ") || "none"}]. ${spec.rule}`),
      "Batch inspect measures each entry in both legacy text and structured JSON against limitBytes; if one entry cannot fit, it returns ok:false with code 'page_too_small'.",
      "Single inspect returns page:{text,encoding,complete,nextCursor?}; concatenate all pages of a JSON cursor sequence before parsing, and note output/diagnostics join messages with '\\n'.",
      "wait spends its structured limitBytes copy in request order for in-memory non-truncated results (<=16 KiB JSON); all other and durable results use delivery:'reference'.",
      "Interrupting wait throws 'Run wait aborted' without cancelling pending runs.",
    ],
  },
  [EXTERNAL_HELP_TOOL]: {
    tool: EXTERNAL_HELP_TOOL,
    contractVersion: 1,
    actions: ["help"],
    purpose: "Read-only help for usage, roles, permissions, workflows, contracts, and capabilities.",
    semantics: [
      "Read-only discovery: spawns no CLIs, reads no credentials, calls no providers, and writes no files.",
      "Blank/whitespace harness and tool placeholders normalize to omitted (#62).",
      "Unknown harness on roles/permissions/capabilities or unknown tool on contracts returns ok:false with code 'selection_invalid' and data:null.",
      "Prose topics (usage, roles, permissions, workflow) return data:{topic, harness?, text}; contracts returns data:{topic:'contracts', index} or data:{topic:'contracts', tool, contract}; capabilities returns data:{topic:'capabilities', harness?, harnesses}.",
      "Capability readiness is always 'not_probed' (configuration does not prove installation or authentication); every harness returns PublicRun receipts while workflowChildSchema describes workflow agent({ schema }) support.",
    ],
  },
};

export function buildContractIndex(workflowEnabled: boolean): ContractIndex {
  return {
    contractVersion: 1,
    tools: PUBLIC_TOOL_NAMES.map((name) => {
      const spec = PUBLIC_TOOLS[name];
      return {
        name: spec.tool,
        actions: [...spec.actions],
        contractVersion: spec.contractVersion,
        purpose: spec.purpose,
        registered: name === EXTERNAL_WORKFLOW_TOOL ? workflowEnabled : true,
      };
    }),
    rules: [...CONTRACT_INDEX_RULES],
    nativeDiscovery: CONTRACT_NATIVE_DISCOVERY_NOTE,
  };
}

export function formatContractIndex(index: ContractIndex): string {
  const toolLines = index.tools.map(
    (tool) => `- ${tool.name} [${tool.actions.join(", ")}] (${tool.registered ? "registered" : "disabled"}): ${tool.purpose}`,
  );
  const ruleLines = index.rules.map((rule) => `- ${rule}`);
  return [
    `Flow public contracts (contractVersion ${index.contractVersion}):`,
    ...toolLines,
    "",
    "Rules:",
    ...ruleLines,
    "",
    index.nativeDiscovery,
  ].join("\n");
}

export function buildToolContractDetail(tool: PublicToolName, workflowEnabled: boolean): ToolContractDetail {
  const spec = PUBLIC_TOOLS[tool];
  return {
    tool: spec.tool,
    contractVersion: spec.contractVersion,
    registered: tool === EXTERNAL_WORKFLOW_TOOL ? workflowEnabled : true,
    actions: [...spec.actions],
    purpose: spec.purpose,
    semantics: [...spec.semantics],
    ...(spec.helpers
      ? {
          helpers: {
            functions: { ...spec.helpers.functions },
            globals: [...spec.helpers.globals],
            agentOptions: [...spec.helpers.agentOptions],
          },
        }
      : {}),
  };
}

export function formatToolContractDetail(detail: ToolContractDetail): string {
  const availability = detail.registered
    ? "registered"
    : "disabled for this extension instance";
  const lines = [
    `${detail.tool} (contractVersion ${detail.contractVersion}, actions: ${detail.actions.join(", ")}, ${availability}): ${detail.purpose}`,
    "",
    "Semantics:",
    ...detail.semantics.map((line) => `- ${line}`),
  ];
  if (detail.helpers) {
    lines.push("", `Workflow helpers: ${formatWorkflowHelpersLine()}`);
  }
  lines.push(
    "",
    `Use describeTool(${JSON.stringify(detail.tool)}) in codemode for exact TypeScript input/output declarations.`,
  );
  return lines.join("\n");
}
