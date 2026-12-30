const DAY = 24 * 60 * 60 * 1000;

// One budget per DSH turn. A new model step, steering message or local wait
// never moves the cutoff. The provider can supply a more precise UTC instant.
export function turnBudget() {
  const estimate = Date.now() + DAY;
  const ids = new Set();
  let deadline;
  return {
    get cutoff() { return deadline ?? estimate; },
    observe(item) {
      if (item?.type !== "reasoning_deadline") return;
      const value = item.deadline;
      if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return;
      const ms = Date.parse(value);
      if (!Number.isFinite(ms)) return;
      if (item.id) ids.add(item.id);
      deadline = ms;
    },
    owns(item) { return item?.type === "reasoning_deadline" && ids.has(item.id); },
    instruction(hasTiming) {
      return deadline === undefined || hasTiming
        ? "Allow at most 24 hours for this turn. Follow the latest reasoning_deadline from the provider."
        : "This turn's reasoning deadline is " + new Date(deadline).toISOString() + ".";
    },
  };
}

// Only match the combined signatures of dsh-responses-persistent 0.4.4's
// active local clock pair. A single sleep or clock tool is not a conflict.
export function localClockOverride(get) {
  return get("clock__curr_time")?.description === "Return the current UTC time."
    && get("clock__sleep")?.description === "Wait until the duration elapses or new input arrives. Return elapsed milliseconds and UTC time.";
}

function instructions(budgetText, tools, programSleep) {
  const offers = name => tools.some(tool => tool.type === "function" && tool.name === name);
  const direct = offers("codex_sleep");
  const program = !direct && programSleep && offers("run_code");
  const sleep = direct ? "codex_sleep({duration_ms})"
    : program ? "await tools.codex_sleep({duration_ms}) inside run_code" : null;
  return [
    "<persistent_mode>",
    "For this turn, keep the host's role, language, tool restrictions and approval rules. Follow the user's current objective and any shorter time limit.",
    "Answer simple questions directly. For longer work, identify what success requires, carry out the useful steps and verify the result against those criteria. Report meaningful progress and account for new input before continuing.",
    "Stay within the authorized scope. Ask for missing decisions or permissions. Stop on cancellation, completion or a genuine blocker. Report what you verified and what remains unresolved.",
    budgetText + " Time spent waiting counts. Use the hosted clock when time matters. Reserve time to summarize. Do not renew the deadline, create a goal or schedule follow-up turns on your own.",
    "Prefer the relevant job or agent's own wait operation. Avoid busy polling and do not wait after the task is done.",
    sleep && "If an external check needs a timed pause, state what you will check next and use " + sleep + " once within the remaining time and tool limits. On input or disable, yield to the user.",
    program && offers("wait_for_script") && "If a script is still running, handle any new user input first. When still needed, use wait_for_script with its toolCallId. Never launch a second copy.",
    "</persistent_mode>",
  ].filter(Boolean).join("\n");
}

// DSH rebuilds stateless input from its own transcript at every step. Add a
// request-local developer message close to the task, outside the reusable
// history prefix and never between a function call and its output. For stored
// responses use ephemeral instructions so a later off request inherits none.
export function addMode(body, budget, bindings) {
  if (bindings?.clockOverride || localClockOverride(name => body.tools.find(tool => tool.name === name))) {
    throw new Error("Persistent 冲突：检测到 dsh-responses-persistent 的本地时钟。请关闭其中一个插件的持续模式。");
  }
  if (body.store === false && !body.previous_response_id && !body.conversation && Array.isArray(body.input)) {
    const input = body.input;
    // Preserve the original prefix even when steering adds another user
    // message. The replayed item already tells the model the exact cutoff.
    const first = input.findIndex(budget.owns);
    const index = input.findLastIndex((item, i) => item?.role === "user" && (first < 0 || i < first)) + 1;
    const text = instructions(budget.instruction(first >= 0), body.tools, bindings?.programSleep);
    const current = input[index];
    if (current?.role === "developer" && current.content?.[0]?.text === text) return;
    const mode = { type: "message", role: "developer", content: [{ type: "input_text", text }] };
    body.input = input.toSpliced(index, 0, mode);
  } else if (body.input !== undefined || body.previous_response_id || body.conversation) {
    const text = instructions(budget.instruction(false), body.tools, bindings?.programSleep);
    const original = body.instructions ?? "";
    if (!original.endsWith(text)) body.instructions = original ? original + "\n\n" + text : text;
  }
}
