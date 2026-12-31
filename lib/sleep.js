import { utcTime } from "./persistent-mode.js";

// Both clock operations run in DSH. Pausing a live tool call never
// schedules another turn or keeps a finished conversation running.
const MAX_MS = 12 * 60 * 60 * 1000;

function automaticRound(message) {
  return message.source?.kind === "goal" && message.source.round > 0;
}

function hasInput(agent) {
  return agent.inbox.nextStep.some(message => !automaticRound(message));
}

// Only the matching selector receives the time left on a real, local wait.
// No transcript, task details or host clock offset leave the host.
function restStatus() {
  const listeners = new Map();
  const encoder = new TextEncoder();

  function watch(key, remaining, signal) {
    let detach;
    const body = new ReadableStream({
      start(controller) {
        const group = listeners.get(key) ?? new Set();
        listeners.set(key, group);
        const send = ms => controller.enqueue(encoder.encode(JSON.stringify({ waitMs: ms }) + "\n"));
        const close = () => { detach(); controller.close(); };
        detach = () => {
          signal.removeEventListener("abort", close);
          group.delete(send);
          if (!group.size) listeners.delete(key);
        };
        if (signal.aborted) return close();
        signal.addEventListener("abort", close, { once: true });
        send.close = close;
        group.add(send);
        send(remaining);
      },
      cancel() { detach(); },
    });
    return new Response(body, { headers: {
      "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform",
    } });
  }

  return {
    watch,
    update(key, ms) { listeners.get(key)?.forEach(send => send(ms)); },
    close(key) { listeners.get(key)?.forEach(send => send.close()); },
    dispose() { for (const group of listeners.values()) group.forEach(send => send.close()); },
  };
}

function valid(args) {
  return Number.isSafeInteger(args?.duration_ms) && args.duration_ms >= 1
    && args.duration_ms <= MAX_MS && Object.keys(args).length === 1;
}

