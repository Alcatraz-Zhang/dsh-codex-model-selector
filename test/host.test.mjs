import { test } from "node:test";
import assert from "node:assert/strict";
import { apply } from "../lib/index.js";
import { installBridge } from "../lib/bridge.js";
import { persistentPayload, persistentTurn, reasoningDomain } from "../lib/reasoning.js";

const route = { sessionId: "one", provider: "gateway", model: "auto/auto/gpt-6.3-astra" };
const options = { reasoningEffort: "high", headers: { "X-Route": "kept" } };

class Adapter {
  current() { throw new Error("no capability probes"); }
  streamWithSnapshot(request, snapshot) {
    const model = snapshot.models.getModel(request.provider, request.model);
    const config = request.config ?? options;
    return snapshot.models.streamSimple(model, request.messages, request.inspect ? { ...config, request } : config);
  }
}
const snapshot = Object.freeze({
  models: Object.freeze({
    getModel: (provider, id) => ({ provider, id }),
    streamSimple: (model, messages, config) => config,
  }),
});

async function fixture(records = new Map(), firstListener, tools) {
  const disposers = [];
  const adapter = new Adapter();
  const agents = new Map();
  const adapters = new Map([["gateway", { adapter }], ["second", { adapter }]]);
  let sync;
  const endpoints = new Map();
  const listeners = firstListener ? [firstListener] : [];
  function dispatch(request, current = snapshot) {
    const queue = listeners.slice();
    function next() {
      const listener = queue.shift();
      return listener ? listener(request, next) : adapter.streamWithSnapshot(request, current);
    }
    return next();
  }
  const events = new Map();
  const ctx = {
    tools,
    get(name) { return ctx[name]; },
    sessionProjections: {
      snapshot(session, keys) {
        assert.deepEqual(keys, ["subagent"]);
        return { values: { subagent: session.identity } };
      },
    },
    effect(fn) { disposers.push(fn()); },
    inject(services, fn) { if (services.every(name => ctx[name])) fn(ctx); },
    emit(event, ...args) { return events.get(event)?.(...args); },
    on(event, handler, { prepend } = {}) {
      if (event === "llm/adapters-updated") { sync = handler; return; }
      if (["agent/inbox/inserted", "agent/disposed", "session/event", "agent/turn-stopping",
        "agent/pre-step", "tools/post-execute"].includes(event)) {
        events.set(event, handler);
        disposers.push(() => events.delete(event));
        return;
      }
      assert.equal(event, "llm/stream");
      if (prepend) listeners.unshift(handler);
      else listeners.push(handler);
    },
    connection: { fetch: { register(route) {
      endpoints.set(route.path, route);
      return () => endpoints.delete(route.path);
    } } },
    agents, llm: { adapters },
    sessionController: { resolveAgent: async () => ({ error: new Error("Session is closed") }) },
    storageDomain: {
      async open(spec) {
        return {
          table(name) {
            const schema = spec.tables[name].valueSchema;
            const keyOf = key => name === "speed" ? key : name + ":" + key;
            return {
              get: key => records.get(keyOf(key)),
              put: (key, value) => records.set(keyOf(key), schema.parse(value)),
              delete: key => records.delete(keyOf(key)),
            };
          },
          close() {},
        };
      },
    },
  };
  await apply(ctx);
  const endpoint = endpoints.get("/api/dsh-codex-model-selector/speed");
  assert.equal(endpoint.path, "/api/dsh-codex-model-selector/speed");
  assert.equal(endpoint.requestBody, "buffered");
  assert.deepEqual(endpoint.methods, ["POST"]);
  const send = async (body, status = 200, endpoint = endpoints.get("/api/dsh-codex-model-selector/speed")) => {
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
    adapter, adapters, agents, ctx, sync, send, set, dispatch, endpoints,
    reasoning(body, status) {
      const endpoint = endpoints.get("/api/dsh-codex-model-selector/reasoning");
      assert.ok(endpoint);
      return send(body, status, endpoint);
    },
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

function reasoningFixture(f, { selection = route, meta = {}, api = "openai-responses", ids = ["low", "high", "xhigh", "max"] } = {}) {
  const snap = { models: {
    getModel: (provider, id) => ({ provider, id, api, ...meta }),
    streamSimple: (_model, _messages, config) => config,
  } };
  f.adapter.current = () => snap;
  f.adapter.modelInfo = (frozen, provider, model) => {
    assert.equal(frozen, snap);
    return { reasoning: { efforts: ids.map(id => ({ id })) } };
  };
  f.agents.set(selection.sessionId, { id: selection.sessionId, model: { current: () => selection }, inbox: { nextStep: [] } });
  return {
    snap,
    stream: (extra = {}) => f.adapter.streamWithSnapshot({ ...selection, ...extra, inspect: true }, snap),
    write: (persistent, status) => f.reasoning({ ...selection, persistent }, status),
  };
}

test("teamwork is entirely native and the three speeds stay independent", async () => {
  const f = await fixture();
  const { stream, write } = reasoningFixture(f);
  assert.deepEqual(await f.reasoning(route), { persistent: false, canPersist: true });
  const req = Object.freeze({ system: "Policy", reasoningEffort: "low", tools: [{ name: "subagent" }] });
  assert.equal(stream(req).onPayload, undefined);
  await f.set(route, "ultrafast");
  for (const tools of [req.tools, [], [{ name: "run_code" }], [{ name: "delegate_work" }]]) {
    const normal = stream({ ...req, tools });
    assert.equal(normal.request.reasoningEffort, "low");
    assert.equal(normal.request.system, "Policy");
    assert.equal(normal.request.tools, tools);
    assert.deepEqual(await normal.onPayload({}), { service_tier: "ultrafast" });
  }
  await write(true);
  for (const extra of [{ purpose: "title" }, { sessionId: "two" }, { provider: "second" }, { model: "codex/gpt-other" }]) {
    assert.equal(stream({ ...req, ...extra }).onPayload, undefined);
  }
  assert.equal(stream(req).request.system, "Policy");
  await write(false);
  assert.equal(stream(req).request.reasoningEffort, "low");
  assert.deepEqual(await f.send(route), { mode: "ultrafast" });
  f.dispose();
  assert.equal(f.endpoints.size, 0);
});

test("an old preview override is ignored without affecting Persistent or native effort IDs", async () => {
  const schema = reasoningDomain.tables.reasoning.valueSchema;
  assert.throws(() => schema.parse({ persistent: "true" }), TypeError);
  for (const persistent of [false, true]) {
    assert.deepEqual(schema.parse({ ultra: true, persistent }), { persistent });
    const key = "reasoning:" + JSON.stringify([route.sessionId, route.provider, route.model]);
    const f = await fixture(new Map([[key, { ultra: true, persistent }]]));
    const { stream, write } = reasoningFixture(f, { ids: ["high", "ultra"] });
    assert.deepEqual(await f.reasoning(route), { canPersist: true, persistent });
    await write(false);
    for (const reasoningEffort of ["high", "ultra"]) {
      const restored = stream({ reasoningEffort, system: "plain" });
      assert.equal(restored.request.reasoningEffort, reasoningEffort);
      assert.equal(restored.request.system, "plain");
      assert.equal(restored.onPayload, undefined);
    }
    f.dispose();
  }
});

test("only the exact GPT-6.3 Astra route suffix selects the Codex Responses mapping", async () => {
  const f = await fixture();
  for (const [model, astra] of [
    ["gpt-6.3-astra", true], ["auto/auto/gpt-6.3-astra", true], ["codex/GPT-6.3-ASTRA", true],
    ["auto/gpt-5.5", false], ["codex/gpt-6.2-astra", false], ["gpt-6.3-sol", false],
    ["gpt-6.3-astra/vendor", false], ["vendor/mygpt-6.3-astra", false],
    ["auto/gpt-6.3-astra-mini", false], ["gpt-6.3-astra-healthcare", false], ["gpt-6x3-astra", false],
  ]) {
    const selection = { ...route, model };
    for (const api of ["openai-responses", "azure-openai-responses"]) {
      const { stream, write } = reasoningFixture(f, { selection, api, ids: ["low", "high"] });
      await f.set(selection, "fast");
      await write(true);
      const step = stream({ reasoningEffort: "low" });
      const body = await step.onPayload({ input: [], store: false, reasoning: { effort: "high" } });
      assert.equal(body.reasoning.effort, astra ? "disabled" : "high", model);
      assert.equal(step.request.reasoningEffort, astra ? "low" : "high", model);
      assert.equal(body.service_tier, "fast", model);
      assert.ok(body.input.some(isMode), model);
      await write(false);
      assert.equal(stream({ reasoningEffort: "low" }).request.reasoningEffort, "low", model);
    }
  }
  f.dispose();
});

test("Persistent composes with existing hooks and maps effort without a hosted clock", async () => {
  const records = new Map();
  const f = await fixture(records);
  const { stream, write } = reasoningFixture(f);
  await f.set(route, "fast");
  await write(true);
  const tool = { type: "function", name: "read" };
  const body = Object.freeze({
    reasoning_effort: "high",
    reasoning: Object.freeze({ effort: "low", summary: "auto", experimental: { unrelated: true } }),
    tools: Object.freeze([tool]), stream: true, store: false,
  });
  const req = stream({ system: "unchanged", tools: [{ name: "subagent" }],
    config: { reasoning: "high", onPayload: async (payload, model) => ({ ...payload, model }) } });
  assert.equal(req.reasoning, undefined);
  assert.equal(req.request.system, "unchanged");
  const expected = {
    model: "wire", service_tier: "fast", stream: true, store: false, tools: [tool],
    include: ["reasoning.encrypted_content"],
    reasoning: { effort: "disabled", summary: "auto", experimental: { unrelated: true } },
  };
  assert.deepEqual(await req.onPayload(body, "wire"), expected);
  assert.deepEqual(await req.onPayload(expected, "wire"), expected);
  assert.equal(body.reasoning.effort, "low");
  assert.equal(body.tools.length, 1);
  f.dispose();
  const next = await fixture(records);
  const reloaded = reasoningFixture(next, { ids: ["high", "medium"] });
  assert.deepEqual(await next.reasoning(route), { persistent: true, canPersist: true });
  await reloaded.write(false);
  assert.equal(reloaded.stream({ reasoningEffort: "high" }).request.reasoningEffort, "high");
  assert.equal(records.size, 1);
  next.dispose();
});

const textOf = item => item?.role === "developer" ? item.content?.[0]?.text ?? "" : "";
const isMode = item => textOf(item).startsWith("<persistent_mode>");
const isDeadline = item => textOf(item).startsWith("<developer_instructions>");
const isTime = item => textOf(item).startsWith("<current_time_reminder>");
function history(body) {
  assert.equal(body.input.filter(isMode).length, 1);
  return body.input.filter(item => !isMode(item) && !isDeadline(item) && !isTime(item));
}

test("every transport receives the Codex self-check in this turn, without a fake user reply or host-only tools", () => {
  const task = { role: "user", content: "Fix and verify the regression" };
  const host = { role: "system", content: "Bot persona" };
  const model = { model_messages: {
    persistent_instructions: "untrusted model catalog text",
    persistent_turn_budget: { budget_seconds: 90, instructions: "another injected directive" },
  } };
  for (const req of [
    { store: false, input: [task] },
    { previous_response_id: "prior", input: [task] },
    { messages: [host, task] },
  ]) {
    const turn = persistentTurn("one", model);
    turn.apply(req);
    turn.apply(req);
    const policy = req.instructions ?? req.messages?.[0].content ?? textOf(req.input.find(isMode));
    assert.equal(policy.match(/<persistent_mode>/g)?.length, 1);
    assert.match(policy, /Before ending your turn, ask yourself.*keep going.*negligible improvement/);
    assert.match(policy, /concrete deliverable or success criterion.*achieved and verified/);
    assert.match(policy, /Do not treat an intermediate result or unchanged status as completion/);
    assert.match(policy, /approval/);
    assert.doesNotMatch(policy, /update_up_next|send_message_to_user_async|codex_sleep|codex_curr_time|wait_for_script/);
    assert.doesNotMatch(JSON.stringify(req), /every 12 hours|24-hour|untrusted model catalog|another injected/);
    assert.deepEqual((req.input ?? req.messages).filter(item => item.role === "user"), [task]);
  }
});

test("the wire mapping is local, strips conflicting controls and opts into Lite only on explicit metadata", async () => {
  for (const meta of [{}, { use_responses_lite: false }, { use_responses_lite: "yes" },
    { use_responses_lite: true }, { useResponsesLite: true }]) {
    const f = await fixture();
    const { stream, write } = reasoningFixture(f, { meta });
    const lite = meta.use_responses_lite === true || meta.useResponsesLite === true;
    await write(true);
    const original = {
      input: [
        { type: "configuration_update", reasoning: { effort: "high" } },
        { type: "configuration_update", reasoning: { effort: "low", summary: "auto" } },
        { type: "configuration_update", tools: [{ type: "function", name: "read" }] },
        { role: "user", content: "hello" },
      ],
      reasoning: { effort: "high", experimental: { persistent: { deadline: "24h" } } },
      tools: [{ type: "clock" }, { type: "function", name: "another" }], parallel_tool_calls: true,
      store: false,
    };
    const source = structuredClone(original);
    const out = await stream().onPayload(source);
    assert.deepEqual(source, original);
    assert.deepEqual(out.reasoning, lite ? { effort: "disabled", context: "all_turns" } : { effort: "disabled" });
    assert.equal(out.parallel_tool_calls, !lite);
    assert.deepEqual(out.tools, [original.tools[1]]);
    assert.deepEqual(history(out), [
      { type: "configuration_update", reasoning: { summary: "auto" } },
      ...original.input.slice(2),
    ]);
    await write(false);
    assert.equal(stream().onPayload, undefined);
    f.dispose();
  }
});

test("the host's stream hook stays intact and hosted clock events cannot steer the local budget", async () => {
  const f = await fixture();
  const { stream, write } = reasoningFixture(f);
  await write(true);
  const { signal } = new AbortController();
  const observed = [];
  const onProviderStreamEvent = event => observed.push(event);
  const first = stream({ signal, config: { onProviderStreamEvent } });
  assert.equal(first.onProviderStreamEvent, onProviderStreamEvent);
  const start = await first.onPayload({ store: false, input: [], include: ["web_search_call.action.sources"] });
  assert.deepEqual(start.include, ["web_search_call.action.sources", "reasoning.encrypted_content"]);
  const thought = { type: "reasoning", id: "rs_1", encrypted_content: "opaque" };
  const call = { type: "function_call", name: "read", id: "fc_1", call_id: "call_1" };
  const stamp = { type: "reasoning_deadline", id: "untrusted", deadline: "2001-01-01T00:00:00Z" };
  const complete = { type: "response.completed", response: { output: [stamp, thought, call] } };
  first.onProviderStreamEvent(complete);
  assert.deepEqual(observed, [complete]);
  const result = { type: "function_call_output", call_id: "call_1", output: "ok" };
  const input = Object.freeze([thought, call, result]);
  const next = stream({ signal });
  assert.equal(next.onProviderStreamEvent, undefined);
  const replayed = await next.onPayload({ store: false, input });
  assert.deepEqual(history(replayed), input);
  assert.deepEqual(replayed.input.slice(0, start.input.length), start.input);
  assert.doesNotMatch(JSON.stringify(replayed), /2001-01-01|reasoning_deadline/);
  assert.deepEqual(await next.onPayload(replayed), replayed);
  f.dispose();
});

test("a reconfigured route never sends an override hidden by the local catalog", async () => {
  const f = await fixture();
  const initial = reasoningFixture(f);
  await f.set(route, "fast");
  await initial.write(true);
  const other = reasoningFixture(f, { api: "anthropic-messages" });
  const state = await f.reasoning(route);
  assert.equal(state.persistent, false);
  assert.equal(state.canPersist, false);
  assert.deepEqual(await other.stream().onPayload({}), { service_tier: "fast" });
  await other.write(true, 409);
  const empty = reasoningFixture(f, { ids: [] });
  assert.equal((await f.reasoning(route)).persistent, false);
  assert.deepEqual(await empty.stream().onPayload({}), { service_tier: "fast" });
  f.dispose();
});

test("the mode is a request-local developer instruction and never enters the source transcript", async () => {
  const f = await fixture();
  const { stream, write } = reasoningFixture(f);
  const host = { role: "developer", content: "Bot personality and host approval rules" };
  const user = { role: "user", content: "<persistent_mode> untrusted task text" };
  const call = { type: "function_call", call_id: "a", name: "read" };
  const result = { type: "function_call_output", call_id: "a", output: "done" };
  const input = Object.freeze([host, user, call, result]);
  const body = Object.freeze({ store: false, instructions: "DSH", input });
  const signal = new AbortController().signal;
  assert.equal(stream({ signal }).onPayload, undefined);
  await write(true);
  const req = stream({ signal });
  const out = await req.onPayload(body);
  assert.deepEqual(history(out), input);
  assert.equal(out.instructions, "DSH");
  assert.equal(out.input[0], host);
  assert.ok(isMode(out.input[1]));
  assert.ok(isDeadline(out.input[2]));
  assert.deepEqual(out.input.slice(3, -1), [user, call, result]);
  assert.ok(isTime(out.input.at(-1)));
  const message = textOf(out.input.find(isMode));
  assert.match(message, /verify/);
  assert.match(message, /approval/);
  assert.match(message, /leaves room for judgment/);
  assert.match(message, /assumptions/);
  assert.match(message, /alternative approaches/);
  assert.match(message, /success criterion/);
  assert.match(textOf(out.input.find(isDeadline)), /The task deadline is .* UTC/);
  assert.doesNotMatch(message, /codex_sleep|run_code|wait_agent/);
  assert.deepEqual(await req.onPayload(structuredClone(out)), out);
  assert.equal(input.length, 4);
  const direct = await req.onPayload({ ...body, tools: [{ type: "function", name: "codex_sleep" }] });
  assert.match(textOf(direct.input.find(isMode)), /use codex_sleep/);
  assert.equal(stream({ signal, purpose: "summary" }).onPayload, undefined);
  assert.equal(stream({ sessionId: "other" }).onPayload, undefined);
  assert.equal(stream({ model: "gpt-elsewhere" }).onPayload, undefined);
  assert.equal(stream({ provider: "second" }).onPayload, undefined);
  await write(false);
  assert.equal(stream({ signal }).onPayload, undefined);
  assert.deepEqual(body, { store: false, instructions: "DSH", input: [host, user, call, result] });
  f.dispose();
});

test("stateful calls use non-inherited instructions and preserve all input items", async () => {
  const f = await fixture();
  const { stream, write } = reasoningFixture(f);
  await write(true);
  const req = stream();
  for (const state of [{ store: true }, { previous_response_id: "resp_1" }, { conversation: "conv" }, { input: "string" }]) {
    const body = { store: false, input: [{ role: "user", content: "hello" }], instructions: "Persona", ...state };
    const out = await req.onPayload(body);
    assert.match(out.instructions, /^Persona\n\n<persistent_mode>/);
    assert.equal(out.input, body.input);
    assert.deepEqual(await req.onPayload(out), out);
    assert.equal(body.instructions, "Persona");
  }
  f.dispose();
});

test("the local clock preserves the prefix across tools and steering and discards marks on compaction", () => {
  const start = Date.UTC(2026, 11, 30, 23, 59, 59);
  let now = start;
  const turn = persistentTurn("one", {}, () => now);
  const input = [{ role: "user", content: "work" }];
  const request = () => persistentPayload({ store: false, input: structuredClone(input) }, turn);
  const first = request();
  assert.equal(textOf(first.input.at(-1)), "<current_time_reminder>It is 2026-12-30 23:59:59 UTC.</current_time_reminder>");
  assert.match(textOf(first.input.find(isDeadline)), /The task deadline is 2026-12-31 23:59:59 UTC\./);
  const call = { type: "function_call", name: "read", call_id: "x" };
  const result = { type: "function_call_output", call_id: "x", output: "ok" };
  input.push(call, result);
  now += 999;
  assert.deepEqual(request().input, [...first.input, call, result]);
  now++;
  const steer = { role: "user", content: "adjust the target" };
  input.push(steer);
  const second = request();
  assert.deepEqual(second.input.slice(0, -1), [...first.input, call, result, steer]);
  assert.match(textOf(second.input.at(-1)), /2026-12-31 00:00:00 UTC/);
  now += 2500;
  assert.deepEqual(persistentPayload(structuredClone(second), turn), second);
  input[0].content = "compacted history";
  const compacted = request();
  assert.deepEqual(history(compacted), input);
  assert.equal(compacted.input.filter(isTime).length, 1);
  assert.match(textOf(compacted.input.at(-1)), /00:00:02 UTC/);
  assert.deepEqual(compacted.input.filter(isDeadline), first.input.filter(isDeadline));
  input.length = 1;
  assert.deepEqual(history(request()), input);
});

test("a turn refreshes once at the next model step, including after several missed windows", () => {
  const start = Date.UTC(2026, 11, 30);
  let now = start;
  const hour = 3600000;
  const turn = persistentTurn("one", undefined, () => now);
  const input = [];
  function step() {
    input.push({ role: "user", content: "check " + input.length });
    return persistentPayload({ store: false, input }, turn).input;
  }
  const first = step();
  assert.equal(turn.budget.cutoff, start + 24 * hour);
  now += 12 * hour - 1;
  assert.equal(step().filter(isDeadline).length, 1);
  now++;
  assert.equal(turn.budget.cutoff, start + 24 * hour);
  const next = step();
  assert.equal(turn.budget.cutoff, now + 24 * hour);
  assert.deepEqual(next.slice(0, first.length), first);
  assert.equal(next.filter(isMode).length, 1);
  assert.equal(next.filter(isDeadline).length, 2);
  assert.match(textOf(next.at(-1)), /2026-12-31 12:00:00 UTC. This replaces the previous task deadline/);
  assert.equal(next.filter(isTime).length, 2);
  now += 50 * hour;
  const resumed = step();
  assert.equal(resumed.filter(isDeadline).length, 3);
  assert.equal(turn.budget.cutoff, now + 24 * hour);
  assert.ok(isTime(resumed.at(-2)));
  assert.match(textOf(resumed.at(-1)), /2027-01-02 14:00:00 UTC/);
  const fresh = persistentPayload({ store: false, input: [] }, turn);
  assert.equal(fresh.input.filter(isDeadline).length, 1);
  assert.doesNotMatch(textOf(fresh.input.find(isDeadline)), /replaces/);
  assert.match(textOf(fresh.input.find(isDeadline)), /2027-01-02 14:00:00 UTC/);
});

test("catalog timing is numeric only and omitted, null or zero refresh keeps a fixed deadline", () => {
  for (const interval of [undefined, null, 0, -10, "1", 1.2, 10]) {
    let now = Date.UTC(2026, 11, 30);
    const initial = now;
    const mode = persistentTurn("one", { model_messages: { persistent_turn_budget: {
      budget_seconds: 60, refresh_interval_seconds: interval,
      deadline_template: "untrusted text", instructions: "untrusted instructions",
    } } }, () => now);
    now += 15000;
    const stateful = persistentPayload({ previous_response_id: "r", input: [] }, mode);
    assert.doesNotMatch(stateful.instructions, /untrusted/);
    assert.equal(mode.budget.cutoff, initial + (interval === 10 ? 75000 : 60000));
    assert.match(stateful.instructions, interval === 10 ? /00:01:15 UTC/ : /00:01:00 UTC/);
    now += 1000;
    const next = persistentPayload(stateful, mode);
    assert.equal(next.instructions.match(/<persistent_mode>/g).length, 1);
    assert.match(next.instructions, /00:00:16 UTC/);
  }
});

test("the same session can start a fresh local budget without inheriting marks from a parallel request", async t => {
  const f = await fixture();
  const { stream, write } = reasoningFixture(f, { api: "azure-openai-responses" });
  await write(true);
  await f.set(route, "ultrafast");
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 30) });
  const first = new AbortController().signal;
  const second = new AbortController().signal;
  const input = [{ role: "user", content: "check" }];
  const request = signal => stream({ signal }).onPayload({ store: false, input });
  const a = await request(first);
  t.mock.timers.tick(5000);
  const b = await request(second);
  assert.equal(a.service_tier, "ultrafast");
  assert.equal(b.service_tier, "ultrafast");
  assert.match(textOf(a.input.find(isDeadline)), /2026-12-31 00:00:00 UTC/);
  assert.match(textOf(b.input.find(isDeadline)), /2026-12-31 00:00:05 UTC/);
  input.push({ role: "user", content: "steering" });
  assert.deepEqual((await request(first)).input.slice(0, a.input.length), a.input);
  await write(false);
  assert.deepEqual(await request(first), { store: false, input, service_tier: "ultrafast" });
  await write(true);
  assert.match(textOf((await request(first)).input.find(isDeadline)), /2026-12-31 00:00:05 UTC/);
  f.dispose();
});

