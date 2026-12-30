// The hosted Responses clock reads the time. This DSH tool pauses a live
// tool call, like Codex's clock.sleep, without scheduling another turn.
const MAX_MS = 12 * 60 * 60 * 1000;

function valid(args) {
  return Number.isSafeInteger(args?.duration_ms) && args.duration_ms >= 1
    && args.duration_ms <= MAX_MS && Object.keys(args).length === 1;
}

export function createSleepTool(keyFor) {
  const waiting = new Map();

  function wake(key) {
    for (const wait of waiting.values()) {
      if (wait.key === key) wait.finish("disabled");
    }
  }

  function register(ctx) {
    let live = true;
    function enabled(agent, model) {
      if (!live || !agent?.id || ctx.agents.get(agent.id) !== agent) return;
      return keyFor(agent, model ?? agent.model.current());
    }

    const tool = {
      name: "codex_sleep",
      host: "independent",
      description: "Pause this Persistent turn between requested checks of an external event. "
        + "Wait once within the remaining deadline and any enclosing program timeout. "
        + "Returns elapsed_ms and a reason. On input or disabled, yield to the user. "
        + "Do not loop or keep finished work alive. Prefer a job or agent's own wait tool when available.",
      parameters: {
        type: "object", additionalProperties: false, required: ["duration_ms"],
        properties: {
          duration_ms: { type: "integer", description: "Milliseconds to wait, from 1 to 43200000 (12 hours)." },
        },
      },
      output: {
        schema: {
          type: "object", additionalProperties: false, required: ["elapsed_ms", "reason"],
          properties: {
            elapsed_ms: { type: "integer" },
            reason: { type: "string", enum: ["elapsed", "input", "disabled"] },
          },
        },
        render: (_args, result) => [{ type: "text", text: JSON.stringify(result) }],
      },
      presentCall(args) {
        if (!valid(args)) return;
        const seconds = args.duration_ms / 1000;
        const duration = seconds % 3600 === 0 ? seconds / 3600 + " h"
          : seconds % 60 === 0 ? seconds / 60 + " min" : seconds + " s";
        return { card: "generic", title: "Resting · " + duration };
      },
      async execute(args, { agent, signal }) {
        if (!valid(args)) throw new TypeError("duration_ms must be an integer from 1 to " + MAX_MS);
        signal.throwIfAborted();
        const key = enabled(agent);
        if (!key) throw new Error("codex_sleep requires a live Persistent session");
        if (waiting.has(agent)) throw new Error("This session is already resting");
        const start = performance.now();
        return new Promise((resolve, reject) => {
          function finish(reason, error) {
            clearTimeout(timer);
            signal.removeEventListener("abort", abort);
            waiting.delete(agent);
            if (error !== undefined) reject(error);
            else resolve({ reason, elapsed_ms: Math.round(performance.now() - start) });
          }
          const abort = () => finish(null, signal.reason);
          const timer = setTimeout(() => finish("elapsed"), args.duration_ms);
          signal.addEventListener("abort", abort, { once: true });
          waiting.set(agent, { key, finish });
          // DSH delivers nextStep itself after tool execution. Never consume it.
          if (agent.inbox.nextStep.length) finish("input");
        });
      },
    };

    ctx.on("agent/inbox/inserted", ({ agent }) => {
      const wait = waiting.get(agent);
      if (wait && agent.inbox.nextStep.length) wait.finish("input");
    });
    ctx.on("agent/disposed", ({ agent }) => {
      waiting.get(agent)?.finish(null, new Error("Session disposed while resting"));
    });
    ctx.effect(() => () => {
      live = false;
      for (const wait of waiting.values()) wait.finish(null, new Error("Persistent plugin unloaded"));
    });

    // Both APIs go through DSH's normal policies, tool registry and dispatch.
    if (typeof ctx.tools.include === "function") {
      ctx.effect(() => ctx.tools.include({
        get: (name, agent) => name === tool.name && enabled(agent) ? tool : undefined,
        getAll: agent => enabled(agent) ? [tool] : [],
      }));
    } else {
      // DSH 0.2 evaluates the condition once at step preparation.
      ctx.effect(() => ctx.tools.register(tool, {
        when: ({ agent, modelSelection }) => !!enabled(agent, modelSelection),
      }));
    }
  }
  return { register, wake };
}
