import { addMode, turnBudget } from "./persistent-mode.js";

// Keep the 1.2 speed domain intact, including when rolling the plugin back.
export const reasoningDomain = {
  name: "codex_model_selector_reasoning",
  version: 1,
  tables: {
    reasoning: {
      valueSchema: {
        parse(value) {
          if (typeof value?.persistent !== "boolean") {
            throw new TypeError("Invalid stored reasoning selection");
          }
          // Ignore obsolete fields in preferences saved by preview builds.
          return { persistent: value.persistent };
        },
      },
    },
  },
};

// Read only DSH's local model catalog. A gateway may change protocols
// without changing its ID, so check the snapshot used for each request.
export function canPersist(adapter, snapshot, { provider, model }) {
  if (!/gpt/i.test(model)) return false;
  const wire = snapshot?.models?.getModel(provider, model);
  if (!["openai-responses", "azure-openai-responses"].includes(wire?.api)) return false;
  const info = adapter.modelInfo?.(snapshot, provider, model);
  return !!info?.reasoning?.efforts?.some(({ id }) => id && !/^(off|none|auto)$/i.test(id));
}

// Public Responses API persistent reasoning is mutually exclusive with
// effort. Keep DSH streaming, cancellation, tools and other reasoning fields.
export function persistentPayload(body, turn = persistentTurn(), bindings) {
  const { reasoning_effort: _flat, reasoning = {}, tools = [], ...rest } = body;
  const { effort: _effort, experimental, ...other } = reasoning ?? {};
  if (!Array.isArray(tools)) throw new TypeError("Responses tools must be an array");
  // pi-ai normally asks for encrypted reasoning only with an explicit effort.
  // Stateless continuations need it even when effort is omitted.
  if (body.store === false && !body.previous_response_id && !body.conversation) {
    const include = body.include ?? [];
    if (!include.includes("reasoning.encrypted_content")) rest.include = [...include, "reasoning.encrypted_content"];
    if (Array.isArray(body.input)) rest.input = turn.restore(body.input);
  }
  const result = {
    ...rest,
    tools: tools.some(tool => tool.type === "clock") ? tools : [...tools, { type: "clock" }],
    reasoning: {
      ...other,
      experimental: { ...experimental, persistent: { deadline: "24h" } },
    },
  };
  addMode(result, turn.budget, bindings);
  return result;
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
  const budget = turnBudget();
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
    route, budget,
    observe(next) {
      // Some gateways strip response.output from the terminal event. Keep
      // only clock items and IDs from that stream until completion.
      const partial = [];
      return (event, model) => {
        if (event?.type === "response.output_item.done" && event.item) {
          budget.observe(event.item);
          const { type, role, id, call_id } = event.item;
          partial.push(timing.has(type) ? event.item : { type, role, id, call_id });
        } else if (event?.type === "response.completed" || event?.type === "response.incomplete") {
          const output = event.response?.output;
          if (Array.isArray(output)) output.forEach(budget.observe);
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