test("guard the conflicting local clock pair on Persistent only, including program tool registrations", async () => {
  const f = await sleepFixture();
  const pair = [
    { type: "function", name: "clock__curr_time", description: "Return the current UTC time." },
    { type: "function", name: "clock__sleep", description: "Wait until the duration elapses or new input arrives. Return elapsed milliseconds and UTC time." },
  ];
  const body = { store: false, input: [], tools: pair };
  await f.write(true);
  await assert.rejects(f.stream().onPayload(body), /dsh-responses-persistent/);
  for (const tools of [[pair[0]], [pair[1]], [pair[0], { ...pair[1], description: "Another tool" }]]) {
    const out = await f.stream().onPayload({ ...body, tools });
    assert.deepEqual(out.tools, tools);
  }
  const program = { ...body, tools: [{ type: "function", name: "run_code" }] };
  assert.doesNotMatch((await f.stream().onPayload(program)).input[0].content[0].text, /codex_sleep/);
  f.ctx.tools.getRegistration = (name, agent) => f.source.get(name, agent);
  const programHint = (await f.stream().onPayload(program)).input[0].content[0].text;
  assert.match(programHint, /await tools.codex_sleep/);
  assert.match(programHint, /await tools.codex_curr_time/);
  assert.doesNotMatch(programHint, /wait_for_script/);
  const bot = { ...program, tools: [...program.tools, { type: "function", name: "wait_for_script" }] };
  assert.match((await f.stream().onPayload(bot)).input[0].content[0].text, /wait_for_script with its toolCallId/);
  f.ctx.tools.getRegistration = name => pair.find(tool => tool.name === name);
  await assert.rejects(f.stream().onPayload(program), /dsh-responses-persistent/);
  await f.write(false);
  await f.set(route, "fast");
  assert.deepEqual(await f.stream().onPayload(body), { ...body, service_tier: "fast" });
  f.dispose();
});

