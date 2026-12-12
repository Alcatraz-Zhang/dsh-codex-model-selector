import { test } from "node:test";
import assert from "node:assert/strict";
import { apply } from "../lib/index.js";
import { installBridge } from "../lib/bridge.js";

const route = { sessionId: "one", provider: "gateway", model: "auto/gpt-5" };
const options = { reasoningEffort: "high", headers: { "X-Route": "kept" } };

class Adapter {
  current() { throw new Error("no capability probes"); }
  streamWithSnapshot(request, snapshot) {
    const model = snapshot.models.getModel(request.provider, request.model);
    return snapshot.models.streamSimple(model, request.messages, request.config ?? options);
  }
}
const snapshot = Object.freeze({
  models: Object.freeze({
    getModel: (provider, id) => ({ provider, id }),
    streamSimple: (model, messages, config) => config,
  }),
});

async function fixture(records = new Map(), firstListener) {
  const disposers = [];
  const adapter = new Adapter();
  const agents = new Map();
  const adapters = new Map([["gateway", { adapter }], ["second", { adapter }]]);
  let endpoint, sync;
  const listeners = firstListener ? [firstListener] : [];
  function dispatch(request) {
    const queue = listeners.slice();
    function next() {
      const listener = queue.shift();
      return listener ? listener(request, next) : adapter.streamWithSnapshot(request, snapshot);
    }
    return next();
  }
  const ctx = {
    get(name) { return ctx[name]; },
    sessionProjections: {
      snapshot(session, keys) {
        assert.deepEqual(keys, ["subagent"]);
        return { values: { subagent: session.identity } };
      },
    },
    effect(fn) { disposers.push(fn()); },
    inject(services, fn) { fn(ctx); },
    on(event, handler, { prepend } = {}) {
      if (event === "llm/adapters-updated") { sync = handler; return; }
      assert.equal(event, "llm/stream");
      if (prepend) listeners.unshift(handler);
      else listeners.push(handler);
    },
    connection: { fetch: { register(route) { endpoint = route; return () => { endpoint = null; }; } } },
    agents, llm: { adapters },
    sessionController: { resolveAgent: async () => ({ error: new Error("Session is closed") }) },
    storageDomain: {
      async open(spec) {
        const schema = spec.tables.speed.valueSchema;
        return {
          table(name) {
            assert.equal(name, "speed");
            return {
              get: key => records.get(key),
              put: (key, value) => records.set(key, schema.parse(value)),
              delete: key => records.delete(key),
            };
          },
          close() {},
        };
      },
    },
  };
  await apply(ctx);
  assert.equal(endpoint.path, "/api/dsh-codex-model-selector/speed");
  assert.equal(endpoint.requestBody, "buffered");
  assert.deepEqual(endpoint.methods, ["POST"]);
  const send = async (body, status = 200) => {
    const result = await endpoint.fetch(new Request("https://dsh.local" + endpoint.path, {
      method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
    }));
    assert.equal(result.status, status);
    return result.json();
  };
  async function set(selection, mode) {
    agents.set(selection.sessionId, { model: { current: () => selection } });
    assert.deepEqual(await send({ ...selection, mode }), { mode });
  }
  return {
    adapter, adapters, agents, ctx, sync, send, set, dispatch,
    listen: handler => ctx.on("llm/stream", handler),
    stream: selection => adapter.streamWithSnapshot(selection, snapshot),
    dispose() { for (const dispose of disposers.reverse()) dispose(); },
  };
}

const member = { ...route, teamId: "review", memberName: "审查:甲" };
function child(selection, overrides = {}) {
  const { sessionId, teamId, memberName } = selection;
  return {
    session: {
      header: { origin: "subagent", parentSession: sessionId, delegationDepth: 1 },
      identity: { mode: "continuable", label: `agent-teams:${teamId}:${memberName}`, seq: 5, ...overrides },
      isOwnSeq: seq => seq >= 5,
    },
  };
}

