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
export function persistentPlan(adapter, snapshot, { provider, model }) {
  const wire = snapshot?.models?.getModel(provider, model);
  const responses = wire?.api === "openai-responses" || wire?.api === "azure-openai-responses";
  if (!responses && wire?.api !== "openai-completions") return;
  // DSH reports levels in escalation order. Select the level ID, leaving
  // its wire value (sometimes just a thinking toggle) to the provider.
  const levels = adapter.modelInfo?.(snapshot, provider, model)?.reasoning?.efforts;
  if (!Array.isArray(levels)) return;
  const top = levels.findLast(level => typeof level?.id === "string" && level.id.trim()
    && !/^(off|none|disabled|auto|default|provider_default|cms:default|persistent)$/i.test(level.id));
  if (!top) return;
  // Only GPT-6.3 Astra advertises Persistent in Codex's bundled catalog.
  // Match the final ID after any gateway groups. Speed keeps its own GPT rule.
  const codex = responses && /(?:^|\/)gpt-6\.3-astra$/i.test(model);
  return { wire, codex, effort: top.id };
}

export function canPersist(adapter, snapshot, selection) {
  return !!persistentPlan(adapter, snapshot, selection);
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