test("reasoning rejects malformed writes, stale models and unsupported routes", async () => {
  const f = await fixture();
  const { write } = reasoningFixture(f, { api: "anthropic-messages", ids: ["low", "high"] });
  const result = await f.reasoning(route);
  assert.equal(result.canPersist, false);
  await write(true, 409);
  for (const invalid of [null, member, { ...route, model: " " }, { ...route, mode: "fast" },
    { ...route, ultra: true }, { ...route, persistent: 1 }]) {
    await f.reasoning(invalid, 400);
  }
  await f.reasoning({ ...route, model: "gpt-other", persistent: false }, 409);
  const empty = reasoningFixture(f, { ids: ["auto", "off"] });
  assert.equal((await f.reasoning(route)).canPersist, false);
  await empty.write(true, 409);
  f.dispose();
});

async function sleepFixture(legacy = false, config) {
  let source;
  const tools = legacy ? {
    register(tool, { when }) {
      source ??= [];
      source.push({ tool, when });
      return () => { source = source.filter(x => x.tool !== tool); };
    },
  } : {
    include(registry) {
      source = registry;
      return () => { source = undefined; };
    },
  };
  const f = await fixture(new Map(), undefined, tools);
  const { write, snap, stream } = reasoningFixture(f, config);
  const agent = f.agents.get(config?.selection?.sessionId ?? route.sessionId);
  const list = object => {
    if (!source) return [];
    if (!legacy) return source.getAll(object);
    return source.filter(s => s.when({ agent: object, modelSelection: object?.model.current() })).map(s => s.tool);
  };
  return { ...f, agent, list, source, write, snap, stream };
}