test("staged speeds require a live captain only on write and a complete member identity", async () => {
  const f = await fixture();
  for (const invalid of [
    { ...route, teamId: "review" }, { ...route, memberName: "甲" },
    { ...member, teamId: "" }, { ...member, memberName: " " }, { ...member, memberName: 1 },
    { ...member, teamId: null }, { ...member, childId: "child" }, { ...member, mode: "priority" },
    { ...member, model: "deepseek" },
  ]) await f.send(invalid, 400);
  const write = { ...member, mode: "fast" };
  assert.equal((await f.send(write, 409)).error, "captain session is not attached");
  f.agents.set(route.sessionId, { model: { current: () => ({ provider: "second", model: "deepseek" }) } });
  assert.match((await f.send({ ...write, provider: "missing" }, 409)).error, /adapter unavailable/);
  assert.deepEqual(await f.send(write), { mode: "fast" });
  f.agents.clear();
  assert.deepEqual(await f.send(member), { mode: "fast" });
  for (const other of [
    route, { ...member, teamId: "other" }, { ...member, memberName: "审查:乙" },
    { ...member, sessionId: "two" }, { ...member, model: "codex/GPT-5" }, { ...member, provider: "second" },
  ]) assert.deepEqual(await f.send(other), { mode: "standard" });
  f.dispose();
});

test("Agent Teams binds the first stream and cold resumes to the exact member, including DS Bot", async () => {
  const records = new Map();
  const staged = await fixture(records);
  const second = { ...member, memberName: "乙" };
  await staged.set(route, "ultrafast");
  await staged.send({ ...member, mode: "fast" });
  await staged.send({ ...second, mode: "ultrafast" });
  staged.dispose();

  const f = await fixture(records);
  const firstChild = { ...route, sessionId: "child-a" };
  const otherChild = { ...route, sessionId: "child-b" };
  f.agents.set(firstChild.sessionId, child(member));
  f.agents.set(otherChild.sessionId, child(second));
  assert.deepEqual(await f.stream(firstChild).onPayload({}), { service_tier: "fast" });
  assert.deepEqual(await f.stream(route).onPayload({}), { service_tier: "ultrafast" });
  for (const selection of [
    { ...firstChild, purpose: "summary" }, { ...firstChild, provider: "second" },
    { ...firstChild, model: "codex/GPT-5" }, { ...firstChild, model: "deepseek" },
  ]) assert.equal(f.stream(selection), options);

  const cache = "h:session:" + "b".repeat(54);
  f.listen((request, next) => request.sessionId === cache ? next() : f.dispatch({ ...request, sessionId: cache }));
  const payload = async selection => {
    const config = f.dispatch({ ...selection, signal: new AbortController().signal });
    return config.onPayload?.({}) ?? {};
  };
  assert.deepEqual(await Promise.all([payload(firstChild), payload(otherChild), payload(route)]),
    [{ service_tier: "fast" }, { service_tier: "ultrafast" }, { service_tier: "ultrafast" }]);
  f.agents.set(route.sessionId, {});
  await f.send({ ...member, mode: "standard" });
  assert.deepEqual(await payload(firstChild), {});
  assert.deepEqual(await payload(otherChild), { service_tier: "ultrafast" });
  f.dispose();
});

test("member preferences ignore inherited descriptors, nested agents and unrelated sessions", async () => {
  const f = await fixture();
  await f.set(member, "fast");
  const request = { ...route, sessionId: "child" };
  const nested = child(member);
  nested.session.header.delegationDepth = 2;
  for (const agent of [
    child(member, { seq: 4 }), child(member, { mode: "one-shot" }), child(member, { label: "other" }),
    child({ ...member, sessionId: "other" }), child({ ...member, teamId: "other" }), nested,
  ]) {
    f.agents.set(request.sessionId, agent);
    assert.equal(f.stream(request), options);
  }
  f.dispose();
});

