import { installBridge } from "./bridge.js";

export const name = "dsh-codex-model-selector";
export const inject = ["llm", "storageDomain"];

const speedDomain = {
  name: "codex_model_selector",
  version: 1,
  tables: {
    speed: {
      valueSchema: {
        parse(value) {
          if (value === "fast" || value === "ultrafast") return value;
          throw new TypeError("Invalid stored speed");
        },
      },
    },
  },
};

function keyOf({ sessionId, provider, model }) {
  return JSON.stringify([sessionId, provider, model]);
}

// DS Bot may replace sessionId with a cache key shared by several forks.
// The DSH turn signal survives both its in-place rewrite and llm.stream re-entry.
// Keep the original ID local to the lookup, never in a payload or header.
function speedLookup(ctx, speed) {
  const originals = new WeakMap();
  const isAffinity = id => /^h:session:[a-f0-9]{54}$/.test(id);
  ctx.on("llm/stream", ({ signal, sessionId, purpose, model }, next) => {
    if (signal && sessionId && purpose === undefined && /gpt/i.test(model) && !isAffinity(sessionId)) {
      const previous = originals.get(signal);
      // A caller sharing a signal across conversations has no unique owner.
      originals.set(signal, previous === undefined || previous === sessionId ? sessionId : null);
    }
    return next();
  }, { prepend: true });

  return ({ signal, sessionId, provider, model }) => {
    const source = isAffinity(sessionId) ? originals.get(signal) : sessionId;
    return source ? speed.get(keyOf({ sessionId: source, provider, model })) : undefined;
  };
}

function json(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

// DSH authenticates owner requests and caps buffered JSON before dispatch.
// Reading a preference never wakes a dormant agent or contacts the provider.
function speedRoute(ctx, speed, bridges) {
  return {
    path: "/api/dsh-codex-model-selector/speed",
    methods: ["POST"],
    requestBody: "buffered",
    async fetch(request) {
      const data = await request.json().catch(() => null);
      if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")
        || !data || typeof data !== "object" || Array.isArray(data)
        || ![data.sessionId, data.provider, data.model].every(v => typeof v === "string" && v.length && v.length <= 1024)
        || !/gpt/i.test(data.model)
        || Object.keys(data).length !== (data.mode === undefined ? 3 : 4)
        || ![undefined, "standard", "fast", "ultrafast"].includes(data.mode)) {
        return json({ error: "Invalid speed request" }, 400);
      }
      const { sessionId, provider, model, mode } = data;
      const key = keyOf(data);
      try {
        if (mode === undefined) return json({ mode: speed.get(key) ?? "standard" });

        let agent = ctx.agents.get(sessionId);
        if (!agent) {
          const resolved = await ctx.sessionController.resolveAgent(sessionId);
          if (resolved.error) return json({ error: resolved.error.message }, 409);
          agent = resolved.agent;
        }
        if (!agent || ctx.agents.get(sessionId) !== agent || request.signal.aborted) {
          return json({ error: "Session unavailable" }, 409);
        }
        const current = agent.model.current();
        if (provider !== current?.provider || model !== current.model) {
          return json({ error: "Model changed" }, 409);
        }
        if (mode === "standard") {
          await speed.delete(key);
        } else {
          if (!bridges.has(ctx.llm.adapters.get(provider)?.adapter)) {
            return json({ error: "DSH pi-ai request adapter unavailable" }, 409);
          }
          await speed.put(key, mode);
        }
        return json({ mode });
      } catch (error) {
        return json({ error: error?.message ?? String(error) }, 500);
      }
    },
  };
}

export async function apply(ctx) {
  const domain = await ctx.storageDomain.open(speedDomain);
  ctx.effect(() => () => domain.close());
  const speed = domain.table("speed");
  const getMode = speedLookup(ctx, speed);
  const bridges = new Map();

  // A single PiAiAdapter can serve several providers. Follow DSH's registry
  // changes without pinning an obsolete route or modifying provider profiles.
  function syncAdapters() {
    const live = new Set();
    for (const { adapter } of ctx.llm.adapters.values()) {
      if (typeof adapter.streamWithSnapshot !== "function" || typeof adapter.current !== "function") continue;
      live.add(adapter);
      if (!bridges.has(adapter)) {
        bridges.set(adapter, installBridge(adapter, getMode));
      }
    }
    for (const [adapter, restore] of bridges) {
      if (live.has(adapter)) continue;
      restore();
      bridges.delete(adapter);
    }
  }

  ctx.effect(() => () => {
    for (const restore of bridges.values()) restore();
    bridges.clear();
  });
  ctx.on("llm/adapters-updated", syncAdapters);
  syncAdapters();
  ctx.inject(["connection", "agents", "sessionController"], scope => {
    scope.effect(() => scope.connection.fetch.register(speedRoute(scope, speed, bridges)));
  });
}