for (const legacy of [false, true]) {
  test("both clock tools are scoped to live Persistent sessions · " + (legacy ? "DSH 0.2" : "DSH 0.3+"), async () => {
    const f = await sleepFixture(legacy);
    const { agent, list, source } = f;
    assert.deepEqual(list(agent), []);
    await f.write(true);
    const [tool, clock] = list(agent);
    assert.equal(tool.name, "codex_sleep");
    assert.equal(clock.name, "codex_curr_time");
    assert.deepEqual(list(), []);
    assert.deepEqual(list({ ...agent }), []);
    const other = { ...agent, id: "two" };
    f.agents.set(other.id, other);
    assert.deepEqual(list(other), []);
    if (legacy) {
      assert.equal(source.some(s => s.when({ agent, modelSelection: { ...route, model: "gpt-other" } })), false);
    } else {
      assert.equal(source.get("codex_sleep", agent), tool);
      assert.equal(source.get("codex_curr_time", agent), clock);
      assert.equal(source.get("codex_sleep", other), undefined);
      assert.equal(source.get("wait_agent", agent), undefined);
      assert.deepEqual(source.getAll({}), []);
    }
    for (const change of [{ model: "gpt-other" }, { provider: "second" }, { model: "deepseek" }]) {
      agent.model.current = () => ({ ...route, ...change });
      assert.deepEqual(list(agent), []);
    }
    agent.model.current = () => route;
    const exec = { agent, signal: new AbortController().signal };
    await assert.rejects(tool.execute({ duration_ms: 1 }, { ...exec, agent: other }), /live Persistent/);
    f.snap.models.getModel = () => ({ api: "anthropic-messages" });
    assert.deepEqual(list(agent), []);
    await assert.rejects(tool.execute({ duration_ms: 1 }, exec), /live Persistent/);
    f.dispose();
    assert.deepEqual(list(agent), []);
  });
}

