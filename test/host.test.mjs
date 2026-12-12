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

async function fixture(records = new Map()) {
  const disposers = [];
  const adapter = new Adapter();
  const agents = new Map();
  const adapters = new Map([["gateway", { adapter }], ["second", { adapter }]]);
  let endpoint, sync;
  const ctx = {
    effect(fn) { disposers.push(fn()); },
    inject(services, fn) { fn(ctx); },
    on(event, handler) { assert.equal(event, "llm/adapters-updated"); sync = handler; },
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
    adapter, adapters, sync, send, set,
    stream: selection => adapter.streamWithSnapshot(selection, snapshot),
    dispose() { for (const dispose of disposers.reverse()) dispose(); },
  };
}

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
