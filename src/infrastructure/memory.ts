import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Snapshot } from "../domain/task.js";

export const memorySchema = `
  ALTER TABLE checkpoints ADD COLUMN verifications TEXT
    CHECK(verifications IS NULL OR json_type(verifications)='array');
  CREATE TABLE decisions(
    id TEXT PRIMARY KEY, saved_at TEXT NOT NULL, source TEXT NOT NULL,
    decision TEXT NOT NULL, rationale TEXT NOT NULL, alternatives TEXT NOT NULL,
    supersedes TEXT UNIQUE REFERENCES decisions(id)
  ) STRICT;
  CREATE TABLE conventions(
    id TEXT PRIMARY KEY, saved_at TEXT NOT NULL, source TEXT NOT NULL,
    rule TEXT NOT NULL, rationale TEXT NOT NULL,
    supersedes TEXT UNIQUE REFERENCES conventions(id)
  ) STRICT;
  CREATE TABLE failed_attempts(
    id TEXT PRIMARY KEY, saved_at TEXT NOT NULL, source TEXT NOT NULL,
    task_id TEXT REFERENCES tasks(id), attempt TEXT NOT NULL, observation TEXT NOT NULL,
    cause TEXT, confidence TEXT NOT NULL CHECK(confidence IN ('unknown','suspected','confirmed')),
    retry_when TEXT NOT NULL
  ) STRICT;
  PRAGMA user_version = 2;
`;

type Revision = { source: string; rationale: string; supersedes?: string };
type Decision = Revision & { decision: string; alternatives: string[] };
type Convention = Revision & { rule: string };
type Failure = {
  source: string; taskId?: string; attempt: string; observation: string;
  cause?: string; confidence: "unknown" | "suspected" | "confirmed"; retryWhen: string;
};

export class MemoryConflict extends Error {
  constructor(readonly code: "REVISION_CONFLICT" | "UNKNOWN_TASK") {
    super(code === "UNKNOWN_TASK" ? "Unknown project task." : "Missing or already superseded record. Reload before retrying.");
  }
}

function stamp() {
  return { id: randomUUID(), savedAt: new Date().toISOString() };
}

export function projectMemory(
  db: DatabaseSync,
  current: () => Snapshot,
  read: <T>(work: () => T) => T,
) {
  // A single conditional INSERT plus UNIQUE(supersedes) prevents competing successors.
  function revise(table: "decisions" | "conventions", input: Revision, fields: string[]) {
    const { id, savedAt } = stamp();
    const columns = table === "decisions" ? "decision, alternatives" : "rule";
    const result = db.prepare(`INSERT INTO ${table}
      (id, saved_at, source, rationale, supersedes, ${columns})
      SELECT ?, ?, ?, ?, $previous, ${fields.map(() => "?").join(",")}
      WHERE $previous IS NULL OR (
        EXISTS (SELECT 1 FROM ${table} WHERE id = $previous)
        AND NOT EXISTS (SELECT 1 FROM ${table} WHERE supersedes = $previous)
      )`).run({ $previous: input.supersedes ?? null }, id, savedAt, input.source, input.rationale, ...fields);
    if (!result.changes) throw new MemoryConflict("REVISION_CONFLICT");
    return { id, savedAt, ...input };
  }

  return {
    recordDecision(input: Decision) {
      return revise("decisions", input, [input.decision, JSON.stringify(input.alternatives)]);
    },
    decisions(history = false) {
      const rows = db.prepare(`SELECT d.id, d.saved_at AS savedAt, d.source, d.decision,
        d.rationale, d.alternatives, d.supersedes, n.id AS supersededBy
        FROM decisions d LEFT JOIN decisions n ON n.supersedes=d.id
        WHERE ? OR n.id IS NULL ORDER BY d.rowid DESC`).all(Number(history));
      return { decisions: rows.map(row => ({ ...row, alternatives: JSON.parse(String(row.alternatives)) })) };
    },
    recordConvention(input: Convention) {
      return revise("conventions", input, [input.rule]);
    },
    recordFailure(input: Failure) {
      const { id, savedAt } = stamp();
      const result = db.prepare(`INSERT INTO failed_attempts
        (id, saved_at, source, task_id, attempt, observation, cause, confidence, retry_when)
        SELECT ?, ?, ?, $task, ?, ?, ?, ?, ?
        WHERE $task IS NULL OR EXISTS (SELECT 1 FROM tasks WHERE id=$task)`).run(
        { $task: input.taskId ?? null }, id, savedAt, input.source, input.attempt,
        input.observation, input.cause ?? null, input.confidence, input.retryWhen,
      );
      if (!result.changes) throw new MemoryConflict("UNKNOWN_TASK");
      return { id, savedAt, ...input };
    },
    context(options: { includeFailures?: boolean; includeConventions?: boolean }) {
      return read(() => ({
        ...current(),
        ...(options.includeFailures ? { failures: db.prepare(`
          SELECT id, saved_at AS savedAt, source, task_id AS taskId, attempt, observation,
            cause, confidence, retry_when AS retryWhen FROM failed_attempts ORDER BY rowid DESC
        `).all() } : {}),
        ...(options.includeConventions ? { conventions: db.prepare(`
          SELECT c.id, c.saved_at AS savedAt, c.source, c.rule, c.rationale, c.supersedes
          FROM conventions c LEFT JOIN conventions n ON n.supersedes=c.id
          WHERE n.id IS NULL ORDER BY c.rowid DESC
        `).all() } : {}),
      }));
    },
  };
}
