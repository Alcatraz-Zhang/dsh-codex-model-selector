import { canPersist, persistentPayload, persistentTurn } from "./reasoning.js";

// Adapted from tlsneo/dsh-gpt-fastmode (MIT). DSH's prepared calls and
// ordinary calls both pass through PiAiAdapter.streamWithSnapshot.
export function installBridge(adapter, getMode, getReasoning = () => undefined, bindTurn) {
  const original = adapter.streamWithSnapshot;
  const descriptor = Object.getOwnPropertyDescriptor(adapter, "streamWithSnapshot");
  // DSH supplies the same cancellation signal for all steps of one turn.
  const turns = new WeakMap();
  let active = true;

  function streamWithSelection(options, snapshot) {
    if (!active || !options.sessionId || options.purpose !== undefined || !/gpt/i.test(options.model)) {
      return original.call(this, options, snapshot);
    }
    const mode = getMode(options);
    const speed = mode === "fast" || mode === "ultrafast";
    const persistent = getReasoning(options)?.persistent && canPersist(adapter, snapshot, options);
    let turn;
    if (persistent) {
      const route = JSON.stringify([options.sessionId, options.provider, options.model]);
      turn = turns.get(options.signal);
      if (turn?.route !== route) {
        turn = persistentTurn(route);
        if (options.signal) turns.set(options.signal, turn);
      }
    } else if (options.signal) {
      turns.delete(options.signal);
    }
    if (!speed && !persistent) return original.call(this, options, snapshot);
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
          ...(persistent && { reasoning: undefined }),
          ...(turn && { onProviderStreamEvent: turn.observe(streamOptions.onProviderStreamEvent) }),
          async onPayload(payload, wireModel) {
            const body = (await streamOptions.onPayload?.(payload, wireModel)) ?? payload;
            if (!body || typeof body !== "object" || Array.isArray(body)) {
              throw new TypeError("pi-ai request payload must be a JSON object");
            }
            const result = persistent ? persistentPayload(body, turn, bindings) : body;
            return speed ? { ...result, service_tier: mode } : result;
          },
        });
      },
    };
    return original.call(this, options, { ...snapshot, models: requestModels });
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
