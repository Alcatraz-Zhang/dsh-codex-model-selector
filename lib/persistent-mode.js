import { createHash } from "node:crypto";

export function utcTime(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ") + " UTC";
}

// Codex model metadata can specify a fixed or renewable wall-clock budget.
// Pi models normally lack this metadata. Use the 24 h / 12 h example from
// the Codex unattended-turn tests as the plugin default. No background job.
function turnBudget(config, start) {
  const seconds = n => Number.isInteger(n) && n > 0 && n <= 0xffffffff;
  const configured = seconds(config?.budget_seconds);
  const duration = configured ? config.budget_seconds : 86400;
  const refresh = configured ? config.refresh_interval_seconds : 43200;
  return {
    get start() { return start; },
    get cutoff() { return start + duration * 1000; },
    advance(now) {
      if (seconds(refresh) && now - start >= refresh * 1000) start = now;
    },
  };
}

// Only match the combined signatures of dsh-responses-persistent 0.4.4's
// active local clock pair. A single sleep or clock tool is not a conflict.
export function localClockOverride(get) {
  return get("clock__curr_time")?.description === "Return the current UTC time."
    && get("clock__sleep")?.description === "Wait until the duration elapses or new input arrives. Return elapsed milliseconds and UTC time.";
}

function instructions(tools, bindings) {
  const offers = name => tools.some(tool => tool.type === "function" && tool.name === name);
  const program = offers("run_code");
  const clock = offers("codex_curr_time") ? "codex_curr_time({})"
    : program && bindings?.programClock ? "await tools.codex_curr_time({}) inside run_code" : null;
  const sleep = offers("codex_sleep") ? "codex_sleep({duration_ms})"
    : program && bindings?.programSleep ? "await tools.codex_sleep({duration_ms}) inside run_code" : null;
  return [
    "<persistent_mode>",
    "Persistent mode is active for this turn. Keep the host's role, language, tool restrictions and approval rules. Follow the user's current objective and any shorter time limit.",
    "Answer simple questions directly. For longer work, identify success criteria, carry out useful steps and verify the result. Investigate setbacks and try other authorized approaches before reporting a blocker.",
    "Before finishing, check the result against each success criterion. If useful work is still possible within scope, continue now.",
    "Report meaningful progress. Incorporate new user input promptly. Stay within scope and ask for missing decisions or permissions. Stop on cancellation, completion or a genuine blocker. Report what you verified and what remains unresolved.",
    "Prefer a job or agent's own wait operation. Avoid busy polling. Do not create a goal, schedule follow-up turns or keep finished work alive on your own.",
    clock && "When an exact time is needed, use " + clock + ".",
    sleep && "For a necessary timed pause, state what you will check next and use " + sleep + " once within the remaining time and tool limits. On input or disable, yield to the user.",
    sleep && "When asked to monitor until a condition is met, wait between checks within this turn. Respect the requested interval. Do not send a final answer just because a check is still pending. On normal timer expiry, check again. Finish when the condition or a stopping limit is reached.",
    sleep && !offers("codex_sleep") && offers("wait_for_script") && "If the script is still running, handle new input first. When still needed, use wait_for_script with its toolCallId. Never launch a second copy.",
    "</persistent_mode>",
  ].filter(Boolean).join("\n");
}

function deadline(cutoff, renewal = false) {
  const text = "The task deadline is " + utcTime(cutoff) + ".";
  if (renewal) return "<developer_instructions>" + text + " This replaces the previous task deadline.</developer_instructions>";
  return "<developer_instructions>Waiting counts toward the time budget. Use the latest task deadline and respect any earlier limit set by the user. Reserve time to summarize. If time expires, stop work and report the remaining steps.</developer_instructions>\n\n" + text;
}

function reminder(now) {
  return "<current_time_reminder>It is " + utcTime(now) + ".</current_time_reminder>";
}

function developer(text) {
  return { type: "message", role: "developer", content: [{ type: "input_text", text }] };
}

