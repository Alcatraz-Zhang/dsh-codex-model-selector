import { persistentPlan, persistentPayload, persistentTurn } from "./reasoning.js";

// Adapted from tlsneo/dsh-gpt-fastmode (MIT). DSH's prepared calls and
// ordinary calls both pass through PiAiAdapter.streamWithSnapshot.
export function installBridge(adapter, getMode, getReasoning = () => undefined, bindTurn) {
  const original = adapter.streamWithSnapshot;
  const descriptor = Object.getOwnPropertyDescriptor(adapter, "streamWithSnapshot");
  // DSH supplies the same cancellation signal for all steps of one turn.
  const turns = new WeakMap();
  let active = true;

  function streamWithSelection(options, snapshot) {
    if (!active || !options.sessionId || options.purpose !== undefined) {
      return original.call(this, options, snapshot);
    }
    const mode = /gpt/i.test(options.model) && getMode(options);
    const speed = mode === "fast" || mode === "ultrafast";
    const plan = getReasoning(options)?.persistent && persistentPlan(adapter, snapshot, options);
    let turn;
    if (plan) {
      const route = JSON.stringify([options.sessionId, options.provider, options.model, plan.wire.api]);
      turn = turns.get(options.signal);
      if (turn?.route !== route) {
        turn = persistentTurn(route, plan.wire);
        if (options.signal) turns.set(options.signal, turn);
      }
    } else if (options.signal) {
      turns.delete(options.signal);
    }
    if (!speed && !turn) return original.call(this, options, snapshot);
    const bindings = turn && bindTurn?.(options, turn.budget);

    // One snapshot per request. Leave the adapter's shared models, credentials,
    // headers and effort settings untouched, including during concurrent turns.
    const models = snapshot.models;
    const requestModels = {
      getModel: models.getModel.bind(models),
      streamSimple(model, context, streamOptions) {
        return models.streamSimple(model, context, {
          ...streamOptions,
          // pi-ai 1.11+ can encode effort in configuration_update input
          // items. Suppress it before serialization as well as on the body.
          ...(plan?.codex && { reasoning: undefined, reasoningEffort: undefined }),
          async onPayload(payload, wireModel) {
            const body = (await streamOptions.onPayload?.(payload, wireModel)) ?? payload;
            if (!body || typeof body !== "object" || Array.isArray(body)) {
              throw new TypeError("pi-ai request payload must be a JSON object");
            }
            let result = body;
            if (plan?.codex) result = persistentPayload(body, turn, bindings);
            else if (turn) {
              result = { ...body };
              turn.apply(result, bindings);
            }
            return speed ? { ...result, service_tier: mode } : result;
          },
        });
      },
    };
    // DSH validates effort before calling pi-ai. Never guess a wire value
    // or change the user's selection in the model directory.
    const request = plan && !plan.codex ? { ...options, reasoningEffort: plan.effort } : options;
    return original.call(this, request, { ...snapshot, models: requestModels });
  }

  Object.defineProperty(adapter, "streamWithSnapshot", {
    value: streamWithSelection, configurable: true, writable: true,
  });
  return () => {
    active = false;
    if (adapter.streamWithSnapshot !== streamWithSelection) return;
    if (descriptor) Object.defineProperty(adapter, "streamWithSnapshot", descriptor);
    else delete adapter.streamWithSnapshot;
  };
}
