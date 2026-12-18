import { randomUUID } from "node:crypto";
import { type Input, type Snapshot, validateUpdate } from "../domain/task.js";

export type Saved = Snapshot & { task: NonNullable<Snapshot["task"]> };

export interface Store {
  current(): Snapshot;
  append(make: (current: Snapshot) => Saved): Saved;
}

export function checkpoint(store: Store, input: Input) {
  return store.append((current) => {
    validateUpdate(current, input);
    const { taskId, expectedVersion, ...state } = input;
    return {
      version: expectedVersion + 1,
      task: {
        ...state,
        id: taskId ?? randomUUID(),
        savedAt: new Date().toISOString(),
      },
    };
  });
}