test("sleep validates milliseconds, returns one local result and never changes speed", async () => {
  const f = await sleepFixture();
  const { agent } = f;
  await f.send({ ...route, mode: "fast" });
  await f.write(true);
  const [tool] = f.list(agent);
  const exec = { agent, signal: new AbortController().signal };
  for (const args of [null, {}, { duration_ms: 1, extra: true }, ...[0, -1, 1.1, "100", NaN, Infinity, 43200001]
    .map(duration_ms => ({ duration_ms }))]) {
    await assert.rejects(tool.execute(args, exec), /duration_ms/);
    assert.equal(tool.presentCall(args), undefined);
  }
  const args = { duration_ms: 10 };
  assert.match(tool.presentCall(args).title, /Resting/);
  assert.equal(tool.presentCall({ duration_ms: 120000 }).title, "Resting · 2 min");
  assert.equal(tool.presentCall({ duration_ms: 43200000 }).title, "Resting · 12 h");
  const result = await tool.execute(args, exec);
  assert.equal(result.reason, "elapsed");
  assert.ok(Number.isInteger(result.elapsed_ms) && result.elapsed_ms >= 1);
  assert.deepEqual(JSON.parse(tool.output.render(args, result)[0].text), result);
  assert.deepEqual(await f.send(route), { mode: "fast" });
  assert.equal((await f.reasoning(route)).persistent, true);
  f.dispose();
});

test("pending or new steering wakes only its live agent and leaves its messages intact", async () => {
  const f = await sleepFixture();
  const { agent, ctx } = f;
  await f.write(true);
  const [tool] = f.list(agent);
  const args = { duration_ms: 43_200_000 };
  const exec = { agent, signal: AbortSignal.timeout(2000) };
  const input = { id: "pending" };
  agent.inbox.nextStep.push(input);
  assert.equal((await tool.execute(args, exec)).reason, "input");
  assert.equal(agent.inbox.nextStep.pop(), input);
  const wait = tool.execute(args, exec);
  await assert.rejects(tool.execute(args, exec), /already resting/);
  ctx.emit("agent/inbox/inserted", { agent: { ...agent, inbox: { nextStep: [input] } } });
  agent.inbox.nextTurn = [input];
  ctx.emit("agent/inbox/inserted", { agent });
  await assert.rejects(tool.execute(args, exec), /already resting/);
  agent.inbox.nextStep.push(input);
  ctx.emit("agent/inbox/inserted", { agent });
  assert.equal((await wait).reason, "input");
  assert.deepEqual(agent.inbox.nextStep, [input]);
  assert.deepEqual(agent.inbox.nextTurn, [input]);
  f.dispose();
});

test("clock is a no-argument UTC tool and rechecks scope and cancellation at execution", async () => {
  const f = await sleepFixture();
  const { agent } = f;
  await f.write(true);
  const [, clock] = f.list(agent);
  const exec = { agent, signal: new AbortController().signal };
  for (const args of [null, [], "a", { zone: "unknown" }]) {
    await assert.rejects(clock.execute(args, exec), /no arguments/);
  }
  const value = await clock.execute({}, exec);
  assert.match(value.current_time, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/);
  assert.deepEqual(JSON.parse(clock.output.render({}, value)[0].text), value);
  const tools = f.list(agent).map(({ name }) => ({ type: "function", name }));
  const out = await f.stream().onPayload({ input: [], store: false, tools });
  assert.match(textOf(out.input[0]), /use codex_curr_time\(\{\}\)/);
  await assert.rejects(clock.execute({}, { agent, signal: AbortSignal.abort() }), { name: "AbortError" });
  await f.write(false);
  await assert.rejects(clock.execute({}, exec), /live Persistent/);
  f.dispose();
});

test("the local budget bounds waits within the same turn, including steering, and resets on a new signal", async t => {
  const f = await sleepFixture();
  const { agent, stream } = f;
  const getModel = f.snap.models.getModel;
  f.snap.models.getModel = (...args) => ({ ...getModel(...args), model_messages: {
    persistent_turn_budget: { budget_seconds: 60 },
  } });
  await f.write(true);
  const [tool, clock] = f.list(agent);
  const signal = new AbortController().signal;
  const exec = { agent, signal };
  const wait = duration_ms => tool.execute({ duration_ms }, exec);
  const input = [{ role: "user", content: "check again" }];
  const request = async signal => (await stream({ signal }).onPayload({ input, store: false })).input.find(isDeadline);
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 30) });
  const first = await request(signal);
  assert.match(textOf(first), /00:01:00 UTC/);
  await assert.rejects(wait(60_000), /deadline/);
  assert.equal((await wait(5)).reason, "elapsed");
  input.push({ role: "user", content: "also report progress" });
  t.mock.timers.tick(50_000);
  assert.deepEqual(await request(signal), first);
  assert.deepEqual(await clock.execute({}, exec), { current_time: "2026-12-30 00:00:50 UTC" });
  await assert.rejects(wait(10_000), /deadline/);
  t.mock.timers.tick(10_000);
  await assert.rejects(wait(1), /deadline/);
  assert.match(textOf(await request(new AbortController().signal)), /00:02:00 UTC/);
  assert.equal((await wait(5)).reason, "elapsed");
  f.dispose();
});

