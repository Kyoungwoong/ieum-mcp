export type State = {
  verifications?: {
    command: string;
    status: "passed" | "failed" | "not_run";
    summary: string;
  }[];
  goal: string;
  acceptanceCriteria: string[];
  progress: string;
  status: "in_progress" | "blocked" | "done";
  nextAction: string | null;
};

export type Input = State & { expectedVersion: number; taskId?: string };
export type Snapshot = {
  version: number;
  task: (State & { id: string; savedAt: string }) | null;
};

export class Conflict extends Error {
  constructor(
    readonly code: "VERSION_CONFLICT" | "TASK_CONFLICT",
    readonly currentVersion: number,
  ) {
    super("Reload get_current_task and reconcile changes before saving.");
  }
}

export function validateUpdate(current: Snapshot, input: Input) {
  if (input.expectedVersion !== current.version) {
    throw new Conflict("VERSION_CONFLICT", current.version);
  }
  const activeId = current.task?.status === "done" ? undefined : current.task?.id;
  if (input.taskId !== activeId) {
    throw new Conflict("TASK_CONFLICT", current.version);
  }
}
