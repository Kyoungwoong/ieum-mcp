import { test } from "vitest";
import { handoff } from "./handoff.mjs";

test("MCP handoff, project isolation, concurrent writers and rollback", handoff, 30000);
