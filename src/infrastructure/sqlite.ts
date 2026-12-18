import { createHash } from "node:crypto";
import { mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Saved, Store } from "../application/checkpoint.js";
import type { Snapshot } from "../domain/task.js";
import { memorySchema, projectMemory } from "./memory.js";

export function databasePath(root: string, home = homedir()) {
  if (!isAbsolute(root) || !statSync(root).isDirectory()) {
    throw new Error("Expected an absolute project directory");
  }
  const key = createHash("sha256").update(realpathSync(root)).digest("hex");
  const dir = join(home, ".ieum", "projects", key);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return join(dir, "context.db");
}

function transaction<T>(db: DatabaseSync, work: () => T, readOnly = false): T {
  db.exec(readOnly ? "BEGIN" : "BEGIN IMMEDIATE");
  try {
    const value = work();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function migrate(db: DatabaseSync) {
  const version = db.prepare("PRAGMA user_version").get()?.user_version;
  if (version === 2) return;
  if (version !== 0 && version !== 1) throw new Error("Unsupported database version");
  if (version === 0) db.exec(`
    CREATE TABLE tasks(id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL) STRICT;
    CREATE TABLE checkpoints(
      version INTEGER PRIMARY KEY CHECK(version > 0),
      task_id TEXT NOT NULL REFERENCES tasks(id),
      saved_at TEXT NOT NULL, goal TEXT NOT NULL,
      acceptance_criteria TEXT NOT NULL CHECK(json_type(acceptance_criteria) = 'array'),
      status TEXT NOT NULL CHECK(status IN ('in_progress','blocked','done')),
      progress TEXT NOT NULL, next_action TEXT,
      CHECK((status = 'done') = (next_action IS NULL))
    ) STRICT;
    PRAGMA user_version = 1;
  `);
  db.exec(memorySchema);
}

export function openStore(path: string): Store & ReturnType<typeof projectMemory> & { close(): void } {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON");
    // Existing readers can start while another process holds a reserved lock.
    if (db.prepare("PRAGMA user_version").get()?.user_version !== 2) {
      transaction(db, () => migrate(db));
    }
  } catch (error) {
    db.close();
    throw error;
  }

  function current(): Snapshot {
    const row = db.prepare("SELECT * FROM checkpoints ORDER BY version DESC LIMIT 1").get();
    if (!row) return { version: 0, task: null };
    return {
      version: Number(row.version),
      task: {
        id: String(row.task_id),
        savedAt: String(row.saved_at),
        goal: String(row.goal),
        acceptanceCriteria: JSON.parse(String(row.acceptance_criteria)),
        status: row.status as Saved["task"]["status"],
        progress: String(row.progress),
        nextAction: row.next_action as string | null,
        ...(row.verifications == null ? {} : { verifications: JSON.parse(String(row.verifications)) }),
      },
    };
  }

  return {
    ...projectMemory(db, current, (work) => transaction(db, work, true)),
    current,
    close: () => db.close(),
    append(make) {
      return transaction(db, () => {
        const previous = current();
        const saved = make(previous);
        const { task, version } = saved;
        if (task.id !== previous.task?.id) {
          db.prepare("INSERT INTO tasks(id, created_at) VALUES (?, ?)").run(task.id, task.savedAt);
        }
        db.prepare(`INSERT INTO checkpoints
          (version, task_id, saved_at, goal, acceptance_criteria, status, progress, next_action, verifications)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          version, task.id, task.savedAt, task.goal, JSON.stringify(task.acceptanceCriteria),
          task.status, task.progress, task.nextAction,
          task.verifications ? JSON.stringify(task.verifications) : null,
        );
        return saved;
      });
    },
  };
}