test("the live child menu reads the effective speed and Standard clears both sources", async () => {
  const f = await fixture();
  const request = { ...route, sessionId: "child" };
  await f.set(member, "fast");
  await f.set(request, "ultrafast"); // existing per-session preference
  Object.assign(f.agents.get(request.sessionId), child(member));
  assert.deepEqual(await f.send(request), { mode: "ultrafast" });
  assert.deepEqual(await f.stream(request).onPayload({}), { service_tier: "ultrafast" });
  await f.send({ ...request, mode: "standard" });
  assert.deepEqual(await f.send(member), { mode: "standard" });
  assert.equal(f.stream(request), options);
  await f.send({ ...member, mode: "fast" });
  assert.deepEqual(await f.send(request), { mode: "fast" });
  await f.send({ ...request, mode: "ultrafast" });
  assert.deepEqual(await f.send(member), { mode: "ultrafast" });
  await f.send({ ...request, mode: "standard" });
  assert.deepEqual(await f.send(request), { mode: "standard" });
  assert.equal(f.stream(request), options);
  f.dispose();
});

test("an unavailable subagent projection leaves ordinary session behavior intact", async () => {
  for (const projections of [undefined, { snapshot() { throw new Error("projection unavailable"); } }]) {
    const f = await fixture();
    const request = { ...route, sessionId: "child" };
    await f.set(member, "fast");
    f.agents.set(request.sessionId, { ...child(member), model: { current: () => request } });
    f.ctx.sessionProjections = projections;
    assert.deepEqual(await f.send(request), { mode: "standard" });
    assert.equal(f.stream(request), options);
    await f.send({ ...request, mode: "ultrafast" });
    assert.deepEqual(await f.stream(request).onPayload({}), { service_tier: "ultrafast" });
    assert.deepEqual(await f.send(member), { mode: "fast" });
    f.dispose();
  }
});

test("DS Bot cache affinity preserves each conversation in either plugin load order", async () => {
  const shared = "h:session:" + "a".repeat(54);
  for (const botFirst of [true, false]) {
    // DS Bot 0.4 rewrites a frozen request by re-entering llm.stream.
    // A mutable request is changed in place. Either way its signal survives.
    function affinity(request, next) {
      if (request.sessionId === shared) return next();
      if (Object.isFrozen(request)) return f.dispatch(Object.freeze({ ...request, sessionId: shared }));
      request.sessionId = shared;
      return next();
    }
    const f = await fixture(new Map(), botFirst ? affinity : undefined);
    if (!botFirst) f.listen(affinity);
    const sent = [];
    f.listen(async (request, next) => {
      await Promise.resolve(); // provider gate can defer adapter dispatch
      sent.push(request.sessionId);
      const config = next();
      return config.onPayload ? config.onPayload({}) : {};
    });
    const fork = { ...route, sessionId: "fork" };
    await f.set(route, "fast");
    await f.set(fork, "ultrafast");
    const request = selection => ({ ...selection, signal: new AbortController().signal });
    const main = Object.freeze(request(route));
    const results = await Promise.all([
      f.dispatch(main),
      f.dispatch(Object.freeze(request(fork))),
      f.dispatch(request({ ...route, sessionId: "standard" })),
      f.dispatch(request(route)),
      f.dispatch({ ...main, purpose: "aside" }),
      f.dispatch(request({ ...route, provider: "second" })),
      f.dispatch(request({ ...route, model: "other/gpt-5" })),
      f.dispatch(request({ ...route, model: "deepseek" })),
      f.dispatch(request({ ...route, sessionId: shared })),
      f.dispatch({ ...route }),
    ]);
    assert.deepEqual(results, [
      { service_tier: "fast" }, { service_tier: "ultrafast" }, {}, { service_tier: "fast" },
      {}, {}, {}, {}, {}, {},
    ]);
    assert.deepEqual(sent, results.map(() => shared));
    assert.equal(main.sessionId, route.sessionId);
    assert.deepEqual(await f.stream(route).onPayload({}), { service_tier: "fast" });
    const reused = new AbortController().signal;
    assert.deepEqual(await Promise.all([
      f.dispatch({ ...route, signal: reused }), f.dispatch({ ...fork, signal: reused }),
    ]), [{}, {}]);
    await f.set(route, "standard");
    assert.deepEqual(await f.dispatch(main), {});
    f.dispose();
  }
});

