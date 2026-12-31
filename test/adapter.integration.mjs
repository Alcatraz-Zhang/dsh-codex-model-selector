// Optional: npm run test:dsh -- /path/to/a/project/with/dsh
// Load the installed adapter and its own pi-ai dependency. All transports are
// in memory, including the SSE loop and HTTP 400 for observing retries.
import assert from "node:assert/strict";
import { createRequire, findPackageJSON } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { installBridge } from "../lib/bridge.js";
import { createSleepTool } from "../lib/sleep.js";
import "./goal.integration.mjs";

const root = process.argv[2];
const load = path => import(pathToFileURL(path).href);

function sse(output) {
  const events = [];
  function emit(type, data) {
    const json = JSON.stringify({ type, sequence_number: events.length, ...data });
    events.push("event: " + type + "\ndata: " + json + "\n\n");
  }
  const response = { id: "resp_fixture", object: "response", status: "in_progress", output: [] };
  emit("response.created", { response });
  for (const [output_index, item] of output.entries()) {
    const call = item.type === "function_call";
    emit("response.output_item.added", { output_index, item: call ? { ...item, arguments: "" } : item });
    if (call) emit("response.function_call_arguments.delta", { output_index, item_id: item.id, delta: item.arguments });
    emit("response.output_item.done", { output_index, item });
  }
  // A gateway may omit the accumulated output from the terminal event.
  emit("response.completed", { response: { ...response, status: "completed",
    usage: { input_tokens: 8, output_tokens: 5, total_tokens: 13 } } });
  return new Response(events.join(""), { headers: { "Content-Type": "text/event-stream" } });
}

// Use the installed DSH version to check both sides of the local tool
// contract, then send its public schema through that version's pi-ai adapter.
async function clockDeclarations(host) {
  const api = await load(host.resolve("@deepseek-ai/dsh-tools"));
  const agent = { id: "sample", model: { current: () => ({}) }, inbox: { nextStep: [] } };
  let tools;
  createSleepTool(() => "sample").register({
    agents: new Map([[agent.id, agent]]),
    on() {},
    effect: start => start(),
    tools: { include: source => { tools = source.getAll(agent); } },
  });
  const schemas = [];
  for (const tool of tools) {
    api.assertObjectJsonSchema(tool.parameters);
    api.assertSupportedJsonSchema(tool.output.schema);
    const args = tool.name === "codex_sleep" ? { duration_ms: 1 } : {};
    assert.deepEqual(api.validateJsonSchemaValue(tool.parameters, args), []);
    const result = await tool.execute(args, { agent, signal: AbortSignal.timeout(1000) });
    assert.deepEqual(api.validateJsonSchemaValue(tool.output.schema, result), []);
    schemas.push(api.projectToolSchema(tool, true));
  }
  return { schemas, tools, agent };
}

if (process.argv[3]) test("DS Bot exposes both Persistent tools without Goal", async () => {
  const host = createRequire(resolve(root, "package.json"));
  const sdk = await load(resolve(process.argv[3], "src/host/code-mode/sdk-gen.js"));
  const { schemas } = await clockDeclarations(host);
  for (const mode of ["off", "hybrid"]) {
    for (const tool of schemas) assert.ok(sdk.isDirectTool(tool, mode), mode + ": " + tool.name);
  }
  // 0.4.15's script allowlist excludes custom functions. Its code-only mode
  // and the newer layered SDK expose them under their original names.
  const modes = sdk.CONTROL_PLANE_TOOLS ? ["code-only", "layered", "script"] : ["code-only"];
  for (const mode of modes) {
    const paths = sdk.buildBindings(schemas, mode).map(binding => binding.dotPath).sort();
    assert.deepEqual(paths, ["codex_curr_time", "codex_sleep"], mode);
  }
});

