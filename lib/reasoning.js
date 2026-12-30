import { persistentTurn } from "./persistent-mode.js";

export { persistentTurn };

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
export function persistentModel(adapter, snapshot, { provider, model }) {
  if (!/gpt/i.test(model)) return;
  const wire = snapshot?.models?.getModel(provider, model);
  if (!["openai-responses", "azure-openai-responses"].includes(wire?.api)) return;
  const info = adapter.modelInfo?.(snapshot, provider, model);
  if (info?.reasoning?.efforts?.some(({ id }) => id && !/^(off|none|auto)$/i.test(id))) return wire;
}

export function canPersist(adapter, snapshot, selection) {
  return !!persistentModel(adapter, snapshot, selection);
}

// Codex resolves the local Persistent selection to "disabled" on the wire.
// Strip only the superseded hosted setting and conflicting effort updates.
// Keep other plugins' fields, tool definitions and replay items intact.
function withoutEffort(reasoning) {
  const { effort, experimental, ...rest } = reasoning ?? {};
  if (experimental) {
    const { persistent, ...others } = experimental;
    if (Object.keys(others).length) rest.experimental = others;
  }
  return rest;
}

function stripOverrides(input) {
  return input.flatMap(item => {
    if (item?.type !== "configuration_update" || !item.reasoning) return [item];
    const { reasoning, ...update } = item;
    const other = withoutEffort(reasoning);
    if (Object.keys(other).length) update.reasoning = other;
    return Object.keys(update).some(key => key !== "type" && key !== "id") ? [update] : [];
  });
}

export function persistentPayload(body, turn = persistentTurn(), bindings) {
  const { reasoning_effort, reasoning, tools, ...result } = body;
  if (tools !== undefined) {
    if (!Array.isArray(tools)) throw new TypeError("Responses tools must be an array");
    result.tools = tools.filter(tool => tool.type !== "clock");
  }
  result.reasoning = { ...withoutEffort(reasoning), effort: "disabled" };
  if (turn.lite) {
    result.reasoning.context = "all_turns";
    result.parallel_tool_calls = false;
  }
  if (Array.isArray(body.input) && body.input.some(item => item?.type === "configuration_update")) {
    result.input = stripOverrides(body.input);
  }
  // Pi normally requests encrypted reasoning only for an explicit effort.
  // Keep stateless continuations intact after suppressing its effort setting.
  if (body.store === false && !body.previous_response_id && !body.conversation) {
    const include = body.include ?? [];
    if (!include.includes("reasoning.encrypted_content")) result.include = [...include, "reasoning.encrypted_content"];
  }
  turn.apply(result, bindings);
  return result;
}