// DSH reconstructs each stateless step without our developer messages. Replay
// them only at the exact preceding input boundaries, including after steering.
// Keep hashes and our own text for this turn, never a second user transcript.
// A changed prefix (e.g. compaction) gets fresh context at the same deadline.
function replayContext() {
  let header;
  let marks = [];
  let inserted = new Set();
  let lastReminder;
  return (source, policy, cutoff, now) => {
    const input = source.filter(item => !(item?.role === "developer" && item.content?.length === 1
      && item.content[0]?.type === "input_text" && inserted.has(item.content[0].text)));
    // The latest marked prefix includes all earlier ones. Walk it once,
    // even when this turn contains many completed tool calls.
    const hash = createHash("sha256");
    let offset = 0;
    function digest(end) {
      while (offset < end) hash.update(JSON.stringify(input[offset++]) ?? "null").update("\n");
      return hash.copy().digest("hex");
    }
    const last = marks.at(-1);
    const fresh = !last || header.policy !== policy || last.end > input.length || digest(last.end) !== last.hash;
    if (fresh) {
      const task = input.findLastIndex(item => item?.role === "user");
      header = { index: task < 0 ? input.length : task, policy, budget: deadline(cutoff) };
      inserted = new Set([policy, header.budget]);
      marks = [];
    }
    const texts = [];
    if (fresh || (last.end < input.length && now - lastReminder >= 1000)) {
      texts.push(reminder(now));
      lastReminder = now;
    }
    if (!fresh && last.cutoff !== cutoff) texts.push(deadline(cutoff, true));
    if (texts.length) {
      for (const text of texts) inserted.add(text);
      marks.push({ end: input.length, hash: digest(input.length), texts, cutoff });
    }
    const output = [];
    let at = 0;
    for (const mark of marks) {
      while (at < mark.end) output.push(input[at++]);
      for (const text of mark.texts) output.push(developer(text));
    }
    while (at < input.length) output.push(input[at++]);
    // Codex puts policy and budget before the task and time after the input.
    output.splice(header.index, 0, developer(header.policy), developer(header.budget));
    return output;
  };
}

// Chat providers may accept only a single leading system message. Keep the
// prefix stable within a budget window, even when tool results are appended.
// Remember only our suffix, never the original prompt or tool transcript.
function chatContext() {
  let previous;
  return (messages, policy, budget) => {
    const first = messages[0];
    const header = first?.role === "system" || first?.role === "developer";
    const text = [policy, deadline(budget.cutoff), "Budget window started at " + utcTime(budget.start) + "."].join("\n\n");
    let content = header ? first.content : "";
    if (Array.isArray(content)) {
      const last = content.at(-1);
      if (previous && last?.type === "text" && last.text === previous) content = content.slice(0, -1);
      content = [...content, { type: "text", text }];
    } else {
      content ??= "";
      if (previous && content === previous) content = "";
      else if (previous && content.endsWith("\n\n" + previous)) content = content.slice(0, -previous.length - 2);
      content = content ? content + "\n\n" + text : text;
    }
    previous = text;
    return header ? [{ ...first, content }, ...messages.slice(1)] : [{ role: "system", content }, ...messages];
  };
}

export function persistentTurn(route, model, now = Date.now) {
  const budget = turnBudget(model?.model_messages?.persistent_turn_budget, now());
  const replay = replayContext();
  const chat = chatContext();
  let suffix;
  return {
    route, budget,
    lite: model?.use_responses_lite === true || model?.useResponsesLite === true,
    apply(body, bindings) {
      // Responses exposes flat function declarations, Chat nests them.
      const tools = (body.tools ?? []).map(tool => tool?.type === "function" && tool.function
        ? { ...tool.function, type: "function" } : tool);
      if (bindings?.clockOverride || localClockOverride(name => tools.find(tool => tool.name === name))) {
        throw new Error("Persistent 冲突：检测到 dsh-responses-persistent 的本地时钟。请关闭其中一个插件的持续模式。");
      }
      const time = now();
      budget.advance(time);
      const policy = instructions(tools, bindings);
      if (Array.isArray(body.messages)) {
        body.messages = chat(body.messages, policy, budget);
      } else if (body.store === false && !body.previous_response_id && !body.conversation && Array.isArray(body.input)) {
        body.input = replay(body.input, policy, budget.cutoff, time);
      } else if (body.input !== undefined || body.previous_response_id || body.conversation) {
        // Per-request instructions keep a stored response or conversation
        // from inheriting Persistent policy after the selector is turned off.
        let original = body.instructions ?? "";
        if (suffix && original.endsWith(suffix)) original = original.slice(0, -suffix.length);
        suffix = (original ? "\n\n" : "") + [policy, deadline(budget.cutoff), reminder(time)].join("\n\n");
        body.instructions = original + suffix;
      }
    },
  };
}