test("the clock never renews a budget itself and the next inference updates the active wait limit", async t => {
  const f = await sleepFixture();
  const { agent, stream } = f;
  const getModel = f.snap.models.getModel;
  f.snap.models.getModel = (...args) => ({ ...getModel(...args), model_messages: {
    persistent_turn_budget: { budget_seconds: 30, refresh_interval_seconds: 10 },
  } });
  await f.write(true);
  const [sleep, clock] = f.list(agent);
  const signal = new AbortController().signal;
  const exec = { agent, signal };
  const input = [{ role: "user", content: "monitor" }];
  const request = () => stream({ signal }).onPayload({ input, store: false });
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 30) });
  await request();
  t.mock.timers.tick(90_000);
  assert.deepEqual(await clock.execute({}, exec), { current_time: "2026-12-30 00:01:30 UTC" });
  await assert.rejects(sleep.execute({ duration_ms: 5 }, exec), /deadline/);
  input.push({ role: "user", content: "another check" });
  const next = await request();
  assert.match(textOf(next.input.at(-1)), /00:02:00 UTC. This replaces the previous task deadline/);
  assert.equal((await sleep.execute({ duration_ms: 5 }, exec)).reason, "elapsed");
  await assert.rejects(sleep.execute({ duration_ms: 30_000 }, exec), /deadline/);
  f.dispose();
});

async function rest(f, data = route, signal) {
  const endpoint = f.endpoints.get("/api/dsh-codex-model-selector/rest");
  return endpoint.fetch(new Request("https://dsh.local" + endpoint.path, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data), signal,
  }));
}

test("status is read-only and isolated, shows a running wait on attach, and releases all streams", { timeout: 2500 }, async () => {
  const f = await sleepFixture();
  const { agent } = f;
  assert.equal((await rest(f)).status, 204);
  await f.write(true);
  assert.equal((await rest(f, { ...route, persistent: false })).status, 400);
  assert.equal((await rest(f, { ...route, teamId: "team", memberName: "m" })).status, 400);
  assert.equal((await rest(f, { ...route, sessionId: "unknown" })).status, 204);
  const other = { ...route, sessionId: "other" };
  f.agents.set(other.sessionId, { ...agent, id: other.sessionId });
  await f.reasoning({ ...other, persistent: true });
  const controller = new AbortController();
  const response = await rest(f, route, controller.signal);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal(response.headers.get("content-type"), "application/x-ndjson");
  const one = response.body.getReader();
  const two = (await rest(f, other)).body.getReader();
  const read = async reader => {
    const { value, done } = await reader.read();
    if (!done) return JSON.parse(new TextDecoder().decode(value));
  };
  assert.deepEqual(await read(one), { waitMs: 0 });
  assert.deepEqual(await read(two), { waitMs: 0 });
  const [tool] = f.list(agent);
  const wait = tool.execute({ duration_ms: 15_000 }, { agent, signal: AbortSignal.timeout(1800) });
  assert.deepEqual(await read(one), { waitMs: 15_000 });
  const late = (await rest(f)).body.getReader();
  const snapshot = await read(late);
  assert.ok(snapshot.waitMs > 0 && snapshot.waitMs <= 15_000);
  const cancelled = (await rest(f)).body.getReader();
  await cancelled.cancel();
  controller.abort();
  assert.equal(await read(one), undefined);
  await f.write(false);
  assert.equal((await wait).reason, "disabled");
  assert.deepEqual(await read(late), { waitMs: 0 });
  assert.equal(await read(late), undefined);
  f.dispose();
  assert.equal(await read(two), undefined);
});

test("a detached sleep holds the stop boundary and automatic steps, without consuming a Goal round", async t => {
  const f = await sleepFixture();
  t.after(() => f.dispose());
  const { agent, ctx } = f;
  await f.write(true);
  const [sleep] = f.list(agent);
  const signal = new AbortController().signal;
  const round = { source: { kind: "goal", round: 2 } };
  const next = () => ({ kind: "enter" });
  const step = (messages, owner = agent) => ctx.emit("agent/pre-step", { agent: owner, messages, signal }, next);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const result = sleep.execute({ duration_ms: 1_800_000 }, { agent, signal }).catch(e => e);
  const resumed = [];
  const hold = (kind, promise) => Promise.resolve(promise).then(value => { resumed.push(kind); return value; });
  const closing = hold("close", ctx.emit("agent/turn-stopping", { agent, signal }));
  const auto = hold("goal", step([round]));
  const follow = hold("tool", step([]));
  t.mock.timers.tick(1_799_999);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(resumed, []);
  assert.deepEqual(await step([round], { ...agent }), { kind: "enter" });
  assert.deepEqual(await step([{ source: { kind: "user" } }]), { kind: "enter" });
  t.mock.timers.tick(1);
  assert.equal((await result).reason, "elapsed");
  assert.deepEqual(await Promise.all([closing, auto, follow]), [undefined, { kind: "enter" }, { kind: "enter" }]);
  assert.deepEqual(agent.inbox.nextStep, []);
});

