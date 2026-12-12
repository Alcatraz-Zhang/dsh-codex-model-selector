// Adapted from tlsneo/dsh-gpt-fastmode (MIT). DSH's prepared calls and
// ordinary calls both pass through PiAiAdapter.streamWithSnapshot.
export function installBridge(adapter, getMode) {
  const original = adapter.streamWithSnapshot;
  const descriptor = Object.getOwnPropertyDescriptor(adapter, "streamWithSnapshot");
  let active = true;

  function streamWithSpeed(options, snapshot) {
    if (!active || !options.sessionId || options.purpose !== undefined || !/gpt/i.test(options.model)) {
      return original.call(this, options, snapshot);
    }
    const mode = getMode(options);
    if (mode !== "fast" && mode !== "ultrafast") return original.call(this, options, snapshot);

    // One snapshot per request. Leave the adapter's shared models, credentials,
    // headers and effort settings untouched, including during concurrent turns.
    const models = snapshot.models;
    const requestModels = {
      getModel: models.getModel.bind(models),
      streamSimple(model, context, streamOptions) {
        return models.streamSimple(model, context, {
          ...streamOptions,
          async onPayload(payload, wireModel) {
            const body = (await streamOptions.onPayload?.(payload, wireModel)) ?? payload;
            if (!body || typeof body !== "object" || Array.isArray(body)) {
              throw new TypeError("pi-ai request payload must be a JSON object");
            }
            return { ...body, service_tier: mode };
          },
        });
      },
    };
    return original.call(this, options, { ...snapshot, models: requestModels });
  }

  Object.defineProperty(adapter, "streamWithSnapshot", {
    value: streamWithSpeed, configurable: true, writable: true,
  });
  return () => {
    active = false;
    if (adapter.streamWithSnapshot !== streamWithSpeed) return;
    if (descriptor) Object.defineProperty(adapter, "streamWithSnapshot", descriptor);
    else delete adapter.streamWithSnapshot;
  };
}