function chatStream(call) {
  const events = [
    { delta: { role: "assistant", reasoning_content: "checking" }, finish_reason: null },
    { delta: { tool_calls: [{ index: 0, type: "function", id: "call_wait", function: call }] }, finish_reason: null },
    { delta: {}, finish_reason: "tool_calls" },
  ].map(choice => "data: " + JSON.stringify({ id: "chat_fixture", object: "chat.completion.chunk",
    choices: [{ index: 0, ...choice }] }) + "\n\n").join("");
  return new Response(events + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

for (const [protocol, id, codex = false] of [
  ["openai-responses", "auto/auto/gPt-6.3-astra", true],
  ["openai-responses", "codex/GPT-5.5"],
  ["openai-responses", "gpt-6.2-astra"],
  ["openai-responses", "auto/auto/vendor-r"],
  ["openai-completions", "codex/gPt-6.3-astra"],
  ["openai-completions", "auto/auto/vendor-c"],
]) {
  test("installed DSH adapter · " + protocol + " · " + id, { skip: !root && "Supply the DSH installation directory" }, async () => {
    const host = createRequire(resolve(root, "package.json"));
    const entry = host.resolve("@deepseek-ai/dsh-llm-pi-ai");
    const { PiAiAdapter } = await load(entry);
    const responses = protocol === "openai-responses";
    const pi = findPackageJSON("@earendil-works/pi-ai", entry);
    const apiPath = host(pi).exports["./api/*"].import.replace("*", protocol + ".lazy");
    const sdk = await load(resolve(dirname(pi), apiPath));
    const api = responses ? sdk.openAIResponsesApi() : sdk.openAICompletionsApi();
    const provider = "test-gateway";
    const gpt = /gpt/i.test(id);
    const requests = [];
    let reply;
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
            if (reply) return reply;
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
    async function capture(source, input = request, conflict = false) {
      const before = requests.length;
      const events = [];
      try {
        for await (const chunk of source.stream(input)) events.push(chunk);
      } catch (error) {
        events.push(error.message);
      }
      if (conflict) {
        assert.match(JSON.stringify(events), /dsh-responses-persistent/);
        assert.equal(requests.length, before, "conflicting Persistent handlers must stop before fetch");
        return;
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
    choice = { persistent: false };
    const normal = await capture(prepared);
    assert.equal(effort(normal), "high");
    assert.deepEqual(normal, gpt ? { ...initial, service_tier: "fast" } : initial);
    // Multi-step work needs the same policy even without clock or sleep tools.
    choice = { persistent: true };
    const work = await capture(prepared, request);
    const context = JSON.stringify(responses ? work.input : work.messages);
    assert.match(context, /<persistent_mode>.*achieved and verified.*keep going.*negligible improvement/);
    assert.equal(context.match(/<persistent_mode>/g)?.length, 1);
    assert.doesNotMatch(context, /update_up_next|send_message_to_user_async/);
    assert.doesNotMatch(context, /codex_sleep|codex_curr_time/);
    // Classic Agent owns Goal policy. Persistent must not veto the host or
    // add a second set of rules for choosing a long-running objective.
    const native = {
      ...request, system: "create_goal may infer goal intent from a direct human request in any language.",
      tools: ["create_goal", "get_goal", "update_goal"].map(name => ({ ...request.tools[0], name })),
    };
    const classic = await capture(prepared, native);
    assert.match(JSON.stringify(classic), /create_goal may infer goal intent/);
    assert.deepEqual(classic.tools.map(tool => responses ? tool.name : tool.function.name),
      native.tools.map(tool => tool.name));
    assert.doesNotMatch(JSON.stringify(classic), /schedule follow-up turns on your own|Do not automatically create/);
    assert.equal(classic.tool_choice, initial.tool_choice);
    if (codex) {
      speed = "ultrafast";
      const { schemas, tools, agent } = await clockDeclarations(host);
      const task = { ...request, tools: [...request.tools, ...schemas] };
      const persistent = await capture(prepared, task);
      assert.equal(persistent.reasoning.experimental?.persistent, undefined);
      assert.equal(persistent.reasoning.context, undefined);
      assert.equal(persistent.service_tier, "ultrafast");
      assert.equal(persistent.tools.filter(t => t.type === "clock").length, 0);
      assert.equal(persistent.tools.filter(t => t.name === "codex_curr_time").length, 1);
      const local = persistent.tools.filter(t => t.type === "function" && t.name === "codex_sleep");
      assert.equal(local.length, 1);
      assert.deepEqual(local[0].parameters.required, ["duration_ms"]);
      assert.equal(local[0].parameters.properties.duration_ms.type, "integer");
      assert.ok(persistent.tools.some(t => t.name === "subagent"));
      assert.ok(persistent.include.includes("reasoning.encrypted_content"));
      assert.equal(persistent.reasoning.effort, "disabled");
      assert.ok(!persistent.input.some(x => x.type === "configuration_update"));
      assert.equal(persistent.instructions, initial.instructions);
      const modes = persistent.input.filter(x => x.role === "developer" && x.content?.[0]?.text?.startsWith("<persistent_mode>"));
      assert.equal(modes.length, 1);
      const taskIndex = persistent.input.findLastIndex(x => x.role === "user");
      assert.equal(persistent.input[taskIndex - 2], modes[0]);
      assert.match(persistent.input[taskIndex - 1].content[0].text, /^<developer_instructions>/);
      assert.match(persistent.input.at(-1).content[0].text, /^<current_time_reminder>/);
      assert.match(modes[0].content[0].text, /codex_sleep/);
      assert.ok(!JSON.stringify(initial).includes("<persistent_mode>"));

      assert.match(modes[0].content[0].text, /codex_curr_time/);
      assert.match(JSON.stringify(persistent.input), /The task deadline is .*? UTC/);

      // Dispatch each local tool through its actual DSH schema, replay a
      // signed reasoning item and feed the result and steering back to Pi.
      const messages = [...request.messages];
      for (const [i, tool] of [...tools].reverse().entries()) {
        const args = tool.name === "codex_sleep" ? { duration_ms: 1 } : {};
        const output = [
          { type: "reasoning", id: "rs_" + i, summary: [], encrypted_content: "opaque" },
          { type: "function_call", id: "fc_" + i, call_id: "call_" + i, name: tool.name, arguments: JSON.stringify(args) },
        ];
        reply = sse(output);
        const content = [];
        let replayState;
        const count = requests.length;
        for await (const event of prepared.stream({ ...task, messages })) {
          if (event.type === "block-end") content.push(event.block);
          if (event.type === "finish") {
            assert.equal(event.reason.kind, "tool-calls");
            replayState = event.replayState;
          }
        }
        reply = undefined;
        assert.ok(replayState);
        assert.equal(requests.length, count + 1);
        const start = requests.at(-1);
        const call = content.at(-1);
        assert.equal(call.name, tool.name);
        const result = await tool.execute(JSON.parse(call.arguments), { agent, signal: request.signal });
        if (tool.name === "codex_sleep") assert.equal(result.reason, "elapsed");
        else assert.match(result.current_time, / UTC$/);
        messages.push(
          { role: "assistant", source: { kind: "model", provider, model: id, replayState }, content },
          { role: "tool", toolCallId: call.id, source: { kind: "tool", callId: call.id },
            content: tool.output.render(args, result) },
          { role: "user", content: [{ type: "text", text: "Also check the result" }] },
        );
        const continued = await capture(prepared, { ...task, messages });
        assert.deepEqual(continued.input.slice(0, start.input.length), start.input);
        const replay = continued.input.slice(start.input.length);
        assert.deepEqual(replay.slice(0, 2).map(item => item.type), output.map(item => item.type));
        assert.equal(replay[0].encrypted_content, "opaque");
        assert.equal(replay[2].type, "function_call_output");
        assert.equal(replay[2].call_id, replay[1].call_id);
        assert.ok(JSON.stringify(replay[2]).includes(tool.name === "codex_sleep" ? "elapsed" : "current_time"));
        assert.equal(replay[3].role, "user");
        assert.deepEqual(continued.reasoning, start.reasoning);
        assert.deepEqual(continued.tools, start.tools);
      }

      await capture(prepared, { ...request, tools: [
        { ...request.tools[0], name: "clock__curr_time", description: "Return the current UTC time." },
        { ...request.tools[0], name: "clock__sleep", description: "Wait until the duration elapses or new input arrives. Return elapsed milliseconds and UTC time." },
      ] }, true);
      choice = { persistent: false };
      assert.deepEqual(await capture(prepared), { ...initial, service_tier: "ultrafast" });
    } else {
      const { schemas, tools, agent } = await clockDeclarations(host);
      const task = { ...request, system: "Keep the original host rules.", tools: [...request.tools, ...schemas] };
      const modelInfo = adapter.modelInfo(adapter.current(), provider, id);
      const top = modelInfo.reasoning.efforts.at(-1).id;
      choice = { persistent: false };
      const highest = await capture(adapter, { ...task, reasoningEffort: top });
      choice = { persistent: true };
      const active = await capture(prepared, task);
      assert.equal(effort(active), effort(highest));
      assert.equal(effort(active), top === "max" ? "gateway-max" : top);
      assert.equal(active.service_tier, gpt ? "fast" : undefined);
      assert.equal(request.reasoningEffort, "high");
      assert.deepEqual(active.tools, highest.tools);
      assert.equal(active.tools.some(t => t.type === "clock"), false);
      const records = responses ? active.input : active.messages;
      assert.match(JSON.stringify(records), /<persistent_mode>.*codex_curr_time.*codex_sleep/);
      assert.doesNotMatch(JSON.stringify(records), /"disabled"/);
      if (responses) {
        assert.deepEqual(active.reasoning, highest.reasoning);
        assert.deepEqual(active.include, highest.include);
        assert.equal(active.instructions, highest.instructions);
        assert.deepEqual(records.filter(x => x.type === "configuration_update"),
          highest.input.filter(x => x.type === "configuration_update"));
      } else {
        assert.ok(["developer", "system"].includes(records[0].role));
        assert.match(JSON.stringify(records[0]), /Keep the original host rules/);
        assert.deepEqual(records.slice(1), highest.messages.slice(1));
        assert.equal(active.input, undefined);
        const sleep = tools.find(t => t.name === "codex_sleep");
        const args = { duration_ms: 1 };
        reply = chatStream({ name: sleep.name, arguments: JSON.stringify(args) });
        const content = [];
        let replayState;
        const count = requests.length;
        for await (const event of prepared.stream(task)) {
          if (event.type === "block-end") content.push(event.block);
          if (event.type === "finish") {
            assert.equal(event.reason.kind, "tool-calls");
            replayState = event.replayState;
          }
        }
        reply = undefined;
        assert.equal(requests.length, count + 1);
        const call = content.at(-1);
        assert.equal(call.name, sleep.name);
        const result = await sleep.execute(JSON.parse(call.arguments), { agent, signal: request.signal });
        assert.equal(result.reason, "elapsed");
        const messages = [
          ...task.messages,
          { role: "assistant", source: { kind: "model", provider, model: id, replayState }, content },
          { role: "tool", toolCallId: call.id, source: { kind: "tool", callId: call.id }, content: sleep.output.render(args, result) },
        ];
        const continued = await capture(prepared, { ...task, messages });
        assert.deepEqual(continued.messages.slice(0, records.length), records);
        const tail = continued.messages.slice(records.length);
        assert.deepEqual(tail.map(item => item.role), ["assistant", "tool"]);
        assert.equal(tail[0].tool_calls[0].id, tail[1].tool_call_id);
        assert.match(JSON.stringify(tail[1]), /elapsed/);
        assert.equal(effort(continued), effort(highest));
        choice = { persistent: false };
        const control = await capture(prepared, { ...task, messages, reasoningEffort: top });
        assert.deepEqual(tail, control.messages.slice(records.length), "same tool and reasoning replay as native DSH");
        choice = { persistent: true };
      }
      await capture(prepared, { ...request, tools: [
        { ...request.tools[0], name: "clock__curr_time", description: "Return the current UTC time." },
        { ...request.tools[0], name: "clock__sleep", description: "Wait until the duration elapses or new input arrives. Return elapsed milliseconds and UTC time." },
      ] }, true);
      choice = { persistent: false };
      assert.deepEqual(await capture(prepared), normal);
    }
    restore();
    assert.deepEqual(await capture(prepared), initial);
  });
}
