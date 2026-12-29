// Both switches are local UI state. Persistent masks Ultra until the user
// switches it off. Neither string is a reasoning_effort accepted by pi-ai.
const normal = Object.freeze({ ultra: false, persistent: false });

// Keep the 1.2 speed domain intact, including when rolling the plugin back.
export const reasoningDomain = {
  name: "codex_model_selector_reasoning",
  version: 1,
  tables: {
    reasoning: {
      valueSchema: {
        parse(value) {
          if (typeof value?.ultra !== "boolean" || typeof value.persistent !== "boolean") {
            throw new TypeError("Invalid stored reasoning selection");
          }
          return { ultra: value.ultra, persistent: value.persistent };
        },
      },
    },
  },
};

// modelInfo reads DSH's exact local catalog snapshot. In particular, the
// highest ID can be high, xhigh, max or a route-specific level. DSH and
// pi-ai still own the mapping from that ID to the provider's wire spelling.
export function reasoningOptions(adapter, snapshot, { provider, model }) {
  const wire = snapshot?.models?.getModel(provider, model);
  const info = wire && adapter.modelInfo?.(snapshot, provider, model);
  const efforts = info?.reasoning?.efforts ?? [];
  const levels = efforts.map(item => item.id);
  const manual = levels.filter(id => !/^(off|none|auto|ultra|persistent)$/i.test(id));
  const preferred = info?.reasoning?.multiAgentReasoningEffort ?? wire?.multiAgentReasoningEffort
    ?? wire?.multi_agent_reasoning_effort;
  const highest = manual.includes(preferred) ? preferred : manual.find(id => id === "max") ?? manual.at(-1);
  return {
    ultraEffort: efforts.some(item => /^ultra$/i.test(item.id) || /^ultra$/i.test(item.name)) ? null : highest ?? null,
    canPersist: !!highest && ["openai-responses", "azure-openai-responses"].includes(wire.api),
  };
}

// A gateway can change protocol or replace its catalog without changing the
// model ID. Pause an incompatible preference in both the picker and the
// adapter. Never turn a masked Ultra back on just because Responses went away.
export function activeReasoning(choice, available) {
  if (!choice || (choice.persistent && !available.canPersist)) return normal;
  return { ultra: choice.ultra && !!available.ultraEffort, persistent: choice.persistent };
}

// As in Codex, Ultra changes the effort and enables proactive delegation.
// Use the tools DSH already offered to this turn. Hosted multi_agent has a
// different agent history format which DSH's pi-ai stream cannot replay.
export function ultraRequest(options, effort) {
  if (!effort) throw new Error("Ultra is unavailable for this model");
  const delegates = options.tools?.filter(tool => ["subagent", "subagent_fork", "spawn_agent"].includes(tool.name));
  const request = { ...options, reasoningEffort: effort };
  // DS Bot deliberately hides subagents. Only suggest its private work
  // channel when the host actually offered it, never a user-facing handoff.
  const bot = options.tools?.some(tool => tool.name === "delegate_work");
  let tools = delegates?.map(tool => tool.name).join(", ");
  if (!tools && bot) tools = 'delegate_work with deliver_to="me" for appropriate Bots on this team';
  // The 0.4 PTC preset can expose just run_code at the top level. The
  // generated SDK, not this plugin, determines which bindings are usable.
  if (!tools && options.tools?.some(tool => tool.name === "run_code")) {
    tools = "the subagent bindings exposed by the active run_code SDK (only if declared there)";
  }
  if (tools) {
    const hint = "Ultra mode: use " + tools + " proactively for independent parts of a complex task "
      + "when parallel work would help. Keep simple work local. Respect user instructions, permissions "
      + "and delegation limits. Coordinate ownership and verify the results before responding.";
    request.system = [options.system, hint].filter(Boolean).join("\n\n");
  }
  return request;
}

// Public Responses API persistent reasoning is mutually exclusive with
// effort. Keep DSH streaming, cancellation, tools and other reasoning fields.
export function persistentPayload(body, turn) {
  const { reasoning_effort: _flat, reasoning = {}, tools = [], ...rest } = body;
  const { effort: _effort, experimental, ...other } = reasoning ?? {};
  if (!Array.isArray(tools)) throw new TypeError("Responses tools must be an array");
  // pi-ai normally asks for encrypted reasoning only with an explicit effort.
  // Stateless continuations need it even when effort is omitted.
  if (body.store === false && !body.previous_response_id) {
    const include = body.include ?? [];
    if (!include.includes("reasoning.encrypted_content")) rest.include = [...include, "reasoning.encrypted_content"];
    if (turn && Array.isArray(body.input)) rest.input = turn.restore(body.input);
  }
  return {
    ...rest,
    tools: tools.some(tool => tool.type === "clock") ? tools : [...tools, { type: "clock" }],
    reasoning: {
      ...other,
      experimental: { ...experimental, persistent: { deadline: "24h" } },
    },
  };
}

const timing = new Set(["reasoning_deadline", "current_time_reminder", "clock_call", "clock_call_output"]);

function anchor(item) {
  if (item?.type === "function_call" || item?.type === "custom_tool_call") return item.call_id && "call:" + item.call_id;
  if (item?.type === "reasoning" || item?.role === "assistant") return item.id;
}

// DSH replays the signed reasoning, messages, phases and calls. pi-ai skips
// hosted clock events. Preserve just those gaps, keyed to actual replayed
// item IDs. Never reinsert messages dropped by compaction, or persist a log.
export function persistentTurn(route) {
  const gaps = new Map();
  function remember(output) {
    let pending = [];
    let last;
    for (const item of output) {
      if (timing.has(item?.type)) {
        pending.push(item);
        continue;
      }
      const key = anchor(item);
      if (!key) continue;
      last = key;
      if (!pending.length) continue;
      gaps.set(key, { before: pending, after: [] });
      pending = [];
    }
    if (pending.length && last) gaps.set(last, { before: gaps.get(last)?.before ?? [], after: pending });
  }
  return {
    route,
    observe(next) {
      // Some gateways strip response.output from the terminal event. Keep
      // only clock items and IDs from that stream until completion.
      const partial = [];
      return (event, model) => {
        if (event?.type === "response.output_item.done" && event.item) {
          const { type, role, id, call_id } = event.item;
          partial.push(timing.has(type) ? event.item : { type, role, id, call_id });
        } else if (event?.type === "response.completed") {
          const output = event.response?.output;
          remember(Array.isArray(output) && output.some(x => timing.has(x?.type)) ? output : partial);
          partial.length = 0;
        }
        return next?.(event, model);
      };
    },
    restore(input) {
      if (!gaps.size) return input;
      const seen = new Set(input.filter(item => timing.has(item?.type)).map(item => item.id));
      const result = [];
      function append(items) {
        for (const item of items) {
          if (seen.has(item.id)) continue;
          result.push(item);
          seen.add(item.id);
        }
      }
      for (const item of input) {
        const gap = gaps.get(anchor(item));
        if (gap) append(gap.before);
        result.push(item);
        if (gap) append(gap.after);
      }
      return result;
    },
  };
}
