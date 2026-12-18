import { parseArgs } from "node:util";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { checkpoint } from "./application/checkpoint.js";
import { Conflict, type Snapshot } from "./domain/task.js";
import { databasePath, openStore } from "./infrastructure/sqlite.js";

const text = z.string().trim().min(1).refine(
  (value) => !/\p{Surrogate}/u.test(value),
  "Invalid Unicode string",
);
const inputSchema = z.strictObject({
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

function respond(run: () => Snapshot) {
  try {
    const snapshot = run();
    return { structuredContent: snapshot, content: content(snapshot) };
  } catch (error) {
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
  const server = new McpServer({ name: "ieum-mcp", version: "0.1.0" });
  server.registerTool("get_current_task", {
    description: "Read the latest project task and its version before saving.",
    inputSchema: z.strictObject({}),
  }, () => respond(store.current));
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