test("exact tiers, gateway IDs and independent preferences survive reload", async () => {
  const records = new Map();
  const f = await fixture(records);
  assert.deepEqual(await f.send(route), { mode: "standard" });
  assert.equal(f.stream(route), options);
  await f.set(route, "fast");
  const routes = [
    { ...route, provider: "second" },
    { ...route, model: "codex/GPT-5" },
    { ...route, model: "team/MyGpTModel" },
    { ...route, sessionId: "two" },
  ];
  for (const other of routes) {
    assert.equal(f.stream(other), options);
    await f.set(other, "ultrafast");
  }
  f.dispose();
  assert.equal(Object.hasOwn(f.adapter, "streamWithSnapshot"), false);
  const reloaded = await fixture(records);
  for (const selection of [route, ...routes]) {
    const mode = selection === route ? "fast" : "ultrafast";
    assert.deepEqual(await reloaded.send(selection), { mode });
    const config = reloaded.stream(selection);
    assert.equal(config.headers, options.headers);
    assert.equal(config.reasoningEffort, "high");
    const payload = Object.freeze({ model: selection.model, reasoning: { effort: "high" } });
    assert.deepEqual(await config.onPayload(payload), { ...payload, service_tier: mode });
  }
  await reloaded.set(route, "standard");
  assert.equal(reloaded.stream(route), options);
  assert.equal(records.size, routes.length);
  reloaded.dispose();
});

test("non-GPT, background and stale requests cannot change a conversation", async () => {
  const f = await fixture();
  const other = { ...route, model: "deepseek" };
  for (const body of [null, other, { ...route, mode: "priority" }, { ...route, scope: "all" }]) {
    await f.send(body, 400);
  }
  assert.equal((await f.send({ ...route, mode: "fast" }, 409)).error, "Session is closed");
  await f.set(route, "ultrafast");
  await f.send({ ...route, provider: "second", mode: "fast" }, 409);
  for (const request of [other, { ...route, purpose: "title" }, { ...route, sessionId: undefined }]) {
    assert.equal(f.stream(request), options);
  }
  assert.deepEqual(await f.send(route), { mode: "ultrafast" });
  f.dispose();
});

test("concurrent calls keep their own mode and compose with existing payload hooks", async () => {
  const f = await fixture();
  await f.set(route, "fast");
  const first = f.stream(route);
  await f.set(route, "ultrafast");
  const second = f.stream(route);
  assert.deepEqual(await second.onPayload({}), { service_tier: "ultrafast" });
  assert.deepEqual(await first.onPayload({}), { service_tier: "fast" });
  const next = new Adapter();
  f.adapters.clear();
  f.adapters.set(route.provider, { adapter: next });
  f.sync();
  assert.equal(f.stream(route), options);
  const decorated = { ...snapshot.models, streamSimple: (_m, _c, config) => config.onPayload({}, "wire") };
  const config = { ...options, onPayload: async (_body, wire) => ({ wire }) };
  assert.deepEqual(await next.streamWithSnapshot({ ...route, config }, { models: decorated }),
    { wire: "wire", service_tier: "ultrafast" });
  f.dispose();
  assert.equal(Object.hasOwn(next, "streamWithSnapshot"), false);
});

test("errors pass through once, without retry, downgrade or overwriting another wrapper", async () => {
  const adapter = new Adapter();
  const failure = new Error("400: raw upstream rejection");
  let count = 0;
  const restore = installBridge(adapter, () => "ultrafast");
  const failing = {
    ...snapshot.models,
    async streamSimple(model, messages, config) {
      count++;
      assert.equal((await config.onPayload({})).service_tier, "ultrafast");
      throw failure;
    },
  };
  await assert.rejects(adapter.streamWithSnapshot(route, { models: failing }), e => e === failure);
  assert.equal(count, 1);
  assert.equal((await adapter.streamWithSnapshot(route, snapshot).onPayload({})).service_tier, "ultrafast");
  const later = adapter.streamWithSnapshot.bind(adapter);
  adapter.streamWithSnapshot = later;
  restore();
  assert.equal(adapter.streamWithSnapshot, later);
  assert.equal(later(route, snapshot), options);
});
