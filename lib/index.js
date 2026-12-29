import { installBridge } from "./bridge.js";
import { activeReasoning, reasoningDomain, reasoningOptions } from "./reasoning.js";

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

function keyOf({ sessionId, teamId, memberName, provider, model }) {
  return JSON.stringify(teamId === undefined
    ? [sessionId, provider, model]
    : ["agent-teams", sessionId, teamId, memberName, provider, model]);
}

// Agent Teams assigns a child ID only when dispatching its first task. DSH
// records the continuable child's label before the first turn and on resume.
function memberKey(ctx, { sessionId, provider, model }) {
  try {
    const session = ctx.get("agents")?.get(sessionId)?.session;
    const header = session?.header;
    if (header?.origin !== "subagent" || !header.parentSession || header.delegationDepth > 1) return;
    const identity = ctx.get("sessionProjections")?.snapshot(session, ["subagent"]).values.subagent;
    // A fork can replay its parent's descriptor. Only its own is authoritative.
    if (identity?.mode !== "continuable" || !session.isOwnSeq(identity.seq)) return;
    const match = /^agent-teams:([^:]+):(.+)$/s.exec(identity.label);
    if (match) return keyOf({ sessionId: header.parentSession, teamId: match[1], memberName: match[2], provider, model });
  } catch {
    // A missing or incompatible optional projection must not block a DSH turn.
    return undefined;
  }
}

function effectiveSpeed(ctx, speed, selection) {
  const direct = speed.get(keyOf(selection));
  if (direct || selection.teamId !== undefined) return direct;
  const member = memberKey(ctx, selection);
  return member && speed.get(member);
}

// DS Bot may replace sessionId with a cache key shared by several forks.
// The DSH turn signal survives both its in-place rewrite and llm.stream re-entry.
// Keep the original ID local to the lookup, never in a payload or header.
function sessionLookup(ctx) {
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
    if (source) return { sessionId: source, provider, model };
  };
}

function json(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

// DSH authenticates owner requests and caps buffered JSON before dispatch.
// A read never wakes an agent. All writes check the live model, including
// rapid changes in the DS Bot drawer, before persisting anything.
function preferenceRoute(ctx, kind, fields, valid, handle) {
  return {
    path: "/api/dsh-codex-model-selector/" + kind,
    methods: ["POST"],
    requestBody: "buffered",
    async fetch(request) {
      const data = await request.json().catch(() => null);
      const member = data?.teamId !== undefined || data?.memberName !== undefined;
      const keys = ["sessionId", "provider", "model"];
      if (member && kind === "speed") keys.push("teamId", "memberName");
      if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")
        || !data || typeof data !== "object" || Array.isArray(data)
        || !keys.every(k => typeof data[k] === "string" && data[k].length <= 1024 && data[k].trim())
        || !/gpt/i.test(data.model)
        || Object.keys(data).some(k => !fields.includes(k) && !keys.includes(k))
        || !valid(data)) {
        return json({ error: "Invalid " + kind + " request" }, 400);
      }
      const { sessionId, provider, model } = data;
      try {
        if (fields.every(key => data[key] === undefined)) return await handle(data, false, member);
        let agent = ctx.agents.get(sessionId);
        if (member && !agent) return json({ error: "captain session is not attached" }, 409);
        if (!agent) {
          const resolved = await ctx.sessionController.resolveAgent(sessionId);
          if (resolved.error) return json({ error: resolved.error.message }, 409);
          agent = resolved.agent;
        }
        if (!agent || ctx.agents.get(sessionId) !== agent || request.signal.aborted) {
          return json({ error: "Session unavailable" }, 409);
        }
        // A staged member can use a different provider and model from its captain.
        if (!member) {
          const current = agent.model.current();
          if (provider !== current?.provider || model !== current.model) {
            return json({ error: "Model changed" }, 409);
          }
        }
        return await handle(data, true, member);
      } catch (error) {
        return json({ error: error?.message ?? String(error) }, 500);
      }
    },
  };
}

function speedRoute(ctx, speed, bridges) {
  const valid = ({ mode }) => [undefined, "standard", "fast", "ultrafast"].includes(mode);
  return preferenceRoute(ctx, "speed", ["mode"], valid, async (data, write, member) => {
    if (!write) return json({ mode: effectiveSpeed(ctx, speed, data) ?? "standard" });
    const { provider, mode } = data;
    // Editing a live member through its own DSH menu updates the plan's
    // preference too. Retire any older child override after the new write.
    const direct = keyOf(data);
    const key = member ? direct : memberKey(ctx, data) ?? direct;
    if (mode === "standard") {
      await speed.delete(key);
    } else {
      if (!bridges.has(ctx.llm.adapters.get(provider)?.adapter)) {
        return json({ error: "DSH pi-ai request adapter unavailable" }, 409);
      }
      await speed.put(key, mode);
    }
    if (key !== direct && speed.get(direct)) await speed.delete(direct);
    return json({ mode });
  });
}

function reasoningRoute(ctx, reasoning, bridges) {
  const valid = ({ ultra, persistent }) => (ultra === undefined && persistent === undefined)
    || (typeof ultra === "boolean" && typeof persistent === "boolean");
  return preferenceRoute(ctx, "reasoning", ["ultra", "persistent"], valid, async (data, write) => {
    const key = keyOf(data);
    const adapter = ctx.llm.adapters.get(data.provider)?.adapter;
    const available = bridges.has(adapter)
      ? reasoningOptions(adapter, adapter.current(), data)
      : { ultraEffort: null, canPersist: false };
    const choice = write ? data : reasoning.get(key);
    const { ultra, persistent } = activeReasoning(choice, available);
    if (write) {
      if (ultra !== choice.ultra || persistent !== choice.persistent) {
        return json({ error: "Reasoning mode unavailable for this route" }, 409);
      }
      if (ultra || persistent) await reasoning.put(key, { ultra, persistent });
      else await reasoning.delete(key);
    }
    return json({ ultra, persistent, ...available });
  });
}

export async function apply(ctx) {
  const domain = await ctx.storageDomain.open(speedDomain);
  ctx.effect(() => () => domain.close());
  const speed = domain.table("speed");
  const modes = await ctx.storageDomain.open(reasoningDomain);
  ctx.effect(() => () => modes.close());
  const reasoning = modes.table("reasoning");
  const sourceOf = sessionLookup(ctx);
  const getMode = options => {
    const selection = sourceOf(options);
    if (selection) return effectiveSpeed(ctx, speed, selection);
  };
  const getReasoning = options => {
    const selection = sourceOf(options);
    if (selection) return reasoning.get(keyOf(selection));
  };
  const bridges = new Map();

  // A single PiAiAdapter can serve several providers. Follow DSH's registry
  // changes without pinning an obsolete route or modifying provider profiles.
  function syncAdapters() {
    const live = new Set();
    for (const { adapter } of ctx.llm.adapters.values()) {
      if (typeof adapter.streamWithSnapshot !== "function" || typeof adapter.current !== "function") continue;
      live.add(adapter);
      if (!bridges.has(adapter)) {
        bridges.set(adapter, installBridge(adapter, getMode, getReasoning));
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
    scope.effect(() => scope.connection.fetch.register(reasoningRoute(scope, reasoning, bridges)));
  });
}
