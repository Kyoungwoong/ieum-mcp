import { test } from "vitest";
import { handoff } from "./handoff.mjs";

test("MCP handoff, project memory, isolation, concurrent writers and rollback", handoff, 90000);