export function createSleepTool(keyFor) {
  const waiting = new Map();
  const budgets = new WeakMap();
  const status = restStatus();

  function watch(key, signal) {
    let remaining = 0;
    for (const wait of waiting.values()) {
      if (wait.key === key) remaining = Math.max(0, wait.until - Date.now());
    }
    return status.watch(key, remaining, signal);
  }

  function wake(key) {
    for (const wait of waiting.values()) {
      if (wait.key === key) wait.finish("disabled");
    }
    status.close(key);
  }

  function register(ctx) {
    let live = true;
    function enabled(agent, model) {
      if (!live || !agent?.id || ctx.agents.get(agent.id) !== agent) return;
      return keyFor(agent, model ?? agent.model.current());
    }

    const clock = {
      name: "codex_curr_time",
      host: "independent",
      description: "Read the current UTC time from the local host for this Persistent turn.",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      output: {
        schema: {
          type: "object", additionalProperties: false, required: ["current_time"],
          properties: { current_time: { type: "string" } },
        },
        render: (_args, result) => [{ type: "text", text: JSON.stringify(result) }],
      },
      presentCall: () => ({ card: "generic", title: "Current time · UTC" }),
      async execute(args, { agent, signal }) {
        if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).length) {
          throw new TypeError("codex_curr_time takes no arguments");
        }
        signal.throwIfAborted();
        if (!enabled(agent)) throw new Error("codex_curr_time requires a live Persistent session");
        return { current_time: utcTime(Date.now()) };
      },
    };

    const sleep = {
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
      async execute(args, { agent, signal, rootCallId }) {
        if (!valid(args)) throw new TypeError("duration_ms must be an integer from 1 to " + MAX_MS);
        signal.throwIfAborted();
        const key = enabled(agent);
        if (!key) throw new Error("codex_sleep requires a live Persistent session");
        if (waiting.has(agent)) throw new Error("This session is already resting");
        const bound = budgets.get(agent);
        if (bound?.key === key && Date.now() + args.duration_ms >= bound.budget.cutoff) {
          throw new RangeError("codex_sleep must finish before the current reasoning deadline");
        }
        if (hasInput(agent)) return { reason: "input", elapsed_ms: 0 };
        const start = performance.now();
        return new Promise((resolve, reject) => {
          // Only the tool reports its result/error. Lifecycle hooks wait for
          // settlement without swallowing the error or reporting it twice.
          const { promise: done, resolve: release } = Promise.withResolvers();
          function finish(reason, error) {
            if (waiting.get(agent)?.finish !== finish) return;
            clearTimeout(timer);
            signal.removeEventListener("abort", abort);
            waiting.delete(agent);
            release();
            status.update(key, 0);
            if (error !== undefined) reject(error);
            else resolve({ reason, elapsed_ms: Math.round(performance.now() - start) });
          }
          const abort = () => finish(null, signal.reason);
          const timer = setTimeout(() => finish("elapsed"), args.duration_ms);
          signal.addEventListener("abort", abort, { once: true });
          waiting.set(agent, { key, rootCallId, finish, done, until: Date.now() + args.duration_ms });
          status.update(key, args.duration_ms);
        });
      },
    };

    // Direct sleep already blocks tool execution. A Bot script can return
    // control while its nested sleep is still running. Keep this agent busy
    // until that wait settles, so DSH's idle-only Goal driver cannot advance.
    // Never change the Goal's phase, activation or revision.
    async function waitForRest({ agent, signal }) {
      const wait = waiting.get(agent);
      if (!wait) return;
      const abort = () => wait.finish(null, signal.reason);
      if (signal.aborted) return abort();
      signal.addEventListener("abort", abort, { once: true });
      try {
        await wait.done;
      } finally {
        signal.removeEventListener("abort", abort);
      }
    }
    // Hold a detached run_code before the loop claims the next inbox batch.
    // Steering during the wait then reaches the very next model request.
    ctx.on("tools/post-execute", async (exec, result, next) => {
      if (exec.name === "run_code" && !exec.parent && !result.isError && exec.callId
        && waiting.get(exec.agent)?.rootCallId === exec.callId) {
        await waitForRest(exec);
      }
      return next();
    });
    ctx.on("agent/turn-stopping", waitForRest);
    ctx.on("agent/pre-step", async (step, next) => {
      // An empty batch is a tool follow-up. Let real steering through and
      // delegate admission (including stale Goal checks) to the host.
      if (waiting.has(step.agent) && step.messages.every(automaticRound)) {
        await waitForRest(step);
        step.signal.throwIfAborted();
      }
      return next();
    });
    ctx.on("agent/inbox/inserted", ({ agent }) => {
      // DSH delivers nextStep itself after tool execution. Never consume it.
      const wait = waiting.get(agent);
      if (wait && hasInput(agent)) wait.finish("input");
    });
    ctx.on("session/event", (session, event) => {
      if (event.type !== "turn/end") return;
      const agent = ctx.agents.get(session.id);
      if (agent?.session !== session) return;
      budgets.delete(agent);
      waiting.get(agent)?.finish("disabled");
    });
    ctx.on("agent/disposed", ({ agent }) => {
      budgets.delete(agent);
      waiting.get(agent)?.finish(null, new Error("Session disposed while resting"));
    });
    ctx.effect(() => () => {
      live = false;
      for (const wait of waiting.values()) wait.finish(null, new Error("Persistent plugin unloaded"));
      status.dispose();
    });

    // Both APIs go through DSH's normal policies, tool registry and dispatch.
    const tools = [sleep, clock];
    if (typeof ctx.tools.include === "function") {
      ctx.effect(() => ctx.tools.include({
        get(name, agent) {
          const tool = tools.find(t => t.name === name);
          return tool && enabled(agent) ? tool : undefined;
        },
        getAll: agent => enabled(agent) ? [...tools] : [],
      }));
    } else {
      // DSH 0.2 evaluates the condition once at step preparation.
      for (const tool of tools) {
        ctx.effect(() => ctx.tools.register(tool, {
          when: ({ agent, modelSelection }) => !!enabled(agent, modelSelection),
        }));
      }
    }
  }
  return {
    register, wake, watch, dispose: status.dispose,
    bind(agent, key, budget) { budgets.set(agent, { key, budget }); },
  };
}