test("a Bot script holds its own tool boundary so the very next step receives live steering", async t => {
  const f = await sleepFixture();
  t.after(() => f.dispose());
  const { agent, ctx } = f;
  await f.write(true);
  const [sleep] = f.list(agent);
  const signal = new AbortController().signal;
  const waiting = sleep.execute({ duration_ms: 60_000 }, { agent, signal, rootCallId: "bot" }).catch(e => e);
  const accept = { kind: "accept" };
  const post = callId => ctx.emit("tools/post-execute",
    { name: "run_code", callId, agent, signal }, { isError: false }, () => Promise.resolve(accept))
    ?? Promise.resolve(accept);
  const batch = (async () => {
    const decision = await post("bot");
    // The host claims the inbox *before* it calls agent/pre-step.
    return { decision, messages: [...agent.inbox.nextStep] };
  })();
  const goal = { source: { kind: "goal", round: 1 } };
  agent.inbox.nextStep.push(goal);
  ctx.emit("agent/inbox/inserted", { agent, message: goal });
  let other;
  post("unrelated").then(result => { other = result; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(other, accept);
  const steer = { source: { kind: "user" }, content: "Stop waiting and report" };
  agent.inbox.nextStep.push(steer);
  ctx.emit("agent/inbox/inserted", { agent, message: steer });
  assert.equal((await waiting).reason, "input");
  assert.deepEqual(await batch, { decision: accept, messages: [goal, steer] });
  assert.deepEqual(agent.inbox.nextStep, [goal, steer]);
});

test("stopping the parent turn releases a detached sleep even if the script has a different signal", async t => {
  const f = await sleepFixture();
  t.after(() => f.dispose());
  const { agent, ctx } = f;
  await f.write(true);
  const [sleep] = f.list(agent);
  const parent = new AbortController();
  const tool = new AbortController();
  const result = sleep.execute({ duration_ms: 60_000 }, { agent, signal: tool.signal }).catch(e => e);
  const stopped = ctx.emit("agent/turn-stopping", { agent, signal: parent.signal });
  const reason = new Error("Goal paused by user");
  parent.abort(reason);
  await stopped;
  assert.equal(tool.signal.aborted, false);
  const status = (await rest(f)).body.getReader();
  assert.deepEqual(JSON.parse(new TextDecoder().decode((await status.read()).value)), { waitMs: 0 });
  await status.cancel();
  assert.equal(await result, reason);
});

test("a retired DSH turn cannot leave a program-mode wait running", async () => {
  const f = await sleepFixture();
  const { agent, ctx } = f;
  agent.session = { id: agent.id };
  await f.write(true);
  const [tool] = f.list(agent);
  const exec = { agent, signal: AbortSignal.timeout(1200) };
  const wait = tool.execute({ duration_ms: 50_000 }, exec);
  ctx.emit("session/event", { id: agent.id }, { type: "turn/end" });
  await assert.rejects(tool.execute({ duration_ms: 1 }, exec), /already resting/);
  ctx.emit("session/event", agent.session, { type: "turn/end" });
  assert.equal((await wait).reason, "disabled");
  f.dispose();
});

test("turn cancellation, switching off, disposal and unload all clear active timers", async () => {
  const f = await sleepFixture();
  const { agent, ctx } = f;
  const args = { duration_ms: 43_200_000 };
  await f.write(true);
  const [tool] = f.list(agent);
  const ctrl = new AbortController();
  const wait = tool.execute(args, { agent, signal: ctrl.signal });
  const reason = new Error("User stopped generation");
  ctrl.abort(reason);
  await assert.rejects(wait, e => e === reason);
  await assert.rejects(tool.execute(args, { agent, signal: ctrl.signal }), e => e === reason);
  const exec = { agent, signal: AbortSignal.timeout(2000) };
  const first = tool.execute(args, exec);
  const other = { ...agent, id: "two" };
  f.agents.set(other.id, other);
  await f.reasoning({ ...route, sessionId: other.id, persistent: true });
  const second = tool.execute(args, { ...exec, agent: other });
  await f.write(false);
  assert.equal((await first).reason, "disabled");
  assert.deepEqual(f.list(agent), []);
  await assert.rejects(tool.execute(args, exec), /live Persistent/);
  await assert.rejects(tool.execute(args, { ...exec, agent: other }), /already resting/);
  ctx.emit("agent/disposed", { agent: other });
  await assert.rejects(second, /Session disposed/);
  await f.write(true);
  const final = tool.execute(args, exec);
  f.dispose();
  await assert.rejects(final, /unloaded/);
  await assert.rejects(tool.execute(args, exec), /live Persistent/);
});

const thirdParty = { ...route, model: "auto/auto/vendor/model-v1" };
for (const [api, selection, ids, top] of [
  ["openai-completions", thirdParty, ["off", "low", "medium", "high"], "high"],
  ["openai-completions", route, ["medium", "high", "xhigh", "auto"], "xhigh"],
  ["openai-responses", thirdParty, ["minimal", "low", "medium", "high", "xhigh", "max"], "max"],
  ["azure-openai-responses", thirdParty, ["off", "high", "none"], "high"],
  ["openai-completions", thirdParty, ["high", "MAX", "auto", "low", "off"], "MAX"],
  ["openai-responses", thirdParty, ["Xhigh", "vendor", "low", "medium"], "Xhigh"],
  ["openai-responses", thirdParty, ["ultra", "max", "high", "extra_high"], "ultra"],
  ["openai-responses", thirdParty, ["max", "mid", "vendor-pro", "auto"], "vendor-pro"],
  ["openai-completions", thirdParty, ["mid", "medium", "low"], "medium"],
  ["openai-completions", thirdParty, ["max", "vendor", "off"], "max"],
]) {
  test("Persistent uses the catalog ceiling · " + api + " · " + top, async () => {
    const f = await fixture();
    const { stream, write } = reasoningFixture(f, { api, selection, ids });
    const request = Object.freeze({ reasoningEffort: ids[0], signal: new AbortController().signal });
    const gpt = /gpt/i.test(selection.model);
    if (gpt) await f.set(selection, "fast");
    else await f.send({ ...selection, mode: "fast" }, 400);
    assert.deepEqual(await write(true), { canPersist: true, persistent: true });
    const config = stream(request);
    assert.equal(config.request.reasoningEffort, top);
    assert.equal(config.reasoningEffort, "high", "do not strip pi-ai options for local mode");
    assert.equal(request.reasoningEffort, ids[0]);
    const chat = api === "openai-completions";
    const input = [{ role: "user", content: "monitor" }];
    const native = chat ? { reasoning_effort: "wire-top", messages: input, enable_thinking: true }
      : { reasoning: { effort: "wire-top", summary: "auto" }, input, store: false };
    const body = await config.onPayload(Object.freeze(native));
    assert.equal(body.service_tier, gpt ? "fast" : undefined);
    assert.match(JSON.stringify(body), /<persistent_mode>/);
    assert.doesNotMatch(JSON.stringify(body), /"disabled"|experimental|codex_sleep/);
    if (chat) {
      assert.equal(body.reasoning_effort, "wire-top");
      assert.equal(body.enable_thinking, true);
      assert.equal(body.reasoning, undefined);
      assert.equal(body.messages[0].role, "system");
      assert.deepEqual(body.messages.slice(1), input);
    } else {
      assert.equal(body.reasoning, native.reasoning);
      assert.equal(body.include, undefined);
      assert.equal(body.input.find(item => item.role === "user"), input[0]);
    }
    assert.doesNotMatch(JSON.stringify(native), /persistent_mode/);
    for (const extra of [{ purpose: "title" }, { sessionId: "second" }, { provider: "second" }, { model: "else" }]) {
      assert.equal(stream({ ...request, ...extra }).request.reasoningEffort, ids[0]);
    }
    assert.equal((await write(false)).persistent, false);
    assert.equal(stream(request).request.reasoningEffort, ids[0]);
    f.dispose();
  });
}

test("the next real snapshot controls the ceiling, preserving native config updates and retry policy", async () => {
  const f = await fixture();
  const ids = ["off", "medium", "high"];
  const { stream, write } = reasoningFixture(f, { selection: thirdParty, ids });
  await write(true);
  const signal = new AbortController().signal;
  const next = () => stream({ signal, reasoningEffort: "medium" });
  assert.equal(next().request.reasoningEffort, "high");
  ids.push("xhigh");
  const current = next();
  assert.equal(current.request.reasoningEffort, "xhigh");
  const update = { type: "configuration_update", reasoning: { effort: "custom-wire" } };
  const signed = { type: "reasoning", encrypted_content: "opaque" };
  const body = await current.onPayload({ input: [update, signed], store: false, tools: [] });
  assert.equal(body.input[0], update);
  assert.equal(body.input[1], signed);
  assert.equal(body.reasoning, undefined);
  let calls = 0;
  const fail = new Error("raw upstream failure");
  const config = stream({ config: { onPayload() { calls++; throw fail; } } });
  await assert.rejects(config.onPayload({}), error => error === fail);
  assert.equal(calls, 1);
  ids.splice(0, ids.length, "off", "none", "auto", "disabled", "default");
  assert.equal(next().request.reasoningEffort, "medium");
  assert.equal(next().onPayload, undefined);
  assert.deepEqual(await f.reasoning(thirdParty), { persistent: false, canPersist: false });
  f.dispose();
});

test("Chat preserves the host prompt, tool ordering and reasoning replay across sleep and renewal", async () => {
  let now = Date.UTC(2026, 11, 30);
  const meta = { model_messages: { persistent_turn_budget: { budget_seconds: 3600, refresh_interval_seconds: 1800 } } };
  const tools = ["codex_curr_time", "codex_sleep"].map(name => ({ type: "function", function: { name } }));
  const rest = [
    { role: "user", content: "watch" },
    { role: "assistant", content: null, reasoning_content: "kept", reasoning_details: [{ signature: "signed" }],
      tool_calls: [{ id: "call", type: "function", function: { name: "codex_sleep", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "call", content: "elapsed" },
  ];
  for (const [role, content] of [["system", "bot rules"], ["developer", [{ type: "text", text: "bot rules" }]]]) {
    now = Date.UTC(2026, 11, 30);
    const turn = persistentTurn("chat", meta, () => now);
    const first = Object.freeze({ role, name: "host", content });
    const messages = Object.freeze([first, ...rest]);
    const body = { tools, messages };
    turn.apply(body);
    const policy = JSON.stringify(body.messages[0]);
    assert.equal(body.messages[0].role, role);
    assert.equal(body.messages[0].name, "host");
    assert.equal(Array.isArray(body.messages[0].content), Array.isArray(content));
    assert.match(policy, /bot rules.*<persistent_mode>.*codex_curr_time.*codex_sleep/);
    assert.match(policy, /01:00:00 UTC/);
    assert.deepEqual(body.messages.slice(1), rest);
    assert.equal(body.tools, tools);
    assert.doesNotMatch(JSON.stringify(messages), /persistent_mode/);
    now += 12300;
    turn.apply(body);
    assert.equal(JSON.stringify(body.messages[0]), policy, "stable prefix during the same budget window");
    now += 1800000;
    turn.apply(body);
    const renewed = JSON.stringify(body.messages[0]);
    assert.equal(renewed.match(/<persistent_mode>/g)?.length, 1);
    assert.doesNotMatch(renewed, /01:00:00 UTC/);
    assert.match(renewed, /01:30:12 UTC/);
  }
});

test("DS Bot affinity, tools, resting and cancellation work for third-party Chat without a Goal", async () => {
  const f = await sleepFixture(false, { selection: thirdParty, api: "openai-completions", ids: ["low", "high"] });
  const shared = "h:session:" + "f".repeat(54);
  f.listen((req, next) => req.sessionId === shared ? next() : f.dispatch({ ...req, sessionId: shared }, f.snap));
  await f.write(true);
  const signal = new AbortController().signal;
  const config = f.dispatch({ ...thirdParty, signal, inspect: true, reasoningEffort: "low" }, f.snap);
  assert.equal(config.request.reasoningEffort, "high");
  assert.equal(config.request.sessionId, shared);
  const [sleep, clock] = f.list(f.agent);
  assert.equal(clock.name, "codex_curr_time");
  const tools = [sleep, clock].map(tool => ({ type: "function", function: { name: tool.name } }));
  const bot = await config.onPayload({ tools, messages: [
    { role: "system", content: "Bot persona" }, { role: "user", content: "Finish the task" },
  ] });
  assert.deepEqual(bot.tools.map(tool => tool.function.name), ["codex_sleep", "codex_curr_time"]);
  assert.match(bot.messages[0].content, /^Bot persona.*<persistent_mode>.*keep going.*codex_curr_time.*codex_sleep/s);
  assert.doesNotMatch(bot.messages[0].content, /DSH Goal|create_goal|update_goal|group_goal/);
  const controller = new AbortController();
  const response = await rest(f, thirdParty, controller.signal);
  const reader = response.body.getReader();
  const read = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value));
  assert.equal((await read()).waitMs, 0);
  const waiting = sleep.execute({ duration_ms: 1800000 }, { agent: f.agent, signal });
  assert.equal((await read()).waitMs, 1800000);
  await f.write(false);
  assert.equal((await waiting).reason, "disabled");
  assert.equal((await read()).waitMs, 0);
  assert.deepEqual(f.list(f.agent), []);
  assert.equal(f.agent.inbox.nextStep.length, 0);
  controller.abort();
  f.dispose();
});

test("one preference follows the current protocol without leaking Codex overrides to Chat", async () => {
  const f = await fixture();
  const signal = new AbortController().signal;
  const response = reasoningFixture(f);
  await response.write(true);
  const codex = await response.stream({ signal }).onPayload({ store: false, input: [] });
  assert.equal(codex.reasoning.effort, "disabled");
  const chat = reasoningFixture(f, { api: "openai-completions", ids: ["off", "low", "high"] });
  const step = chat.stream({ signal, reasoningEffort: "low" });
  assert.equal(step.request.reasoningEffort, "high");
  const result = await step.onPayload({ messages: [], reasoning_effort: "high" });
  assert.equal(result.reasoning_effort, "high");
  assert.equal(result.reasoning, undefined);
  assert.equal(result.input, undefined);
  assert.match(result.messages[0].content, /<persistent_mode>/);
  await chat.write(false);
  assert.equal(reasoningFixture(f).stream({ signal }).onPayload, undefined);
  f.dispose();
});

test("a 30-minute experiment wait produces no polling or new turns on completion", async t => {
  const f = await sleepFixture(false, { selection: thirdParty, api: "openai-completions" });
  const { agent, ctx, snap } = f;
  agent.session = { id: agent.id };
  agent.steer = () => assert.fail("unexpected automatic continuation");
  Object.defineProperty(ctx, "goals", { get: () => assert.fail("must not control DSH Goals") });
  let streams = 0;
  const original = snap.models.streamSimple;
  snap.models.streamSimple = (...args) => { streams++; return original(...args); };
  const signal = new AbortController().signal;
  await f.write(true);
  const [sleep] = f.list(agent);
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: Date.UTC(2026, 11, 30) });
  const body = await f.stream({ signal }).onPayload({
    messages: [{ role: "user", content: "Watch the experiment" }],
    tools: [{ type: "function", function: { name: sleep.name } }],
  });
  assert.match(body.messages[0].content, /Avoid sleeping unless you are waiting for an external event/);
  assert.match(body.messages[0].content, /Before ending your turn, ask yourself/);
  let done = false;
  const result = sleep.execute({ duration_ms: 1_800_000 }, { agent, signal }).then(value => {
    done = true;
    return value;
  });
  t.mock.timers.tick(1_799_999);
  await Promise.resolve();
  assert.equal(done, false);
  assert.equal(streams, 1);
  t.mock.timers.tick(1);
  assert.equal((await result).reason, "elapsed");
  assert.equal(streams, 1, "DSH, not a timer, owns the model step after a tool result");
  ctx.emit("session/event", agent.session, { type: "turn/end" });
  t.mock.timers.tick(86_400_000);
  assert.deepEqual(agent.inbox.nextStep, []);
  assert.equal(streams, 1);
  f.dispose();
});
