// Use the installed Cordis event bus and Goal Round Driver. The agent, clock
// and durable Goal view are local fixtures. No model or DSH profile is needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createSleepTool } from "../lib/sleep.js";

const root = process.argv[2];
const bot = process.argv[3];
const tick = () => new Promise(resolve => setImmediate(resolve));

// Optional second argument: an unpacked ds-bot package. Run its script
// manager with a real detached task and the host's post-execute waterfall.
if (bot) test("DS Bot hands off a sleeping script without forcing early model polling", async t => {
  const host = createRequire(resolve(root, "package.json"));
  const { Context } = await import(pathToFileURL(host.resolve("@deepseek-ai/cordis")).href);
  const { ScriptRunManager } = await import(pathToFileURL(resolve(bot, "src/host/code-mode/manager.js")).href);
  const ctx = new Context();
  const agent = { id: "bot", model: { current: () => ({}) }, inbox: { nextStep: [] } };
  ctx.provide("agents", { get: id => id === agent.id ? agent : undefined });
  let sleep;
  ctx.provide("tools", { include(source) {
    sleep = source.get("codex_sleep", agent);
    return () => {};
  } });
  createSleepTool(() => "route").register(ctx);
  const notifications = [];
  const manager = new ScriptRunManager({ onBackgroundComplete: event => notifications.push(event.status) });
  t.after(async () => {
    manager.disposeAll();
    await ctx.fiber.dispose();
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const signal = new AbortController().signal;
  const script = await manager.startRun({
    sessionId: agent.id, toolCallId: "script", startInBackground: true, signal,
    executeFn: ({ runSignal }) => sleep.execute({ duration_ms: 1_800_000 },
      { agent, signal: runSignal, rootCallId: "script" }),
  });
  assert.equal(script.status, "running");
  const exec = { agent, name: "run_code", callId: script.toolCallId, signal };
  let steps = 0;
  const post = ctx.waterfall("tools/post-execute", exec, { isError: false }, async () => ({ kind: "accept" }))
    .then(decision => { steps++; return decision; });
  t.mock.timers.tick(1_799_999);
  await tick();
  assert.equal(steps, 0);
  assert.deepEqual(notifications, []);
  t.mock.timers.tick(1);
  assert.deepEqual(await post, { kind: "accept" });
  await tick();
  assert.equal(steps, 1);
  assert.deepEqual(notifications, ["completed"]);
});

for (const outcome of ["elapsed", "paused"]) {
  test("installed DSH Goal driver during a detached sleep · " + outcome, {
    skip: !root && "Supply the DSH installation directory",
  }, async t => {
    const host = createRequire(resolve(root, "package.json"));
    const driverPath = host.resolve("@deepseek-ai/dsh-goal-round-driver");
    const driver = await import(pathToFileURL(driverPath).href);
    const { Context } = await import(pathToFileURL(createRequire(driverPath).resolve("@deepseek-ai/cordis")).href);
    const ctx = new Context();
    const parent = new AbortController();
    const followups = [];
    const agent = {
      id: "goal-test", session: { id: "goal-test" }, status: "running",
      model: { current: () => ({}) }, inbox: { nextStep: [], nextTurn: [] },
      cancel(reason) { parent.abort(reason); },
      followup(message) { followups.push(message.source); },
    };
    let goal = { id: "g", objective: "Wait for results", revision: 4, roundsStarted: 2,
      maxGoalRounds: 9, phase: "active", activation: "armed" };
    ctx.provide("agents", {
      list: () => [], get: id => id === agent.id ? agent : undefined,
      currentInitiator: () => undefined, withoutInitiator: fn => fn(),
    });
    ctx.provide("sessions", { flush: async () => {} });
    ctx.provide("goals", { get: () => goal });
    let sleep;
    ctx.provide("tools", { include(source) {
      sleep = source.get("codex_sleep", agent);
      return () => {};
    } });
    driver.apply(ctx);
    createSleepTool(() => "route").register(ctx);
    t.after(async () => {
      ctx.emit("agent/disposed", { agent });
      await ctx.fiber.dispose();
    });
    ctx.emit("agent/created", { agent });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const result = sleep.execute({ duration_ms: 1_800_000 }, {
      agent, signal: new AbortController().signal,
    }).catch(error => error);

    // Mirror dsh-agent-loop's awaited stop boundary before releasing idle.
    const closing = (async () => {
      await ctx.serial("agent/turn-stopping", { agent, turn: 3, signal: parent.signal });
      const reason = parent.signal.aborted
        ? { kind: "aborted", reason: parent.signal.reason } : { kind: "completed" };
      ctx.emit("session/event", agent.session, { type: "turn/end", data: { turn: 3, reason } });
      agent.status = "idle";
      ctx.emit("agent/status", { agent, status: "idle" });
    })();
    t.mock.timers.tick(1_799_999);
    await tick();
    assert.deepEqual(followups, []);
    assert.equal(agent.status, "running");
    if (outcome === "paused") {
      goal = { ...goal, phase: "paused", activation: "disarmed", revision: 5 };
      ctx.emit("goal/changed", { agent, change: { operation: "pause" } });
      assert.equal(parent.signal.aborted, true);
    }
    t.mock.timers.tick(1);
    await closing;
    await tick();
    if (outcome === "paused") {
      assert.deepEqual(await result, { kind: "user" });
      assert.deepEqual(followups, []);
    } else {
      assert.equal((await result).reason, "elapsed");
      assert.deepEqual(followups, [{ kind: "goal", goalId: "g", revision: 4, round: 3 }]);
    }
  });
}
