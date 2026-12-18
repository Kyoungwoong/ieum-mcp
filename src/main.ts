import { parseArgs } from "node:util";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { checkpoint } from "./application/checkpoint.js";
import { Conflict } from "./domain/task.js";
import { MemoryConflict } from "./infrastructure/memory.js";
import { databasePath, openStore } from "./infrastructure/sqlite.js";

const text = z.string().trim().min(1).refine(
  (value) => !/\p{Surrogate}/u.test(value),
  "Invalid Unicode string",
);
const inputSchema = z.strictObject({
  verifications: z.array(z.strictObject({
    command: text, status: z.enum(["passed", "failed", "not_run"]), summary: text,
  })).optional(),
  expectedVersion: z.int().nonnegative(),
  taskId: z.uuid().optional(),
  goal: text,
  acceptanceCriteria: z.array(text).min(1),
  status: z.enum(["in_progress", "blocked", "done"]),
  progress: text,
  nextAction: text.nullable(),
}).refine((value) => (value.status === "done") === (value.nextAction === null), {
  message: "nextAction must be null only when status is done",
});

function content(value: unknown) {
  return [{ type: "text" as const, text: JSON.stringify(value) }];
}

function respond(run: () => Record<string, unknown>) {
  try {
    const snapshot = run();
    return { structuredContent: snapshot, content: content(snapshot) };
  } catch (error) {
    if (error instanceof MemoryConflict) {
      return { isError: true, content: content({ code: error.code, message: error.message }) };
    }
    if (error instanceof Conflict) {
      const { code, currentVersion, message } = error;
      return { isError: true, content: content({ code, currentVersion, message }) };
    }
    const busy = error instanceof Error && "errcode" in error && error.errcode === 5;
    return {
      isError: true,
      content: content(busy
        ? { code: "STORAGE_BUSY", message: "Retry later with the same version." }
        : { code: "STORAGE_ERROR", message: "Check storage and reload current task." }),
    };
  }
}

export async function main(home?: string) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { project: { type: "string" } } });
  if (!values.project) throw new Error("Required: --project <absolute directory>");
  const store = openStore(databasePath(values.project, home));
  const server = new McpServer({ name: "ieum-mcp", version: "0.2.0" });
  server.registerTool("get_current_task", {
    description: "Read the latest task and version. Optionally include project failures and active conventions.",
    inputSchema: z.strictObject({
      includeFailures: z.boolean().optional(),
      includeConventions: z.boolean().optional(),
    }),
  }, (args) => respond(() => store.context(args)));
  const revision = { source: text, rationale: text, supersedes: z.uuid().optional() };
  server.registerTool("record_decision", {
    description: "Record an architecture decision, rationale, source and alternatives. To replace an active decision, pass its ID as supersedes.",
    inputSchema: z.strictObject({ ...revision, decision: text, alternatives: z.array(text) }),
  }, (args) => respond(() => store.recordDecision(args)));
  server.registerTool("get_architecture_decisions", {
    description: "List active decisions, or include superseded ones with includeHistory.",
    inputSchema: z.strictObject({ includeHistory: z.boolean().optional() }),
  }, (args) => respond(() => store.decisions(args.includeHistory)));
  server.registerTool("record_convention", {
    description: "Record a project rule with source and rationale. Pass supersedes to replace a current rule.",
    inputSchema: z.strictObject({ ...revision, rule: text }),
  }, (args) => respond(() => store.recordConvention(args)));
  server.registerTool("record_failed_attempt", {
    description: "Record observed failure separately from cause and retry conditions. Omit cause only when confidence is unknown.",
    inputSchema: z.strictObject({
      source: text, taskId: z.uuid().optional(), attempt: text, observation: text,
      cause: text.optional(), confidence: z.enum(["unknown", "suspected", "confirmed"]), retryWhen: text,
    }).refine(value => (value.confidence === "unknown") === (value.cause === undefined), {
      message: "Provide cause only for suspected or confirmed causes",
    }),
  }, (args) => respond(() => store.recordFailure(args)));
  server.registerTool("checkpoint_task", {
    description: "Save a complete snapshot with the last read version. Supply taskId for active tasks only. Use null nextAction for done.",
    inputSchema,
  }, (args) => respond(() => checkpoint(store, args)));
  process.once("exit", store.close);
  await server.connect(new StdioServerTransport());
}

if (import.meta.main) main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Startup failed");
  process.exitCode = 1;
});
