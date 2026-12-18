import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test } from "vitest";
import { checkpoint } from "../dist/application/checkpoint.js";
import { openStore } from "../dist/infrastructure/sqlite.js";

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function legacy(extra = "") {
  const dir = mkdtempSync(join(tmpdir(), "ieum-v1-"));
  dirs.push(dir);
  const path = join(dir, "context.db");
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE tasks(id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL) STRICT;
    CREATE TABLE checkpoints(
      version INTEGER PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),
      saved_at TEXT NOT NULL, goal TEXT NOT NULL, acceptance_criteria TEXT NOT NULL,
      status TEXT NOT NULL, progress TEXT NOT NULL, next_action TEXT
    ) STRICT;
    INSERT INTO tasks VALUES ('legacy','2026-12-01');
    INSERT INTO checkpoints VALUES (1,'legacy','2026-12-01','CSV','["valid"]','blocked','old','resume');
    PRAGMA user_version=1;
    ${extra}
  `);
  db.close();
  return path;
}

test("v1 retains its snapshot and can append a verified v2 checkpoint", () => {
  const path = legacy();
  const store = openStore(path);
  const state = { goal: "CSV", acceptanceCriteria: ["valid"], status: "blocked", progress: "old", nextAction: "resume" };
  try {
    expect(store.current()).toEqual({ version: 1, task: { ...state, id: "legacy", savedAt: "2026-12-01" } });
    checkpoint(store, {
      ...state, taskId: "legacy", expectedVersion: 1,
      verifications: [{ command: "pnpm test", status: "not_run", summary: "offline" }],
    });
  } finally {
    store.close();
  }
  const reopened = openStore(path);
  try {
    expect(reopened.current()).toMatchObject({ version: 2, task: { id: "legacy", verifications: [{ status: "not_run" }] } });
  } finally {
    reopened.close();
  }
});

test.each([
  ["CREATE TABLE conventions(id TEXT);", 1],
  ["PRAGMA user_version=3;", 3],
])("failed or unsupported migration keeps the original DB: %s", (extra, version) => {
  const path = legacy(extra);
  expect(() => openStore(path)).toThrow();
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    expect(db.prepare("PRAGMA user_version").get().user_version).toBe(version);
    expect(db.prepare("SELECT * FROM checkpoints").get()).not.toHaveProperty("verifications");
    expect(db.prepare("SELECT count(*) AS n FROM tasks").get().n).toBe(1);
  } finally {
    db.close();
  }
});
