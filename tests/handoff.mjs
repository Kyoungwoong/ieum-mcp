import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { databasePath } from "../dist/infrastructure/sqlite.js";

async function client(root, home) {
  const command = [process.execPath, "tests/server.mjs", "--project", root];
  // Some sandboxes support Unix pipes but not Node's default socket pairs.
  const [bin, ...args] = process.env.IEUM_TEST_PIPES === "1"
    ? ["sh", "-c", 'cat | "$@" | cat', "ieum-test", ...command]
    : command;
  const child = spawn(bin, args, {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, IEUM_TEST_DIRECTORY: home },
  });
  const exited = once(child, "exit");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  function send(method, params, requestId) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params })}\n`);
  }
  async function request(method, params) {
    send(method, params, ++id);
    for (; ;) {
      const line = await lines.next();
      assert.ok(!line.done, "Server stopped before responding");
      const data = JSON.parse(line.value);
      if (data.id === id) {
        assert.ok(!data.error, JSON.stringify(data.error));
        return data.result;
      }
    }
  }
  try {
    await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    send("notifications/initialized", {});
    const { tools } = await request("tools/list", {});
    assert.deepEqual(tools.map(t => t.name).sort(), [
      "checkpoint_task", "get_architecture_decisions", "get_current_task",
      "record_convention", "record_decision", "record_failed_attempt",
    ]);
  } catch (e) {
    child.kill();
    throw e;
  }
  return {
    call: (name, args = {}) => request("tools/call", { name, arguments: args }),
    read: async () => (await request("tools/call", { name: "get_current_task", arguments: {} })).structuredContent,
    save: args => request("tools/call", { name: "checkpoint_task", arguments: args }),
    close: async () => {
      child.stdin.end();
      assert.equal((await exited)[0], 0);
    },
  };
}

export async function handoff() {
  const home = mkdtempSync(join(tmpdir(), "ieum-test-"));
  const root = join(home, "a");
  const other = join(home, "b");
  const alias = join(home, "alias");
  const clients = new Set();
  async function connect(dir) {
    const c = await client(dir, home);
    clients.add(c);
    return c;
  }
  const first = { expectedVersion: 0, goal: "CSV", acceptanceCriteria: ["행 번호"], status: "in_progress", progress: "저장 완료", nextAction: "검증" };
  try {
    mkdirSync(root);
    mkdirSync(other);
    symlinkSync(root, alias, "junction");
    const a = await connect(root);
    const b = await connect(alias);
    assert.deepEqual(await a.read(), { version: 0, task: null });
    for (const bad of [{ goal: " " }, { goal: "a\ud800b" }, { extra: true }, { status: "done" }, { expectedVersion: -1 }, { acceptanceCriteria: [] }]) {
      assert.equal((await a.save({ ...first, ...bad })).isError, true);
    }
    assert.deepEqual(await a.read(), { version: 0, task: null });
    const results = await Promise.all([a.save(first), b.save(first)]);
    const success = results.find(r => !r.isError);
    assert.ok(success);
    const saved = success.structuredContent;
    assert.equal(saved.version, 1);
    assert.deepEqual(JSON.parse(success.content[0].text), saved);
    assert.equal(JSON.parse(results.find(r => r.isError).content[0].text).code, "VERSION_CONFLICT");
    const decision = { source: "ADR-1", decision: "stream", rationale: "memory", alternatives: ["buffer"] };
    const original = (await a.call("record_decision", decision)).structuredContent;
    const replace = { ...decision, decision: "batch", supersedes: original.id };
    const writes = await Promise.all([a.call("record_decision", replace), b.call("record_decision", replace)]);
    assert.equal(writes.filter(r => !r.isError).length, 1);
    assert.equal(JSON.parse(writes.find(r => r.isError).content[0].text).code, "REVISION_CONFLICT");
    const rule = { source: "README", rule: "UTF-8", rationale: "portability" };
    const previous = (await a.call("record_convention", rule)).structuredContent;
    await b.call("record_convention", { ...rule, rule: "UTF-8 no BOM", supersedes: previous.id });
    const failure = {
      taskId: saved.task.id, source: "test", attempt: "split", observation: "extra field",
      confidence: "suspected", cause: "quoted comma", retryWhen: "use parser",
    };
    assert.equal((await a.call("record_failed_attempt", { ...failure, cause: undefined })).isError, true);
    assert.equal((await a.call("record_failed_attempt", { ...failure, taskId: crypto.randomUUID() })).isError, true);
    assert.ok((await a.call("record_failed_attempt", failure)).structuredContent);
    for (const c of [a, b]) {
      await c.close();
      clients.delete(c);
    }
    const resumed = await connect(root);
    assert.deepEqual(await resumed.read(), saved);
    const options = { includeFailures: true, includeConventions: true };
    const details = (await resumed.call("get_current_task", options)).structuredContent;
    assert.deepEqual(details.conventions.map(c => c.rule), ["UTF-8 no BOM"]);
    assert.equal(details.failures.length, 1);
    const { id, savedAt, ...actual } = details.failures[0];
    assert.ok(id && savedAt);
    assert.deepEqual(actual, failure);
    const failuresOnly = await resumed.call("get_current_task", { includeFailures: true });
    assert.deepEqual(failuresOnly.structuredContent, { ...saved, failures: details.failures });
    const rulesOnly = await resumed.call("get_current_task", { includeConventions: true });
    assert.deepEqual(rulesOnly.structuredContent, { ...saved, conventions: details.conventions });
    const unknown = { ...failure, confidence: "unknown" };
    assert.equal((await resumed.call("record_failed_attempt", unknown)).isError, true);
    const uncertain = await resumed.call("record_failed_attempt", { ...unknown, cause: undefined });
    assert.equal(uncertain.structuredContent.confidence, "unknown");
    const stale = await resumed.call("record_convention", { ...rule, supersedes: previous.id });
    assert.equal(JSON.parse(stale.content[0].text).code, "REVISION_CONFLICT");
    const active = (await resumed.call("get_architecture_decisions")).structuredContent.decisions;
    assert.deepEqual(active.map(d => d.decision), ["batch"]);
    const history = (await resumed.call("get_architecture_decisions", { includeHistory: true })).structuredContent.decisions;
    assert.equal(history.length, 2);
    assert.equal(history[1].supersededBy, active[0].id);
    assert.deepEqual(history[1].alternatives, ["buffer"]);
    const isolated = await connect(other);
    assert.deepEqual((await isolated.call("get_current_task", options)).structuredContent,
      { version: 0, task: null, failures: [], conventions: [] });
    assert.deepEqual((await isolated.call("get_architecture_decisions")).structuredContent.decisions, []);
    const update = { ...first, expectedVersion: 1 };
    for (const taskId of [undefined, crypto.randomUUID()]) {
      const denied = await resumed.save({ ...update, taskId });
      assert.equal(JSON.parse(denied.content[0].text).code, "TASK_CONFLICT");
    }
    const verifications = ["passed", "failed", "not_run"].map(status => ({ command: "node --test", status, summary: status }));
    const done = { ...update, taskId: saved.task.id, status: "done", nextAction: null, verifications };
    const db = new DatabaseSync(databasePath(root, home));
    try {
      db.exec("BEGIN IMMEDIATE");
      const reader = await connect(root);
      assert.deepEqual(await reader.read(), saved);
      const busy = await resumed.save(done);
      assert.equal(JSON.parse(busy.content[0].text).code, "STORAGE_BUSY");
      db.exec("ROLLBACK");
      assert.equal((await resumed.save(done)).structuredContent.version, 2);
      assert.deepEqual((await reader.read()).task.verifications, verifications);
      const reopen = await resumed.save({ ...update, expectedVersion: 2, taskId: saved.task.id });
      assert.equal(JSON.parse(reopen.content[0].text).code, "TASK_CONFLICT");
      db.exec("CREATE TRIGGER fail BEFORE INSERT ON checkpoints BEGIN SELECT RAISE(ABORT,'fail'); END");
      const next = { ...first, expectedVersion: 2 };
      assert.equal(JSON.parse((await resumed.save(next)).content[0].text).code, "STORAGE_ERROR");
      assert.equal(db.prepare("SELECT count(*) n FROM tasks").get().n, 1);
      db.exec("DROP TRIGGER fail");
      const fresh = (await resumed.save(next)).structuredContent;
      assert.equal(fresh.version, 3);
      assert.notEqual(fresh.task.id, saved.task.id);
      const blocked = await resumed.save({
        ...first, taskId: fresh.task.id, expectedVersion: 3, status: "blocked",
      });
      assert.equal(blocked.structuredContent.task.status, "blocked");
      assert.equal(blocked.structuredContent.task.id, fresh.task.id);
    } finally {
      db.close();
    }
  } finally {
    await Promise.all([...clients].map(c => c.close()));
    rmSync(home, { recursive: true, force: true });
  }
}
