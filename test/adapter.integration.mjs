// Optional: npm run test:dsh -- /path/to/a/project/with/dsh
// Load the installed adapter and its own pi-ai dependency. The only transport
// in this fixture is an in-memory HTTP 400, so errors and retries are observable.
import assert from "node:assert/strict";
import { createRequire, findPackageJSON } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { installBridge } from "../lib/bridge.js";

const root = process.argv[2];
const load = path => import(pathToFileURL(path).href);

for (const protocol of ["openai-responses", "openai-completions"]) {
  test("installed DSH adapter · " + protocol, { skip: !root && "Supply the DSH installation directory" }, async () => {
    const host = createRequire(resolve(root, "package.json"));
    const entry = host.resolve("@deepseek-ai/dsh-llm-pi-ai");
    const { PiAiAdapter } = await load(entry);
    const responses = protocol === "openai-responses";
    const pi = findPackageJSON("@earendil-works/pi-ai", entry);
    const apiPath = host(pi).exports["./api/*"].import.replace("*", protocol + ".lazy");
    const sdk = await load(resolve(dirname(pi), apiPath));
    const api = responses ? sdk.openAIResponsesApi() : sdk.openAICompletionsApi();
    const provider = "test-gateway";
    const id = "auto/gPt-test";
    const requests = [];
    const model = {
      api: protocol, id, name: id, provider, baseUrl: "https://transport.invalid/v1",
      reasoning: true, input: ["text"], contextWindow: 128000, maxTokens: 8192,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      thinkingLevelMap: { off: null, minimal: null, max: "gateway-max" },
    };
    const piProvider = {
      id: provider, name: provider, getModels: () => [model],
      auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: { apiKey: "fixture" }, source: "fixture" }) } },
      streamSimple(model, context, options) {
        return api.streamSimple(model, context, {
          ...options,
          async fetch(_url, init) {
            requests.push(JSON.parse(init.body));
            return Response.json({ error: { message: "fixture rejection", type: "invalid_request_error" } }, { status: 400 });
          },
        });
      },
    };
    const profiles = new Map([[provider, {
      piProvider, modelErrors: new Map(), configuredMaxTokens: new Map(), streamIdleTimeoutMs: 5000,
    }]]);
    const adapter = new PiAiAdapter({ profiles: () => profiles, resolveApiKey: async () => "fixture" });
    const request = {
      provider, model: id, sessionId: "sample", reasoningEffort: "high", signal: new AbortController().signal,
      messages: [{ role: "user", content: [{ type: "text", text: "Example" }] }],
      tools: [{ name: "subagent", description: "Example", parameters: { type: "object", properties: {} } }],
    };
    let speed, choice;
    const restore = installBridge(adapter, () => speed, () => choice);
    const prepared = await adapter.prepareCall(provider, id);
    async function capture(source) {
      const before = requests.length;
      const events = [];
      try {
        for await (const chunk of source.stream(request)) events.push(chunk);
      } catch (error) {
        events.push(error.message);
      }
      assert.match(JSON.stringify(events), /fixture rejection/);
      assert.equal(requests.length, before + 1, "one request per stream, no retry");
      return requests.at(-1);
    }
    const effort = body => responses ? body.reasoning.effort : body.reasoning_effort;
    const initial = await capture(adapter);
    assert.equal(effort(initial), "high");
    assert.equal(initial.service_tier, undefined);
    speed = "fast";
    choice = { ultra: true, persistent: false };
    const ultra = await capture(prepared);
    assert.equal(effort(ultra), "gateway-max");
    assert.equal(ultra.service_tier, "fast");
    assert.match(JSON.stringify(ultra), /Ultra mode: use subagent/);
    if (responses) {
      speed = "ultrafast";
      choice = { ultra: true, persistent: true };
      const persistent = await capture(prepared);
      assert.equal(persistent.reasoning.experimental.persistent.deadline, "24h");
      assert.equal(persistent.service_tier, "ultrafast");
      assert.equal(persistent.tools.filter(t => t.type === "clock").length, 1);
      assert.ok(persistent.include.includes("reasoning.encrypted_content"));
      assert.equal(persistent.reasoning.effort, undefined);
      assert.ok(!persistent.input.some(x => x.type === "configuration_update"));
      assert.doesNotMatch(JSON.stringify(persistent), /Ultra mode:/);
    }
    restore();
    assert.deepEqual(await capture(prepared), initial);
  });
}
