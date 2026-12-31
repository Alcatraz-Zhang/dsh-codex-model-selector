/**
 * dsh-codex-model-selector
 * DSH supplies the session, model directory and speed button slot. The slider
 * uses a portal because the host effort row has no nested extension point.
 */
window.__ModuleLoader__.load({
  id: "dsh-codex-model-selector",
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;

    var React = require("react");
    var ReactDOM = require("react-dom");

    var PACKAGE_ID = "dsh-codex-model-selector";
    /** 仍然注册一个（不可见的）插槽条目：它是**每会话**拿到 sessionId 与 ctx 的立足点。 */
    var SLOT_NAME = "conversation.input.right";
    var ENTRY_ID = "codex-model-selector";
    var ENTRY_ORDER = 40;
    /** 「加高那一栏的上下距离」。 */
    var ROW_PADDING_BLOCK = "10px";
    /** 官方那一行的中文/英文文案（形状锚点之一；认不出就按官方固定顺序取第 2 个 menuitem）。 */
    /** 官方及 Codex 订阅菜单的推理等级文案；无法识别时保持宿主原样 (#26)。 */
    var EFFORT_ROW_LABELS = ["推理等级", "Effort", "強度", "推論の強さ", "Esfuerzo", "Effort de raisonnement", "Aufwand", "Рассуждения", "Усилие", "Интенсивность рассуждений", "Esforço"];
    /** 合并连续滚轮输入的等待时间（毫秒）。键盘和拖动松手时立即提交。 */
    var COMMIT_THROTTLE_MS = 120;
    /** 提交后等宿主真实回报的上限；超时回滚并提示，不继续假装已生效。 */
    var COMMIT_DEADLINE_MS = 10000;
    /** 目录解析失败时的退避重试序列（毫秒，累计约 9 秒）。 */
    var RETRY_DELAYS = [60, 240, 540, 960, 1500, 3000, 3000];
    var STYLE_MARKER = PACKAGE_ID;
    var PLUGIN_VERSION = "1.5.3";

    /* ── 尺寸与速率常量：**必须声明在 CSS 数组之前**，因为样式表要插值它们 ──
       （踩过一次：CSS 数组先于常量求值，样式里写进去的是 `height:undefinedpx`，
       真机上轨道会塌成 0 高。测试里对轨道高/旋钮直径的断言就是为这个加的。） */
    /** 轨道高度（px）。旋钮直径与它相同 —— 一个"管子里的球"，圆永远是完整的圆。 */
    var TRACK_HEIGHT = 28;
    var KNOB_SIZE = TRACK_HEIGHT;
    // Distance from the final manual thumb centre to ∞, including the visual gap.
    var INFINITY_STEP = KNOB_SIZE + 8;
    /** 旋钮半径。圆心在两端各留出这个半径，圆圈才不会顶出轨道被菜单裁掉。 */
    var KNOB_RADIUS = KNOB_SIZE / 2;
    /** 全局速率倍数（用户要求：所有速度 ×4）。粒子时长 = 基准时长 ÷ (本值 × speedFor)。 */
    var BASE_SPEEDUP = 4;
    /**
     * 星空的**基准横穿时长**（秒，越大越慢）与各星时长浮动（± 这个比例）。
     * 基准对应"位置速率最快的那一档"（speedFor 的上限 `MAX_SPEED_FACTOR = 2`）：MAX 档 1.5s，
     * high 档（1×）3s，左端（0.35×）约 8.6s —— 速度随位置变化这条一直保留。
     * 浮动压到 ±8%（速度差 1.16×）：原来用 0.95~2.05s（速度差 2.16×）时快星会追上慢星成团。
     */
    var STARFIELD_DURATION_MEAN = 1.5;
    var STARFIELD_DURATION_SPREAD = 0.08;
    /** MAX 档星空的亮度/大小下限（1 = 现在的大小与亮度，即上限）。 */
    var STARFIELD_MIN = 0.5;
    /** 黄金比：把 22 颗星的高度与相位按低差异序列铺开（见 buildParticles / starDelayFor）。 */
    var GOLDEN_RATIO = 0.6180339887498949;
    /** 位置速率的上限（= speedFor 的封顶值），用来把"最快那一档"和基准时长对齐。 */
    var MAX_SPEED_FACTOR = 2;
    var PARTICLE_UPDATE_MS = 1000 / 30;
    /** 相位相邻的两颗星，高度至少差这么多"槽"（1 槽 = 4% 轨道高）——防止并成一坨。 */
    var MIN_HEIGHT_SLOTS = 3;
    /** 能量段起点：第二档的刻度位置（4 档模型 → 1/3）。这一段以前是纯蓝，之后才渐入紫色。 */
    var ENERGY_START = 1 / 3;
    /** 颜色锚点：紫出现在这里（4 档模型 → high 档）。 */
    var ENERGY_END = 2 / 3;

    /** 蓝 → 紫 → 深紫（"第一档到第二档为蓝色，再往右逐渐变紫变深"）。 */
    var COLOR_BLUE = [77, 147, 248];
    var COLOR_VIOLET = [147, 51, 234];
    var COLOR_DEEP = [76, 29, 149];
    /**
     * 数值文字（"Max"）用的亮紫终点。
     * 文字不能像填充那样收到深紫（`COLOR_DEEP` 在深色底上几乎看不见），所以另给一个亮端；
     * 但也不能太亮 —— 实测 `#c084fc` 在**浅色主题**下对比度只有 2.6:1（发虚），
     * 所以取中档紫罗兰 `#8b5cf6`：对白底 ≈4.2:1、对深色底（#1b1c20）≈4.0:1，两种主题都读得清。
     */
    var COLOR_TEXT_VIOLET = [139, 92, 246];

    /* ════════════════════════════ 样式 ════════════════════════════ */

    /*
     * 颜色一律走 DSH 自己的设计令牌（`--dsw-*`），浅色/深色自动跟随。
     * 蓝色强调色用 `--dsw-alias-state-business-primary`（深色下 = deepseek-400 #7aaaff），
     * 回退到 blue-450 #4d93f8 —— 也就是参考图里那条轨道的蓝。
     */
    var FILL_RADIUS = "border-radius:" + KNOB_RADIUS + "px 0 0 " + KNOB_RADIUS + "px";
    var CSS = [
      ".ces-p-track{height:29.333px;width:100%;margin-top:2px;position:relative;touch-action:none;user-select:none;isolation:isolate;cursor:grab}",
      ".ces-p-lane{position:absolute;inset:.666px 36px .666px 0;border-radius:10px;background:var(--dsw-alias-border-l1,#8883);box-shadow:0 0 9px color-mix(in srgb,var(--ces-tone) 26%,transparent)}",
      ".ces-p-track canvas{display:block;pointer-events:none;position:absolute;max-width:none}",
      ".ces-p-stars{inset:0;width:100%;height:100%}",
      ".ces-p-glass{top:-8px;left:-8px;width:calc(100% + 16px);height:calc(100% + 16px)}",
      ".ces-p-track input.ces-p-range{position:absolute;inset:0 auto 0 0;margin:0;padding:0;opacity:0;width:calc(100% - 30px);height:100%;touch-action:none;cursor:inherit}",
      ".ces-p-track:has(input:focus-visible) .ces-p-lane{outline:2px solid var(--ces-tone);outline-offset:2px}",
      ".ces-p-button{position:absolute;display:grid;place-items:center;inset:0 0 0 auto;border:none;padding:0;margin:0;width:30px;height:100%;background:transparent;color:#777783;cursor:pointer;touch-action:none}",
      ".ces-p-button svg{width:18px;height:18px;pointer-events:none;transition:transform .14s}",
      ".ces-p-button:hover svg{transform:scale(1.08)}",
      ".ces-p-track[data-grab],.ces-p-track[data-grab] .ces-p-button{cursor:grabbing}",
      ".ces-set .ces-set__group--particleStyle{grid-template-columns:1fr 1fr;gap:6px}",
      ".ces-set .ces-set__range{display:grid;grid-template-columns:90px minmax(0,1fr) 52px;gap:5px;align-items:center;font-size:12px;font-variant-numeric:tabular-nums}",
      ".ces-set__range input{min-width:0;width:100%}.ces-set__range span{text-align:right}",
      ".ces-set [hidden]{display:none!important}",
      ".ces-set .ces-presets{display:flex;gap:6px;margin-top:3px}.ces-presets button{flex:1;font-size:12px;padding:3px}",
      ".ces-set .ces-hex{width:74px;box-sizing:border-box;font-size:12px}",
      ".ces-set__group--color{min-width:0}",
      ".ces-set .ces-set__group--color label{flex-wrap:wrap}",
      ".ces-set__group--color input.ces-hex{margin:3px 0 0;width:100%;padding:2px 1px;text-align:center;font:11px/1.6 monospace}",
      ".ces-set__appearance:has([data-ces-key=persistentColor]:not(:disabled)){grid-template-columns:repeat(4,minmax(0,1fr))}",
      ".ces-set__appearance:has([data-ces-key=persistentColor]:not(:disabled)) .ces-set__group--color label{display:grid;gap:2px;justify-content:stretch;text-align:center;font-size:12px}",
      ".ces-set__appearance:has([data-ces-key=persistentColor]:not(:disabled)) input[type=color]{width:100%}",
      ".ces-set__advanced{grid-column:1/-1}.ces-set__advanced .ces-set__group{margin-top:8px}",
      // Reserve a separate hit area beside DSH's first 34px row, even when the model name is long.
      '[role="menu"]:has(.cms-speed) > button[role="menuitem"]:first-of-type{margin-left:32px;min-width:0;width:calc(100% - 32px)}',
      ".cms-speed{position:absolute;top:5px;left:4px;display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:var(--dsw-radius-md,10px);background:transparent;color:var(--cms-effort-color,var(--dsw-alias-state-business-primary,#4d93f8));cursor:pointer;touch-action:manipulation}",
      '.cms-speed[data-speed="standard"]{color:var(--dsw-alias-label-tertiary,#888)}',
      ".cms-speed:hover:not(:disabled),.cms-speed:focus-visible{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}",
      ".cms-speed:focus,.cms-speed:focus-visible{outline:none;box-shadow:none}",
      ".cms-speed:active:not(:disabled) svg{transform:scale(.91)}",
      ".cms-speed:disabled{cursor:default;opacity:.55}",
      // Keep the drag coordinates fixed. Only the painted fill and the thumb
      // cross the gap to the final ∞ detent, never the manual tick positions.
      ".cms-slider-root[data-persistent]{display:grid;grid-template-columns:minmax(0,1fr) " + KNOB_SIZE + "px;align-items:center;column-gap:8px}",
      ".cms-slider-root[data-persistent]>.ces-error{grid-column:1/-1;white-space:pre-wrap;overflow-wrap:anywhere}",
      ".cms-persistent{grid-area:1/2;z-index:1;display:grid;place-items:center;height:" + KNOB_SIZE + "px;width:" + KNOB_SIZE + "px;padding:0;margin:2px 0 0;border-radius:50%;background:transparent;color:var(--bt-ink-2,var(--dsw-alias-label-secondary,#64676c));cursor:grab;position:relative;touch-action:none;user-select:none}",
      ".cms-persistent::before{content:'';position:absolute;inset:0 0 0 -8px}",
      ".cms-slider-root[data-ces-end=on] .cms-persistent{color:var(--cms-infinity-ink,#5524a6)}",
      ".cms-persistent:focus-visible{outline:2px solid var(--cms-effort-color,#7a7afe);outline-offset:1px}",
      ".cms-persistent[aria-disabled=true],.ces-track[aria-disabled=true]{cursor:default}",
      ".cms-persistent[aria-disabled=true]{opacity:.55}",
      ".cms-slider-root[data-ces-end=on] [data-ces-part=tick]{visibility:hidden}",
      "button[role=menuitem]:has(.cms-slider-root[data-persistent=on]){cursor:default}",
      "button[role=menuitem]:has(.cms-slider-root[data-persistent=on])>svg{visibility:hidden}",
      "[data-ces-preview]:not([data-ces-seat-levels])::before{content:attr(data-ces-preview);display:block;height:0;visibility:hidden;pointer-events:none}",
      // Keep the inline model menu, model search, native default tag and reset.
      // The old track is hidden only while its replacement is actually present.
      ".bt-drawer-model:has(>.bt-model-inline>.cms-bot-slot)>.bt-section-title{display:none}",
      ".bt-model-inline:has(>.cms-bot-slot){position:relative;padding:4px;gap:2px;border-radius:16px;background:var(--bt-card);box-shadow:inset 0 0 0 1px var(--bt-line);isolation:isolate}",
      ".cms-bot-slot{position:absolute;top:5px;left:4px;z-index:1}.cms-bot-slot:empty{display:none}",
      ".cms-bot-slot .cms-speed{position:static;color:var(--cms-effort-color,var(--bt-accent));background:transparent;border:0;box-shadow:none;width:32px;height:32px;min-height:0;padding:0;margin:0}",
      ".cms-bot-slot .cms-speed[data-speed=standard]{color:var(--bt-ink-2,#888)}",
      ".bt-model-inline>.bt-model-trigger[data-cms-heading]{border:0;background:transparent;box-shadow:none;border-radius:10px;padding:0 8px;gap:8px;min-width:0;min-height:34px;height:34px;justify-content:space-between;font-size:13px}",
      ".bt-model-inline:has(>.cms-bot-slot:not(:empty))>.bt-model-trigger[data-cms-heading]{width:calc(100% - 32px);margin-inline-start:32px}",
      ".bt-model-trigger[data-cms-heading]::before{content:attr(data-cms-heading);flex:none;color:var(--bt-ink);font-size:13px;font-weight:450}",
      ".bt-model-trigger[data-cms-heading] .bt-model-provider{display:none}",
      ".bt-model-trigger[data-cms-heading] .bt-model-copy,.bt-model-trigger[data-cms-heading] .bt-model-label{justify-content:flex-end;text-align:end;min-width:0}",
      ".bt-model-trigger[data-cms-heading] .bt-model-name{display:block;min-width:0;max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--bt-ink-2);font-size:13px}",
      ".bt-model-trigger[data-cms-heading] .bt-model-caret{transform:rotate(-90deg)}",
      ".bt-model-trigger[data-cms-heading][aria-expanded=true] .bt-model-caret{transform:none}",
      ".bt-model-effort:has(.cms-bot-slider:not(:empty)){padding:0}",
      ".bt-model-effort .bt-effort-bar:has(>.cms-bot-slider:not(:empty)){gap:8px;border-radius:10px;padding:10px 8px}",
      ".bt-effort-bar:has(>.cms-bot-slider:not(:empty))>.bt-effort-track{display:none}",
      ".bt-effort-bar:has(>.cms-bot-slider:not(:empty)) .bt-effort-head{height:18px;padding:0}",
      ".bt-effort-bar:has(>.cms-bot-slider:not(:empty)) :is(.bt-effort-label,.bt-effort-val){font-size:13px;line-height:18px;font-weight:450;color:var(--bt-ink)}",
      ".bt-effort-meta:has(.bt-effort-val[data-ces-preview]) .bt-effort-tag{display:none}",
      ".cms-bot-slider{min-width:0}.cms-bot-slider:empty{display:none}.cms-bot-slider [data-ces-part=track]{background:var(--bt-hover)}",
      // Fallback for an older DS Bot that only exposes the speed slot.

      ":is(.bt-effort-label,.bt-section-title):has(>.cms-bot-speed:not(:empty)){display:flex;align-items:center;gap:3px}",
      ".cms-bot-speed{display:flex;align-items:center;order:-1;height:16px}.cms-bot-speed:empty{display:none}",
      ".cms-bot-speed .cms-speed{position:static;width:24px;height:24px;margin-left:-3px;pointer-events:auto;color:var(--bt-accent,var(--dsw-alias-state-business-primary,#4d93f8))}",
      ".cms-bot-speed .cms-speed svg{width:20px;height:20px}",
      ".cms-bot-speed .cms-speed[data-speed=standard]{color:var(--bt-ink-2,var(--dsw-alias-label-secondary,#888))}",
      ".cms-bot-speed .cms-speed[data-speed=standard] svg{stroke-width:1.6}",
      // The staged plan owns the model picker and the native trigger styles.
      "[data-staging-editor] [data-model-directory-status]:has(>.cms-team-speed){container-type:inline-size;grid-template-columns:minmax(0,1fr) auto;column-gap:8px}",
      "[data-staging-editor] [data-model-directory-status]:has(>.cms-team-speed)>:first-child{min-width:0}",
      "[data-staging-editor] [data-model-directory-status]:has(>.cms-team-speed)>small,[data-staging-editor] [data-model-directory-status]:has(>.cms-team-batch,>.cms-team-speed .cms-team-error)>:first-child{grid-column:1/-1}",
      ".cms-team-speed{grid-area:1/2;min-width:0}.cms-team-anchor{display:flex;width:100%}",
      ".cms-team-speed svg{flex:none;color:var(--dsw-alias-label-tertiary,#888)}",
      ".cms-team-batch,.cms-team-speed:has(.cms-team-error){grid-column:1/-1;grid-row:auto}",
      "@container (max-width:320px){.cms-team-speed,[data-staging-editor] [data-model-directory-status]:has(>.cms-team-speed)>:first-child{grid-column:1/-1;grid-row:auto}}",
      ".cms-team-error{display:block;white-space:pre-wrap;overflow-wrap:anywhere;margin-top:5px;color:var(--dsw-alias-state-error-primary,#e5484d);font-size:12px}",
      "[data-staging-editor]:has(.cms-team-speed [aria-busy=true]) [data-plan-approve]{cursor:wait;opacity:.6}",
      /* 注入进官方那一行的容器：折行到第二行并铺满整行 */
      ".cms-slider-root{--ces-accent:var(--dsw-alias-state-business-primary,var(--dsw-static-blue-450,#4d93f8));box-sizing:border-box;flex-basis:100%;width:100%;min-width:0}",
      ".ces-track{position:relative;box-sizing:border-box;height:" + TRACK_HEIGHT + "px;margin-top:2px;border-radius:999px;background:var(--dsw-alias-border-l1,rgba(15,17,21,.08));cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none}",
      // The knob rides a translated layer as wide as the track. Contain its
      // empty tail so the host menu can't scroll sideways at the last stop.
      ".ces-track{overflow:clip;overflow-clip-margin:8px}",
      ".ces-track:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--ces-accent));outline-offset:2px}",
      ".ces-visuals{position:absolute;inset:0;height:100%;clip-path:inset(0 calc(100% - var(--ces-fill-edge)) 0 0);pointer-events:none}",
      ".ces-fill{position:absolute;inset:0;" + FILL_RADIUS + ";background-size:var(--ces-fill-edge) 100%;background-repeat:no-repeat}",
      ".ces-tick{position:absolute;top:50%;width:3px;height:3px;margin:-1.5px 0 0 -1.5px;border-radius:50%;background:rgba(128,128,128,.30);background:color-mix(in srgb,var(--dsw-alias-label-primary,#0f1115) 26%,transparent);pointer-events:none}",
      ".ces-tick[data-on='1']{background:rgba(255,255,255,.5)}",
      /* 旋钮直径 = 轨道高度（"与滑条同宽"）：圆完整地填满管口，不会出现被裁出的平边。 */
      ".ces-knob-motion{position:absolute;height:100%;inset:0 " + KNOB_RADIUS + "px;pointer-events:none}",
      ".ces-knob{position:absolute;top:50%;left:0;width:" + KNOB_SIZE + "px;height:" + KNOB_SIZE + "px;margin:" + (-KNOB_RADIUS) + "px 0 0 " + (-KNOB_RADIUS) + "px;border-radius:50%;background:#fff;box-shadow:0 1px 5px rgba(0,0,0,.34),0 0 0 .5px rgba(0,0,0,.06);pointer-events:none}",
      ".ces-error{margin-top:6px;font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary,#e5484d)}",
      /* ── 最高档能量层（纯视觉：紫色星云 + 星尘粒子 + 扫光）─────────────────
         强度由 `--ces-energy`(0..1) 一个变量驱动：外层只做 opacity/box-shadow，
         所以"渐入"是浏览器合成的颜色插值，不需要 JS 逐帧改样式。
         关掉时把粒子动画 `animation-play-state: paused`，不让 22 个隐形元素白烧 GPU。 */
      ".cms-slider-root[data-energy='1'] .ces-track{box-shadow:0 0 calc(var(--ces-energy,0) * 16px) rgba(var(--ces-glow,168,85,247),.5)}",
      ".cms-slider-root[data-energy='0'] .ces-star,.cms-slider-root[data-energy='0'] .ces-energy__sweep{animation-play-state:paused}",
      /* 能量、填充和星星共用裁切边界。粒子的动画行程保持固定，拖动过程中不重新计算星点位置。 */
      ".ces-energy{position:absolute;inset:0;" + FILL_RADIUS + ";overflow:hidden;opacity:var(--ces-energy,0);transition:opacity .2s ease;background-image:linear-gradient(90deg,#3b1178 0%,#6d28d9 30%,#9333ea 62%,#c084fc 100%);background-size:var(--ces-fill-edge) 100%;background-repeat:no-repeat}",
      ".ces-stars{position:absolute;inset:0;" + FILL_RADIUS + ";overflow:hidden;transition:opacity .2s ease}",
      /* 星空（**所有出现粒子的档位都用这一套**）：外层是**整轨宽度**的轨道
         （它自己在做 -100% 的连续横穿），内层圆点的亮度/大小由 --ces-b 决定（越亮越大）。
         残影只在两端淡出，而那两端在可视区外，所以看起来粒子"从不消失"。

         ⚠️ 时长与相位**直接内联**写在元素上（见组件的 animationDuration / animationDelay），
         不走 CSS 变量：实测把 `animation-delay:var(--ces-delay)` 写在样式表里时，
         真宿主里负相位不生效 —— 结果是"一打开所有星星挤在起点，十几秒后才靠速度差散开"。
         `--ces-b`（亮度/大小）只是不参与动画计时的普通变量，留着没问题。 */
      ".ces-star{position:absolute;left:0;right:0;height:3px;margin-top:-1.5px;pointer-events:none;animation-name:ces-star-sweep;animation-timing-function:linear;animation-iteration-count:infinite}",
      ".ces-star__dot{position:absolute;left:100%;top:0;width:3px;height:3px;margin-left:-1.5px;border-radius:50%;background:#fff;box-shadow:0 0 4px rgba(255,255,255,.85);opacity:var(--ces-b,1);transform:scale(var(--ces-b,1))}",
      ".ces-star__dot{transition:opacity .14s linear}",
      ".ces-effects{position:absolute;inset:0;pointer-events:none}.ces-far-star{position:absolute;left:0;right:0;height:2px;animation:ces-star-sweep linear infinite}.ces-far-star::after{content:'';position:absolute;left:100%;width:2px;height:2px;border-radius:50%;background:#ded9ff;box-shadow:0 0 2px #dad2ff}",
      ".ces-far-field{position:absolute;inset:0;opacity:calc(.12 + .4 * var(--ces-energy,0))}.ces-meteor{position:absolute;left:0;right:0;height:3px;opacity:0}.ces-meteor::after{content:'';position:absolute;left:100%;width:clamp(14px,10%,32px);height:3px;border-radius:100% 55% 55% 100%;background:linear-gradient(90deg,#fff9ec 5%,#f5caffaa 28%,transparent)}",
      ".ces-burst-plane{position:absolute;inset:0;overflow:hidden;border-radius:inherit;pointer-events:none}.ces-burst{position:absolute;left:var(--ces-live-knob);margin-left:-" + KNOB_RADIUS + "px;top:50%}",
      ".ces-burst i{position:absolute;width:6px;height:6px;margin:-3px;background:radial-gradient(circle,#fffef4 20%,#ffdf99 55%,#ffb961 100%);clip-path:polygon(50% 0,61% 37%,100% 50%,61% 61%,50% 100%,39% 61%,0 50%,39% 37%);opacity:0}.ces-burst i:nth-child(3){width:8px;height:8px;margin:-4px}",
      ".ces-meteor::before{content:'';position:absolute;left:100%;width:4px;height:4px;margin:-.5px 0 0 -1px;border-radius:50%;background:#fff8e9;box-shadow:0 0 4px #ffefda}",
      ".cms-slider-root[data-twinkle='1'] .ces-glint>.ces-star__dot{animation:ces-glint var(--ces-glint-period,2.5s) ease-in-out var(--ces-glint-delay,0s) infinite}@keyframes ces-glint{0%,68%,100%{scale:1;filter:brightness(.9)}84%{scale:1.45;filter:brightness(1.35) drop-shadow(0 0 2px #fff)}}",
      ".cms-slider-root[data-energy='0'] .ces-far-star,.cms-slider-root[data-energy='0'] .ces-glint>.ces-star__dot{animation-play-state:paused}.cms-slider-root[data-energy='0'] .ces-effects{visibility:hidden}",
      ".cms-slider-root[data-twinkle='1'] .ces-glint>.ces-star__dot::after{content:'';position:absolute;left:50%;top:50%;width:7px;height:7px;transform:translate(-50%,-50%);background:#fff8ff;clip-path:polygon(50% 0,57% 42%,100% 50%,57% 58%,50% 100%,43% 58%,0 50%,43% 42%);animation:ces-glint-rays var(--ces-glint-period) ease-in-out var(--ces-glint-delay) infinite}@keyframes ces-glint-rays{0%,68%,100%{opacity:0}84%{opacity:.7}}.cms-slider-root[data-energy='0'] .ces-glint>.ces-star__dot::after{animation-play-state:paused}",
      "@keyframes ces-star-sweep{0%{transform:translate3d(0,0,0);opacity:0}6%{opacity:1}94%{opacity:1}100%{transform:translate3d(-100%,0,0);opacity:0}}",
      ".ces-energy__sweep{position:absolute;inset:0;background:linear-gradient(100deg,transparent 18%,rgba(255,255,255,.30) 50%,transparent 82%);transform:translateX(100%);animation:ces-sweep 2.4s linear infinite}",
      // 模型按钮原生 overflow:hidden。用零高度的多行占位按字体取最宽档，不读布局、不写文字节点。
      "button > [data-ces-seat-levels]{flex-shrink:0;max-width:10em;text-align:right}",
      "[data-ces-seat-levels]::before{content:attr(data-ces-seat-levels);content:attr(data-ces-seat-levels) / '';display:block;height:0;overflow:hidden;white-space:pre;visibility:hidden;pointer-events:none}",
      "[data-ces-preview]{position:relative;-webkit-text-fill-color:transparent}",
      "[data-ces-preview]::after{content:attr(data-ces-preview);content:attr(data-ces-preview) / '';position:absolute;inset-block-start:0;inset-inline-end:0;white-space:nowrap;pointer-events:none;-webkit-text-fill-color:currentColor}",
      "@keyframes ces-sweep{0%{transform:translateX(100%)}100%{transform:translateX(-100%)}}",
      "body[data-ds-dark-theme] .ces-star__dot{background:#f5f3ff;box-shadow:0 0 5px rgba(216,180,254,.95)}",
      ".cms-slider-root[data-shape='diamond'] .ces-star__dot{border-radius:0;transform:scale(var(--ces-b,1)) rotate(45deg)}",
      ".cms-slider-root[data-shape='spark'] .ces-star__dot{width:6px;height:6px;margin:-1.5px 0 0 -3px;border-radius:0;clip-path:polygon(50% 0,62% 38%,100% 50%,62% 62%,50% 100%,38% 62%,0 50%,38% 38%)}",
      ".cms-slider-root[data-shape='glyph'] .ces-star__dot{width:auto;height:auto;margin:0;top:50%;background:none;box-shadow:none;color:white;font:8px/1 system-ui;white-space:pre;transform:translate(-50%,-50%) scale(var(--ces-b,1))}",
      ".cms-slider-root[data-shape='glyph'] .ces-star__dot::before{content:attr(data-symbol)}",
      /* 系统要求「减少动态效果」时**放缓**而不是冻住：收起扫光。
         注意：星星的时长**不再**按这个放缓 ✗ —— 1.1.6 起时长固定 2s、速度由 `playbackRate` 缩放，
         所以「简洁动画」只改变回弹手感，**不改变粒子速度** ✓。 */
      "@media (prefers-reduced-motion: reduce){.ces-energy{transition:none}.ces-energy__sweep{display:none}}",
      /* 模型按钮「渐变环」：和滑条填充同一套色 ✓（蓝→紫→深紫），mask 挖空中间只留一圈 ✓
         2026-11-17 用户要求：跟滑条周围一模一样、拖动时渐变 ✓ */
      /* 设置面板（挂在 body 上，样式必须是全局的） */
      ".ces-set{--ces-line:rgba(128,128,138,.32);position:fixed;z-index:2147483000;width:min(356px,calc(100vw - 16px));max-height:calc(100vh - 16px);flex-direction:column;padding:12px 0;border-radius:12px;box-sizing:border-box;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-pri,#1b1c20);border:1px solid var(--ces-line);box-shadow:0 12px 32px rgba(0,0,0,.24);font:13px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif;accent-color:#7aaaff}",
      ".ces-set__title{font-size:15px;font-weight:600;margin:0 16px 10px}",
      ".ces-set__tabs{margin:0 14px 10px;display:flex;background:rgba(130,135,150,.12);padding:3px;border-radius:9px;gap:3px}",
      ".ces-set .ces-set__tabs button{flex:1;border:0;padding:5px;line-height:18px}",
      ".ces-set .ces-set__tabs [aria-selected=true]{color:#10294c;background:#7aaaff;font-weight:600}",
      ".ces-set__body{min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 15px 2px;scrollbar-width:thin}",
      ".ces-set__section{min-width:0;margin:0;padding:0;border:0}",
      ".ces-set__section+.ces-set__section{margin-top:12px}",
      ".ces-set__section>legend{display:flex;align-items:center;gap:10px;width:100%;padding:0;margin:0 0 6px;font-size:12px;font-weight:600;opacity:.8}",
      ".ces-set__section>legend:after{content:'';flex:1;height:1px;background:var(--ces-line)}",
      ".ces-set__group{display:grid;gap:4px}.ces-set__group label{display:flex;gap:6px;align-items:center;cursor:pointer;min-height:22px}",
      ".ces-set input{margin:0;flex:none}",
      ".ces-set__group label:has(input[type=checkbox]){justify-content:space-between;flex-direction:row-reverse}",
      ".ces-set input[type=checkbox]{appearance:none;cursor:pointer;box-sizing:border-box;width:30px;height:17px;background:rgba(130,135,150,.45);padding:2px;border:0;border-radius:10px}",
      ".ces-set input[type=checkbox]:before{display:block;content:'';width:13px;height:13px;border-radius:50%;background:white;box-shadow:0 1px 2px #0003}",
      ".ces-set input[type=checkbox]:checked{background:#7aaaff}.ces-set input[type=checkbox]:checked:before{transform:translateX(13px)}",
      ".ces-set [role=radiogroup] label{position:relative;justify-content:center;border-radius:6px;font-size:12px;min-height:27px;background:rgba(130,135,150,.1)}",
      ".ces-set [role=radiogroup] input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}",
      ".ces-set [role=radiogroup] label:hover{background:rgba(122,170,255,.12)}",
      ".ces-set [role=radiogroup] label:has(:checked){background:rgba(122,170,255,.23);box-shadow:inset 0 0 0 1px #7aaaff;font-weight:600}",
      ".ces-set [role=radiogroup] label:has(:focus-visible){outline:2px solid #7aaaff;outline-offset:1px}",
      ".ces-set__group--motion{grid-template-columns:17% 1fr 1fr;align-items:center}.ces-set__category,.ces-set__row{font-size:12px;opacity:.8}",
      ".ces-set__features .ces-set__group+.ces-set__group{margin-top:7px}.ces-set__hint{display:block;font-size:12px;line-height:1.5;opacity:.68}",
      ".ces-set__more{margin-top:7px;font-size:13px}.ces-set__more summary{cursor:pointer;opacity:.83;font-size:12px;padding:2px 0}.ces-set__more[open] summary{margin-bottom:6px}.ces-set__more>.ces-set__hint{margin-top:5px}",
      ".ces-set__appearance{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px 6px}",
      ".ces-set__appearance>*:not(.ces-set__group--color),.ces-set__row{grid-column:1/-1}",
      ".ces-set__group--reachedTicks{grid-template-columns:1fr 1.35fr .8fr}",
      ".ces-set__group--particleShape,.ces-set__effects{display:grid;grid-template-columns:1fr 1fr;gap:6px 12px}",
      ".ces-set__group--color label{flex-direction:column;font-size:12px}",
      ".ces-set .ces-set__group--color input[type=color]{width:100%;height:25px}",
      ".ces-set .ces-presets button:before{display:inline-block;content:'';width:9px;height:9px;border-radius:50%;margin-right:5px;background:var(--chip,#a14af2)}",
      ".ces-set [data-ces-theme='1']{--chip:#0b948b}.ces-set [data-ces-theme='2']{--chip:#f87642}.ces-set [data-ces-theme='3']{--chip:#db389a}",
      ".ces-set .ces-set__actions{margin-top:9px;border-top:1px solid var(--ces-line);padding:10px 14px 0}",
      ".ces-set .ces-set__actions button{font-size:12px;border:none;padding:6px 5px}",
      ".ces-set .ces-set__actions [data-ces-close]{background:rgba(130,135,150,.15)}",
      ".ces-set .ces-set__actions [data-ces-close]:hover{background:rgba(122,170,255,.25)}",
      ".ces-set button[data-ces-appearance-reset]{margin-top:14px}",
      ".ces-set__more .ces-set__group+.ces-set__group{margin-top:8px}",
      ".ces-set input[type=color]{width:25px;height:21px;padding:0;border:0;background:none;cursor:pointer}.ces-set input[type=color]::-webkit-color-swatch-wrapper{padding:0}.ces-set input[type=color]::-webkit-color-swatch{border:1px solid var(--ces-line);border-radius:5px}",
      ".ces-set input[type=text]{min-width:0;flex:1;padding:3px 7px;border:1px solid var(--ces-line);border-radius:5px;color:inherit;background:transparent}.ces-set__group--glyph:has(input:disabled){display:none}",
      ".ces-set__effects{min-width:0}",
      ".ces-set__actions{display:flex;align-items:center;gap:8px;padding:10px 12px 0}.ces-set__actions [data-ces-close]{margin-left:auto;min-width:64px}",
      ".ces-set button{cursor:pointer;font:inherit;color:inherit;padding:5px 10px;border-radius:6px;border:1px solid var(--ces-line);background:transparent}",
      ".ces-set [data-ces-appearance-reset]{justify-self:start;padding:0;border:0;font-size:12px;opacity:.82}.ces-set [data-ces-appearance-reset]:hover{text-decoration:underline}",
      "@media(max-width:340px){.ces-set__group--reachedTicks,.ces-set__appearance{grid-template-columns:1fr 1fr}.ces-set__actions{flex-wrap:wrap}.ces-set__actions button{padding:4px 6px}}",
      ".ces-set button:hover{background:rgba(127,127,127,.14)}",
      "body[data-ds-dark-theme] .ces-set{background:var(--dsw-alias-bg-base,#24262c);color:var(--dsw-alias-label-pri,#e8e9ec)}",
      /* 模型按钮彩环：围住"模型名 + 推理强度"那个入口按钮的一圈渐变描边 ✓
         （2026-11-17 用户更正：不是对话栏底部 ✗，是围着这个按钮 ✓） */
      /* 「已到达档位的刻度点」：dim = 与未到达同色；hidden = 隐藏 */
      ".cms-slider-root[data-reached-ticks='dim'] .ces-tick[data-on='1']{background:rgba(128,128,128,.30);background:color-mix(in srgb,var(--dsw-alias-label-primary,#0f1115) 26%,transparent)}",
      ".cms-slider-root[data-reached-ticks='hidden'] .ces-tick[data-on='1']{display:none}",
      // DSH applies a superellipse to descendants. These caps, thumbs and stars
      // need actual circles. Inset only the paint, preserving the 28px hit box.
      ".cms-slider-root[data-ces-modes] :is(.ces-track,.ces-visuals,.ces-fill,.ces-stars,.ces-energy,.ces-knob,.cms-persistent,.ces-star__dot,.ces-tick){corner-shape:round}",
      ".cms-slider-root[data-ces-modes]>.ces-track{background:transparent;box-shadow:none}",
      ".cms-slider-root[data-persistent]>.ces-track{grid-area:1/1}",
      ".cms-slider-root[data-persistent]>.ces-track{overflow-clip-margin:" + (INFINITY_STEP + 5) + "px}",
      ".cms-slider-root[data-persistent] .ces-knob{translate:var(--cms-extend,0px) 0}",
      ".cms-slider-root[data-ces-end=on]{--cms-extend:" + INFINITY_STEP + "px}",
      ".cms-slider-root[data-ces-modes] .ces-track::before{content:'';position:absolute;inset:2px 0;border-radius:999px;corner-shape:round;background:var(--bt-hover,var(--dsw-alias-border-l1,rgba(128,128,128,.10)));pointer-events:none}",
      ".cms-slider-root[data-ces-modes] .ces-visuals{inset:2px 0;height:auto}",
      ".cms-slider-root[data-ces-modes] :is(.ces-knob,.cms-persistent){box-sizing:border-box;border:1px solid rgb(26 31 41 / 13%);box-shadow:0 1px 2px rgb(0 0 0 / 3%)}",
      "body[data-ds-dark-theme] .cms-slider-root[data-ces-modes] .cms-persistent[aria-pressed=false]{border-color:rgb(255 255 255 / 22%)}",
      ".cms-slider-root[data-ces-modes] .cms-persistent:hover:not([aria-disabled=true]){border-color:color-mix(in srgb,currentColor 55%,transparent)}",
      ".cms-slider-root[data-ces-modes] .ces-energy{background-image:linear-gradient(102deg,#386fff,#918bff 35%,#ad72ff 62%,#682ee0 93%)}",
      ".cms-slider-root[data-ces-end=on] .ces-energy{background-image:linear-gradient(109deg,#61519d,#875aba 33%,#381959 69%,#43227c)}",
      ".cms-slider-root[data-persistent] .ces-visuals{right:calc(-1 * var(--cms-extend,0px))}",
      ".cms-slider-root[data-ces-end=on] .cms-persistent{border-color:transparent;box-shadow:none}",
      ".cms-slider-root[data-ces-end=on]:has(.cms-rest) .ces-visuals{filter:brightness(.68)}",
      ".cms-slider-root[data-ces-end=off] .cms-rest{visibility:hidden}",
      ".cms-rest{grid-area:1/1;position:relative;display:flex;align-items:center;justify-content:center;gap:5px;min-width:0;margin:2px 0 0 8px;color:white;font-size:12px;line-height:1.25;font-weight:500;pointer-events:none;white-space:nowrap;font-variant-numeric:tabular-nums;text-shadow:0 1px 2px #24144399}",
      ".cms-rest>svg{flex-shrink:0}",
      ".cms-slider-root[data-studio]>.ces-p-track{grid-area:1/1/2/-1}",
      ".cms-slider-root[data-studio]:has(.cms-rest) .ces-p-stars{filter:brightness(.68)}",
      ".cms-slider-root[data-studio] .ces-p-button:focus-visible{outline:2px solid var(--ces-tone);outline-offset:1px;border-radius:50%}",
      ".cms-slider-root[data-studio] .ces-p-button[aria-disabled=true]{cursor:default}",
      ".cms-slider-root[data-studio][data-ces-end=on] .ces-p-button{cursor:grab}",
      ".cms-slider-root[data-ces-modes] .ces-energy__sweep{opacity:.28}",
      ".cms-slider-root[data-ces-modes][data-shape=dot] .ces-star__dot{background:currentColor;color:rgb(255 255 255 / 86%);box-shadow:var(--ces-speck) 0 -.5px currentColor;scale:.9}",
      ".cms-slider-root[data-ces-end=on][data-shape=dot] .ces-star__dot{color:rgb(247 240 255 / 54%)}",
      "@media (prefers-reduced-motion:no-preference){.cms-slider-root[data-persistent] .ces-visuals{transition:right .12s ease-out}.cms-slider-root[data-persistent] .ces-knob{transition:translate .12s ease-out}}",
    ].join("\n");

    /** 把样式挂进文档。加载器会把它认领为「本插件产出的 style」（HMR 卸载时一并清理）。 */
    function installStyles() {
      try {
        installSettingsUi();
        if (typeof document === "undefined" || !document.head) return null;
        // 热更新可能留下旧版样式。保留节点与级联顺序，只在内容不符时重写。
        var sheets = document.querySelectorAll('style[data-plugin-css="' + STYLE_MARKER + '"]');
        var style = sheets[0] || document.createElement("style");
        if (!sheets.length) style.setAttribute("data-plugin-css", STYLE_MARKER);
        if (style.textContent !== CSS) style.textContent = CSS;
        if (style.getAttribute("data-ces-version") !== PLUGIN_VERSION) style.setAttribute("data-ces-version", PLUGIN_VERSION);
        if (!sheets.length) document.head.appendChild(style);
        for (var i = 1; i < sheets.length; i++) sheets[i].remove();
        return style;
      } catch (error) {
        /* 样式失败只影响观感，绝不影响功能 */
        return null;
      }
    }

    /* ════════════════ 设置（schema 驱动，加新设置只需加一行）════════════════ *
     *
     * 目标（用户明确要求）：
     *   1. 三种动画：「简洁动画」(quick)、「完整动画」(full)、「快速动画」(fast)
     *   2. **完全不受系统「减少动态效果」影响** —— 三种模式都由插件自己决定
     *   3. 简洁动画 = 我们之前的方案（MOTION_REDUCED 紧参数）
     *   4. 完整动画 = 作者原本的方案（MOTION 松参数）
     *   5. 快速动画 = 复刻 Codex 桌面版（不跟手 + 一档一格 + 约 70~85ms 吸附，见 MOTION_FAST）
     *
     * 设计要点：
     *   · 所有设置都在 SETTINGS_SCHEMA 里声明；面板按 schema 自动渲染/回填/校验
     *   · 加设置 = 加一行表项（若是新控件类型，再加一个 renderKind 分支）
     *
     * ⚠️ 这些函数会被预览生成器**原样抽取**到另一个作用域，所以模块级变量一律
     *    用 `typeof x === "undefined"` 兜底，绝不裸引用。
     */
    /** 诊断用：本模块被加载了几次、每个组件实例的编号（排查"两个实例互相搅乱拖动状态"）。 */
    var __cesInstanceSeq = 0;
    /** 本份模块加载的身份令牌（每次 load 一份新的）。 */
    var __cesOwnerToken = {};
    /** 本份加载是否"已判定过""是否是 owner"——只判定一次，保证实例的 Hook 数量恒定。 */
    var __cesDecided = false;
    var __cesIsOwner = false;

    /**
     * 档位列表的「抗瞬时为空」缓存（键 = 模型身份 `provider\0model`）。
     *
     * 为什么需要：宿主在**模型切换 / 目录刷新 / 模型版本更新**时会瞬时丢掉
     * `model.reasoning.efforts`。实测（2026-10-17，模型更新到 DeepSeek-V4.1-Flash-1017 之后）：
     *   松手那一刻 `levelCount` 变 0 → `release-abort` → 不写回 →
     *   显示交还旧档位 `eff` → 用户看到"点一下顿一下 / 跳一格"。
     * 档位列表是"同一模型的静态配置"，瞬时空一下不该改变用户意图，所以兜一份缓存。
     * 键不匹配（模型真的换了）就不复用缓存，避免拿旧模型的档位去写新模型。
     */
    var __levelsCacheHit = false;
    var SETTINGS_KEY = "dsh-codex-model-selector.settings";
    var SETTINGS_EVENT = "dsh-codex-model-selector:settings";
    var SETTINGS_VERSION = 4;

    var SETTINGS_SCHEMA = [
      {
        key: "motion",
        kind: "radio",
        label: "手感",
        default: "full",
        options: [
          { value: "fast", label: "快速", category: "档位" },
          { value: "smooth", label: "平滑", category: "档位" },
          { value: "quick", label: "简洁", category: "连续" },
          { value: "full", label: "完整", category: "连续" },
        ],
      },
      {
        key: "carryEffort",
        kind: "switch",
        label: "切换模型时沿用档位",
        hint: "经典 Agent 切换到默认档时，按 ID、名称或相对位置匹配。",
        default: false,
      },
      {
        key: "showOff",
        kind: "switch",
        label: "显示 Off 档位",
        hint: "仅部分模型支持。关闭思考可能影响回答质量。",
        default: false,
      },
      { key: "wheelTrack", kind: "switch", more: true, label: "滚轮换档", default: false },
      {
        key: "reachedTicks",
        appearance: true,
        kind: "radio",
        group: "已到达档位的刻度点",
        label: "刻度点",
        default: "hidden",
        options: [
          { value: "highlight", label: "亮白显示" },
          { value: "dim", label: "与未到达同色" },
          { value: "hidden", label: "隐藏" },
        ],
      },
      {
        key: "composerBar",
        appearance: true,
        kind: "switch",
        group: "模型按钮彩环",
        label: "在模型按钮外描一圈彩边",
        default: true,
      },
      { key: "startColor", appearance: true, kind: "color", label: "起始色", default: "#4d93f8" },
      { key: "midColor", appearance: true, kind: "color", label: "中段色", default: "#9333ea" },
      { key: "endColor", appearance: true, kind: "color", label: "最高档颜色", default: "#4c1d95" },
      { key: "particleShape", appearance: true, kind: "radio", label: "粒子形状", group: "粒子形状", default: "dot", options: [
        { value: "dot", label: "圆点" }, { value: "diamond", label: "菱形" },
        { value: "spark", label: "四角星" }, { value: "glyph", label: "自定义符号" }
      ] },
      { key: "particleGlyph", appearance: true, kind: "glyph", label: "粒子符号", default: "✦" },
      { key: "effectMeteor", appearance: true, effect: true, kind: "switch", label: "偶发流星", default: false },
      { key: "effectDepth", appearance: true, effect: true, kind: "switch", label: "远景小星", default: false },
      { key: "effectTwinkle", appearance: true, effect: true, kind: "switch", label: "星光微闪", default: false },
      { key: "effectBurst", appearance: true, effect: true, kind: "switch", label: "最高档星尘", default: false },
      { key: "studio", kind: "switch", label: "增强粒子动效", default: false, hint: "可在「动效」里选择星轨等效果。两种外观都能直接拖入和拖出 ∞。" },
      {"key":"persistentColor","appearance":true,"kind":"color","label":"Persistent","default":"#7c3aed"},
      {"key":"mixStages","appearance":true,"kind":"switch","label":"Persistent 融合前面档位的配色","default":true},
      {"key":"particleStyle","appearance":true,"kind":"radio","group":"粒子运动","label":"粒子运动","default":"native","options":[{"value":"classic","label":"经典星空"},{"value":"native","label":"原生星轨"},{"value":"ring","label":"立体星环"},{"value":"cloud","label":"星云漩涡"}]},
      {"key":"playMotion","appearance":true,"kind":"switch","label":"播放动效","default":true,"advanced":true},
      {"key":"starSize","kind":"range","label":"星点大小","min":60,"max":160,"default":0.8,"scale":100,"step":10,"unit":"%","advanced":true,"appearance":true},
      {"key":"starDensity","kind":"range","label":"星点密度","min":40,"max":130,"default":1,"scale":100,"step":10,"unit":"%","advanced":true,"appearance":true},
      {"key":"orbitSpeed","kind":"range","label":"运动速度","min":50,"max":300,"default":2,"scale":100,"step":10,"unit":"%","advanced":true,"appearance":true},
      {"key":"cloudDensity","kind":"range","label":"云雾浓度","min":30,"max":160,"default":1,"scale":100,"step":10,"unit":"%","advanced":true,"appearance":true},
      {"key":"cloudDrift","kind":"range","label":"云团流速","min":30,"max":200,"default":1,"scale":100,"step":10,"unit":"%","advanced":true,"appearance":true},
      {"key":"hoverScale","kind":"range","label":"悬停放大幅度","min":0,"max":160,"default":0.7,"scale":100,"step":10,"unit":"%","advanced":true,"appearance":true},
    ];

    function schemaDefaults() {
      var schema = (typeof SETTINGS_SCHEMA === "undefined") ? [] : SETTINGS_SCHEMA;
      var out = { customPalette: false };
      for (var i = 0; i < schema.length; i += 1) {
        var item = schema[i];
        if (item.default !== undefined) { out[item.key] = item.default; continue; }
        if (item.kind === "radio") out[item.key] = item.options[0].value;
        else if (item.kind === "switch") out[item.key] = true;
        else if (item.kind === "range") out[item.key] = (item.scale || 1);
        else out[item.key] = null;
      }
      return out;
    }

    /** schema 驱动的校验：非法/缺失值回退默认，永远返回完整设置。 */
    function normalizeSettings(raw) {
      var schema = (typeof SETTINGS_SCHEMA === "undefined") ? [] : SETTINGS_SCHEMA;
      var out = schemaDefaults();
      var source = (raw && typeof raw === "object") ? raw : {};
      out.customPalette = source.customPalette === true;
      for (var i = 0; i < schema.length; i += 1) {
        var item = schema[i];
        var value = source[item.key];
        if (value === undefined) continue;
        if (item.kind === "radio") {
          for (var j = 0; j < item.options.length; j += 1) {
            if (item.options[j].value === value) { out[item.key] = value; break; }
          }
        } else if (item.kind === "switch") {
          if (typeof value === "boolean") out[item.key] = value;
        } else if (item.kind === "color") {
          if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) out[item.key] = value.toLowerCase();
        } else if (item.kind === "glyph") {
          if (typeof value === "string" && value.trim()) {
            var symbol = value.trim().slice(0, 32);
            out[item.key] = typeof Intl.Segmenter === "function"
              ? new Intl.Segmenter().segment(symbol)[Symbol.iterator]().next().value.segment
              : Array.from(symbol)[0];
          }
        } else if (item.kind === "range") {
          var n = typeof value === "number" ? value : parseFloat(value);
          var scale = item.scale || 1;
          if (isFinite(n)) {
            var lo = item.min / scale, hi = item.max / scale;
            out[item.key] = n < lo ? lo : (n > hi ? hi : n);
          }
        }
      }
      return out;
    }

    var settingsCache = null;
    var settingsUiState = {
      installed: false, panel: null, longPressTimer: null, longPressOrigin: null,
      anchorEl: null, cacheListenerInstalled: false,
    };

    function settingsKey() { return (typeof SETTINGS_KEY === "undefined") ? "dsh-codex-model-selector.settings" : SETTINGS_KEY; }
    function settingsEventName() { return (typeof SETTINGS_EVENT === "undefined") ? "dsh-codex-model-selector:settings" : SETTINGS_EVENT; }
    function cacheGet() { return (typeof settingsCache === "undefined") ? null : settingsCache; }
    function cacheSet(value) { if (typeof settingsCache !== "undefined") settingsCache = value; }

    function readSettings() {
      var cached = cacheGet();
      if (cached !== null) return cached;
      var raw = null;
      try {
        if (typeof localStorage !== "undefined" && localStorage) {
          raw = localStorage.getItem(settingsKey());
          if (!raw) {
            var legacy = JSON.parse(localStorage.getItem("dsh-codex-effort-slider.settings"));
            // Import styling and motion once, without opting in to new input
            // gestures or changing how DSH chooses a model's reasoning effort.
            if (legacy) raw = JSON.stringify({ ...legacy, v: 0, studio: false, carryEffort: false, wheelTrack: false, showOff: false });
          }
        }
      } catch (error) { /* 读不到用默认 */ }
      var parsed = null;
      try { parsed = raw ? JSON.parse(raw) : null; } catch (error) { parsed = null; }
      var expected = (typeof SETTINGS_VERSION === "undefined") ? 4 : SETTINGS_VERSION;
      // 版本不符 → **不丢弃值**，只按当前 schema 规范化（保留仍合法的项）并盖上版本号。
      var out = normalizeSettings(parsed);
      out.v = expected;
      if (parsed && typeof parsed === "object" && parsed.v !== expected) {
        try {
          if (typeof localStorage !== "undefined" && localStorage) localStorage.setItem(settingsKey(), JSON.stringify(out));
        } catch (error) { /* 写盘失败也无妨：值已保住 */ }
      }
      cacheSet(out);
      return out;
    }

    function writeSettings(patch) {
      var cur = readSettings();
      var merged = {};
      for (var k in cur) if (Object.prototype.hasOwnProperty.call(cur, k)) merged[k] = cur[k];
      if (patch && typeof patch === "object") {
        for (var k2 in patch) if (Object.prototype.hasOwnProperty.call(patch, k2)) merged[k2] = patch[k2];
        if (patch.customPalette === undefined && (patch.startColor || patch.midColor || patch.endColor)) merged.customPalette = true;
      }
      var next = normalizeSettings(merged);
      next.v = (typeof SETTINGS_VERSION === "undefined") ? 4 : SETTINGS_VERSION;
      cacheSet(next);
      try {
        if (typeof localStorage !== "undefined" && localStorage) localStorage.setItem(settingsKey(), JSON.stringify(next));
      } catch (error) { /* 存不下只影响"下次还记不记得" */ }
      try {
        if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
          window.dispatchEvent(new CustomEvent(settingsEventName(), { detail: next }));
        }
      } catch (error) { /* 广播失败无妨 */ }
      return next;
    }

    /** 当前动画模式：'quick' 简洁 / 'full' 完整 / 'fast' 快速（Codex 手感）。**与系统设置无关**。 */
    function motionMode() {
      var mode = readSettings().motion;
      return mode === "quick" || mode === "fast" || mode === "smooth" ? mode : "full";
    }

    /** 当前模式对应的运动参数组（不读取任何系统偏好）。 */
    function motionParamsForMode() {
      var mode = motionMode();
      if (mode === "quick") return MOTION_REDUCED;
      if (mode === "fast") return MOTION_FAST;
      if (mode === "smooth") return MOTION_SMOOTH;
      return MOTION;
    }

    /** 系统是否要求「减少动态效果」——**仅用于面板提示**，不影响任何行为。 */
    function systemReducedMotion() {
      try {
        return typeof window !== "undefined" && typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
      } catch (error) { return false; }
    }

    /* ───────────── 诊断记录（排查"松手抽搐"这类真机时序问题）───────────── *
     * 推理到极限时的办法：把每一帧的"显示值 / 已生效档位 / 草稿"记下来，
     * 复现后一键复制，就能直接看到**到底是哪一帧、哪个值跳了**。
     */
    var traceBuf = [];
    function tracePush(entry) {
      try {
        traceBuf.push(entry);
        if (traceBuf.length > 400) traceBuf.splice(0, traceBuf.length - 400);
      } catch (error) { /* 诊断失败绝不影响功能 */ }
    }
    function traceClear() {
      try { traceBuf.length = 0; } catch (error) { /* 忽略 */ }
    }
    /** 生成可直接粘贴的诊断文本：突出"单帧跳变"与"松手事件"。 */
    // 仅复制诊断时读取布局，拖动和滚轮路径不测量 DOM。
    function layoutDiagnostics() {
      var lines = ["运行版本 " + PLUGIN_VERSION];
      try {
        var sheet = document.querySelector('style[data-plugin-css="' + STYLE_MARKER + '"]');
        lines.push("CSS " + (sheet && sheet.getAttribute("data-ces-version") || "未知") +
          (sheet && sheet.textContent === CSS ? "（匹配）" : "（内容不匹配）"));
        var anchor = settingsUiState.anchorEl;
        var root = anchor && document.body.contains(anchor) ? anchor : document;
        var track = root.querySelector('[data-ces-part="track"]');
        if (!track) return lines.concat("未找到滑条");
        var origin = track.getBoundingClientRect();
        ["track", "visuals", "fill", "knob-motion", "knob"].forEach(function (name) {
          var el = name === "track" ? track : track.querySelector('[data-ces-part="' + name + '"]');
          if (!el) { lines.push(name + " 缺失"); return; }
          var box = el.getBoundingClientRect();
          var css = window.getComputedStyle ? window.getComputedStyle(el) : null;
          lines.push(name + " " + box.width + "×" + box.height +
            " x=" + (box.left - origin.left) + " y=" + (box.top - origin.top) +
            (css ? " " + css.position + " / " + css.display + " / " + css.transform : ""));
        });
      } catch (error) { lines.push("布局信息不可用"); }
      return lines;
    }

    function dumpTrace() {
      try {
        var buf = traceBuf.slice();
        var samples = buf.filter(function (e) { return e && e.k === "s"; });
        var jumps = [];
        for (var i = 1; i < samples.length; i += 1) {
          var d = Math.abs((samples[i].shown || 0) - (samples[i - 1].shown || 0));
          if (d > 0.02) jumps.push({ at: i, d: Math.round(d * 1000) / 10, from: samples[i - 1], to: samples[i] });
        }
        jumps.sort(function (a, b) { return b.d - a.d; });
        var lines = [];
        lines.push("=== 滑条诊断 " + new Date().toISOString() + " ===");
        lines = lines.concat(layoutDiagnostics());
        lines.push("记录 " + buf.length + " 条（采样 " + samples.length + "）");
        lines.push("动画模式 = " + readSettings().motion + " ; 系统减少动态 = " + systemReducedMotion());
        lines.push("单帧跳变(>2%) 次数: " + jumps.length);
        for (var j = 0; j < Math.min(8, jumps.length); j += 1) {
          var x = jumps[j];
          lines.push("  跳 " + x.d + "%  " + JSON.stringify({ from: x.from, to: x.to }));
        }
        var rel = buf.filter(function (e) { return e && e.k === "release"; });
        lines.push("松手事件 " + rel.length + " 次，最后 3 次:");
        for (var r = Math.max(0, rel.length - 3); r < rel.length; r += 1) lines.push("  " + JSON.stringify(rel[r]));
        // 事件计数：一眼看出 endDrag / settle-clear / release 各发生了几次
        var evCounts = {};
        for (var ci = 0; ci < buf.length; ci += 1) { var kk = buf[ci] && buf[ci].k; if (kk) evCounts[kk] = (evCounts[kk] || 0) + 1; }
        lines.push("事件计数: " + JSON.stringify(evCounts));
        // 每个非采样事件的上下文（前 2 条 + 后 6 条）
        var marks = [];
        for (var mi = 0; mi < buf.length; mi += 1) { if (buf[mi] && buf[mi].k && buf[mi].k !== "s") marks.push(mi); }
        for (var mj = Math.max(0, marks.length - 5); mj < marks.length; mj += 1) {
          var mIdx = marks[mj];
          lines.push("=== 事件 " + JSON.stringify(buf[mIdx]));
          for (var mb = Math.max(0, mIdx - 2); mb < mIdx; mb += 1) lines.push("  前 " + JSON.stringify(buf[mb]));
          for (var ma = mIdx + 1; ma < Math.min(buf.length, mIdx + 7); ma += 1) lines.push("  后 " + JSON.stringify(buf[ma]));
        }
        lines.push("--- 最后 120 条原始记录 ---");
        var tail = buf.slice(-120);
        for (var k = 0; k < tail.length; k += 1) lines.push(JSON.stringify(tail[k]));
        return lines.join("\n");
      } catch (error) {
        return "诊断生成失败: " + String(error && error.message ? error.message : error);
      }
    }

    /* ───────────── 面板：全部由 SETTINGS_SCHEMA 生成 ───────────── */

    function renderKind(item, value, esc) {
      var key = item.key;
      if (item.kind === "color" || item.kind === "glyph") {
        var type = item.kind === "color" ? 'type="color"' : 'type="text" maxlength="32"';
        return '<div class="ces-set__group ces-set__group--' + item.kind + '"><label>' + esc(item.label) + ' <input ' + type +
          ' data-ces-key="' + esc(key) + '" value="' + esc(value) + '"></label>' +
          (item.kind === "color" ? '<input class="ces-hex" type="text" maxlength="7" aria-label="' + esc(item.label) + ' 色值" data-ces-hex="' + esc(key) + '" value="' + esc(value) + '">' : "") + '</div>';
      }
      if (item.kind === "radio") {
        var opts = "";
        for (var i = 0; i < item.options.length; i += 1) {
          var o = item.options[i];
          if (o.category && (i === 0 || item.options[i - 1].category !== o.category)) {
            opts += '<span class="ces-set__category">' + esc(o.category) + '</span>';
          }
          opts += '<label><input type="radio" name="ces-' + esc(key) + '" data-ces-key="' + esc(key) + '" value="' + esc(o.value) + '"' +
            (value === o.value ? " checked" : "") + '> ' + esc(o.label) + '</label>';
        }
        var groupClass = "ces-set__group ces-set__group--" + esc(key);
        return '<div class="' + groupClass + '" role="radiogroup" aria-label="' + esc(item.group || item.label) + '">' +
          (item.group ? '<div class="ces-set__row">' + esc(item.group) + '</div>' : "") + opts + '</div>';
      }
      if (item.kind === "switch") {
        var hintId = "ces-hint-" + esc(key);
        return '<div class="ces-set__group"><label><input type="checkbox" data-ces-key="' + esc(key) + '"' +
          (item.hint ? ' aria-describedby="' + hintId + '"' : "") +
          (value === true ? " checked" : "") + '> ' + esc(item.label) + '</label>' +
          (item.hint ? '<small class="ces-set__hint" id="' + hintId + '">' + esc(item.hint) + '</small>' : "") + '</div>';
      }
      if (item.kind === "range") {
        var shown = Math.round((value || 0) * (item.scale || 1));
        return '<div class="ces-set__group"><label class="ces-set__range">' + esc(item.label) +
          ' <input type="range" data-ces-key="' + esc(key) + '" data-ces-scale="' + esc(item.scale || 1) + '"' +
          ' min="' + esc(item.min) + '" max="' + esc(item.max) + '" step="' + esc(item.step || 1) + '" value="' + esc(shown) + '">' +
          ' <span data-ces-val="' + esc(key) + '"></span></label></div>';
      }
      return "";   // 未知 kind：安静跳过（旧版本遇到新控件不崩）
    }

    function disposeSettingsPanel() {
      try {
        if (typeof document === "undefined") return;
        var stale = document.querySelectorAll(".ces-set");
        for (var i = 0; i < stale.length; i += 1) {
          if (stale[i].parentNode) stale[i].parentNode.removeChild(stale[i]);
        }
      } catch (error) { /* 清理失败不致命 */ }
      settingsUiState.panel = null;
    }

    function buildSettingsPanel() {
      disposeSettingsPanel();   // 插件可能被加载多次：每次清掉旧面板再建，保证唯一且最新
      var esc = function (v) {
        return String(v === undefined || v === null ? "" : v)
          .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      };
      var s = readSettings();
      var schema = (typeof SETTINGS_SCHEMA === "undefined") ? [] : SETTINGS_SCHEMA;
      var controls = {};
      for (var i = 0; i < schema.length; i += 1) {
        var item = schema[i];
        controls[item.key] = renderKind(item, s[item.key], esc);
      }
      function group(keys) {
        return keys.split(" ").map(function (key) { return controls[key] || ""; }).join("");
      }
      function section(title, content, extra) {
        return '<fieldset class="ces-set__section ' + (extra || "") + '"><legend>' + title + '</legend>' + content + '</fieldset>';
      }
      function page(id, content) {
        return '<div role="tabpanel" id="ces-page-' + id + '" aria-labelledby="ces-tab-' + id +
          '" data-ces-page="' + id + '"' + (id ? ' hidden' : '') + '>' + content + '</div>';
      }
      var tabs = ["常用","外观","动效"].map(function (title, id) {
        return '<button type="button" role="tab" id="ces-tab-' + id + '" aria-controls="ces-page-' + id +
          '" data-ces-tab="' + id + '" aria-selected="' + !id + '" tabindex="' + (id ? -1 : 0) + '">' + title + '</button>';
      }).join("");
      var presets = '<div class="ces-presets">' + ["蓝紫","碧海","落日","玫瑰"].map(function (name,id) {
        return '<button type="button" data-ces-theme="' + id + '">' + name + '</button>';
      }).join("") + '</div>';
      var general = section("手感", controls.motion) +
        section("档位", group("carryEffort showOff") +
          '<details class="ces-set__more"><summary>更多档位切换方式</summary>' + controls.wheelTrack +
          '<small class="ces-set__hint">仅在滑条上生效。上滚升档，下滚降档。支持触控板轻扫，Auto 除外。</small></details>', "ces-set__features") +
        section("Persistent", controls.studio, "ces-set__features");
      var appearance = section("档位配色", presets + group("startColor midColor endColor persistentColor mixStages"),"ces-set__appearance") +
        section("滑条与模型按钮", group("reachedTicks composerBar"),"ces-set__features") +
        '<button type="button" data-ces-appearance-reset>恢复默认外观</button>';
      var animation = section("粒子", group("playMotion particleStyle particleShape particleGlyph"),"ces-set__features") +
        section("附加特效", '<div class="ces-set__effects">' + group("effectMeteor effectDepth effectTwinkle effectBurst") + '</div>') +
        '<details class="ces-set__more ces-set__advanced"><summary>动效参数</summary>' +
        group("starSize starDensity orbitSpeed cloudDensity cloudDrift hoverScale") + '</details>';

      var panel = document.createElement("div");
      panel.className = "ces-set";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", "推理等级滑条 · 设置");
      panel.setAttribute("tabindex", "-1");
      panel.style.display = "none";
      panel.innerHTML =
        '<div class="ces-set__title">滑条设置</div>' +
        '<div class="ces-set__tabs" role="tablist" aria-label="滑条设置">' + tabs + '</div>' +
        '<div class="ces-set__body">' + page(0, general) + page(1, appearance) + page(2, animation) + '</div>' +
        '<div class="ces-set__actions">' +
        '<button type="button" data-ces-trace>复制诊断</button>' +
        '<button type="button" data-ces-reset>恢复默认</button>' +
        '<button type="button" data-ces-close>关闭</button>' +
        '</div>';

      function selectPage(id, focus) {
        var buttons = panel.querySelectorAll("[data-ces-tab]");
        var pages = panel.querySelectorAll("[data-ces-page]");
        for (var n = 0; n < buttons.length; n++) {
          buttons[n].setAttribute("aria-selected", String(id === n));
          buttons[n].tabIndex = n === id ? 0 : -1;
          pages[n].hidden = n !== id;
        }
        panel.querySelector(".ces-set__body").scrollTop = 0;
        if (focus) buttons[id].focus();
      }
      panel.addEventListener("keydown", function (event) {
        if (!event.target.hasAttribute("data-ces-tab")) return;
        var id = Number(event.target.getAttribute("data-ces-tab"));
        if (event.key === "ArrowLeft") id = (id + 2) % 3;
        else if (event.key === "ArrowRight") id = (id + 1) % 3;
        else if (event.key === "Home") id = 0;
        else if (event.key === "End") id = 2;
        else return;
        event.preventDefault();
        event.stopPropagation();
        selectPage(id, true);
      });

      // 取色器可在预览时发 input，也可只在确认时发 change。
      var applyFromInput = function (input) {
        var key = input.getAttribute("data-ces-key");
        if (!key) return;
        var schema = (typeof SETTINGS_SCHEMA === "undefined") ? [] : SETTINGS_SCHEMA;
        var item = null;
        for (var i = 0; i < schema.length; i += 1) if (schema[i].key === key) { item = schema[i]; break; }
        if (item === null) return;
        if (item.kind === "color") {
          var current = readSettings();
          if (current.customPalette && current[key] === input.value.toLowerCase()) return;
        }
        var patch = {};
        if (item.kind === "switch") patch[key] = input.checked === true;
        else if (item.kind === "range") patch[key] = parseFloat(input.value) / (item.scale || 1);
        else patch[key] = input.value;
        writeSettings(patch);
        syncSettingsPanel();   // 任何改动都刷新：让依赖联动立刻生效
      };
      panel.addEventListener("input", function (event) {
        var hex = event.target.getAttribute("data-ces-hex");
        if (hex) {
          var value = event.target.value.trim().replace(/^#?/, "#");
          if (/^#[0-9a-f]{6}$/i.test(value)) { writeSettings({[hex]:value}); syncSettingsPanel(); }
        } else if (event.target.type !== "text") applyFromInput(event.target);
      });
      panel.addEventListener("change", function (event) {
        var hex = event.target.getAttribute("data-ces-hex");
        if (hex) event.target.value = readSettings()[hex];
        else if (event.target.type === "text" || event.target.type === "color") applyFromInput(event.target);
      });
      panel.addEventListener("click", function (event) {
        var el = event.target;
        if (!el || typeof el.hasAttribute !== "function") return;
        if (el.hasAttribute("data-ces-tab")) {
          selectPage(Number(el.getAttribute("data-ces-tab")), false);
          return;
        }
        if (el.hasAttribute("data-ces-theme")) {
          var colors = [["#4d93f8","#a14af2","#8459e8","#7c3aed"],["#36bfd6","#0b948b","#1064ac","#00bba2"],
            ["#ffb454","#f87642","#b63850","#ff5734"],["#ec86ba","#db389a","#902560","#fa537c"]][+el.getAttribute("data-ces-theme")];
          writeSettings({startColor:colors[0],midColor:colors[1],endColor:colors[2],persistentColor:colors[3]});
          syncSettingsPanel();
        }
        if (el.hasAttribute("data-ces-trace")) {
          var txt = dumpTrace();
          var btn = el;
          try {
            if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(txt);
              btn.textContent = "已复制 ✓";
            } else {
              btn.textContent = "无法复制";
            }
          } catch (error) { btn.textContent = "无法复制"; }
          setTimeout(function () { btn.textContent = "复制诊断"; }, 1500);
        }
        if (el.hasAttribute("data-ces-appearance-reset")) {
          var patch = { customPalette: false };
          schema.forEach(function (item) { if (item.appearance) patch[item.key] = item.default; });
          writeSettings(patch);
          syncSettingsPanel();
        }
        if (el.hasAttribute("data-ces-reset")) { writeSettings(schemaDefaults()); syncSettingsPanel(); }
        if (el.hasAttribute("data-ces-close")) closeSettingsPanel();
      });
      // The DSH menu treats pointer presses in this portaled dialog as outside clicks.
      panel.addEventListener("pointerdown", function (event) { event.stopPropagation(); });
      panel.addEventListener("mousedown", function (event) { event.stopPropagation(); });

      document.body.appendChild(panel);
      settingsUiState.panel = panel;
      return panel;
    }

    function syncSettingsPanel() {
      var panel = settingsUiState.panel;
      if (!panel) return;
      var s = readSettings();
      var advanced = panel.querySelector(".ces-set__advanced");
      if (advanced) advanced.hidden = !s.studio;
      var schema = (typeof SETTINGS_SCHEMA === "undefined") ? [] : SETTINGS_SCHEMA;
      for (var i = 0; i < schema.length; i += 1) {
        var item = schema[i];
        var input = panel.querySelector('[data-ces-key="' + item.key + '"]');
        if (input && input.closest) {
          var group = input.closest(".ces-set__group");
          var gated = ["persistentColor","mixStages","particleStyle","playMotion"].includes(item.key);
          var cloudOnly = item.key==="cloudDensity" || item.key==="cloudDrift";
          if (group && (gated || cloudOnly)) group.hidden = !s.studio || (cloudOnly && s.particleStyle!=="cloud");
          if (gated) input.disabled = !s.studio;
          if (item.kind === "color") {
            var hex = panel.querySelector('[data-ces-hex="' + item.key + '"]');
            if (hex) { hex.hidden = false; if (hex !== document.activeElement) hex.value=s[item.key]; }
          }
        }
        if (item.kind === "radio") {
          var radios = panel.querySelectorAll('[data-ces-key="' + item.key + '"]');
          for (var r = 0; r < radios.length; r += 1) radios[r].checked = (radios[r].value === s[item.key]);
        } else if ((item.kind === "color" || item.kind === "glyph") && input) {
          if (input.value !== s[item.key]) input.value = s[item.key];
          if (item.kind === "glyph") input.disabled = s.particleShape !== "glyph";
        } else if (item.kind === "switch" && input) {
          input.checked = s[item.key] === true;
        } else if (item.kind === "range" && input) {
          var shown = String(Math.round((s[item.key] || 0) * (item.scale || 1)));
          if (input.value !== shown) input.value = shown;
          input.disabled = item.dependsOn ? (s[item.dependsOn] !== true) : false;
          var label = panel.querySelector('[data-ces-val="' + item.key + '"]');
          if (label) label.textContent = input.disabled ? "已关闭" : (shown + (item.unit || ""));
        }
      }
    }

    function closeSettingsPanel() {
      var panel = settingsUiState.panel;
      if (!panel || panel.style.display === "none") return;
      panel.style.display = "none";
      try {
        var anchor = settingsUiState.anchorEl;
        var root = anchor?.closest?.(".cms-slider-root");
        var target = root?.querySelector(".ces-p-range, [role=slider]") || anchor;
        if (target?.getAttribute("aria-disabled") === "true") target = root?.querySelector("button") || target;
        target?.focus();
      } catch (error) { /* 忽略 */ }
    }

    function openSettingsPanel(rect, anchorEl) {
      try {
        if (typeof document === "undefined" || !document.body) return;
        var panel = buildSettingsPanel();
        syncSettingsPanel();
        panel.style.display = "flex";
        settingsUiState.anchorEl = anchorEl || null;
        var width = panel.offsetWidth || 280;
        var height = panel.offsetHeight || 200;
        var x = rect ? rect.left : 40;
        var y = rect ? rect.bottom + 6 : 80;
        var maxX = (window.innerWidth || 1024) - width - 8;
        var maxY = (window.innerHeight || 768) - height - 8;
        panel.style.left = Math.max(8, Math.min(x, maxX)) + "px";
        var top = Math.max(8, Math.min(y, maxY));
        panel.style.top = top + "px";
        panel.style.maxHeight = "calc(100vh - " + (top + 8) + "px)";
        // ModelSelect closes on blur to anything outside its portaled menu.
        // Keep only this transfer to our settings dialog inside the selector.
        var current = document.activeElement;
        var menu = anchorEl?.closest?.('[role="menu"]');
        var fromMenu = menu && current && (menu.contains(current) ||
          (menu.id && current.getAttribute("aria-controls") === menu.id));
        function enteringSettings(event) {
          if (event.relatedTarget === panel) event.stopPropagation();
        }
        if (fromMenu) current.addEventListener("focusout", enteringSettings);
        try { panel.focus(); } finally {
          if (fromMenu) current.removeEventListener("focusout", enteringSettings);
        }
      } catch (error) { /* 面板失败不影响滑条 */ }
    }

    function isOurSlider(node) {
      return !!(node && typeof node.closest === "function" && node.closest(".cms-slider-root"));
    }

    /** 安装全局交互。分两段：① 每个模块实例都要挂"清缓存"；② 全局交互只装一套。 */
    function installSettingsUi() {
      if (typeof document === "undefined" || !document.addEventListener) return;
      settingsUiState.installed = true;

      if (settingsUiState.cacheListenerInstalled !== true) {
        settingsUiState.cacheListenerInstalled = true;
        try {
          if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
            window.addEventListener(settingsEventName(), function (event) { if (event.detail !== cacheGet()) cacheSet(null); });
          }
        } catch (error) { /* 忽略 */ }
      }
      // 旧版匿名监听器只认 .ces-inline，新根节点使用独立类名，避免两个菜单抢事件。
      var previous = document.__cmsSettingsController;
      if (previous && previous.owner === settingsUiState) return;
      // 同版的重复加载不能把诊断入口指向没有渲染滑条的实例。
      if (previous && previous.version === PLUGIN_VERSION && typeof window !== "undefined" &&
          window.__cesActiveSliderOwner && window.__cesActiveSliderOwner !== __cesOwnerToken) return;
      if (previous && typeof previous.dispose === "function") previous.dispose();
      disposeSettingsPanel();
      var listeners = [];
      function listen(type, fn, target = document) {
        target.addEventListener(type, fn, true);
        listeners.push(function () { target.removeEventListener(type, fn, true); });
      }
      document.__cmsSettingsController = {
        owner: settingsUiState, version: PLUGIN_VERSION,
        dispose: function () {
          listeners.forEach(function (remove) { remove(); });
          cancelLongPress();
          disposeSettingsPanel();
        },
      };

      // 1) 右键
      listen("contextmenu", function (event) {
        if (!isOurSlider(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        var host = event.target.closest(".cms-slider-root");
        openSettingsPanel(host.getBoundingClientRect(), host);
      });

      // 触屏原地长按打开设置。鼠标按住轨道时只控制滑块。
      listen("pointerdown", function (event) {
        if (event.pointerType !== "touch" || !isOurSlider(event.target)) return;
        var host = event.target.closest(".cms-slider-root");
        clearTimeout(settingsUiState.longPressTimer);
        settingsUiState.longPressOrigin = { x: event.clientX, y: event.clientY };
        settingsUiState.longPressTimer = setTimeout(function () {
          settingsUiState.longPressTimer = null;
          openSettingsPanel(host.getBoundingClientRect(), host);
        }, 600);
      });
      var cancelLongPress = function () {
        if (!settingsUiState.longPressTimer) return;
        clearTimeout(settingsUiState.longPressTimer);
        settingsUiState.longPressTimer = null;
      };
      listen("pointermove", function (event) {
        var origin = settingsUiState.longPressOrigin;
        if (!origin) return;
        if (Math.abs((event.clientX || 0) - origin.x) > 6 || Math.abs((event.clientY || 0) - origin.y) > 6) cancelLongPress();
      });
      listen("pointerup", cancelLongPress);
      listen("pointercancel", cancelLongPress);

      // 3) 键盘等效键（右键是键盘用户够不到的）
      listen("keydown", function (event) {
        var isMenuKey = (event.shiftKey && event.key === "F10") || event.key === "ContextMenu";
        if (!isMenuKey) return;
        var active = document.activeElement;
        if (!isOurSlider(active)) return;
        event.preventDefault();
        openSettingsPanel(active.getBoundingClientRect(), active);
      });

      // 4) Esc / 点外部关闭
      listen("keydown", function (event) {
        var panel = settingsUiState.panel;
        if (event.key !== "Escape" || event.isComposing || !panel || panel.style.display === "none") return;
        // First dismiss our panel. A second Escape belongs to the DSH menu or Bot drawer.
        event.preventDefault();
        event.stopPropagation();
        closeSettingsPanel();
      }, window); // DSH listens in the capture phase on document.
      listen("mousedown", function (event) {
        var panel = settingsUiState.panel;
        if (!panel || panel.style.display === "none") return;
        if (panel.contains(event.target)) return;
        if (isOurSlider(event.target)) return;   // 右键/长按紧接着会重新打开
        closeSettingsPanel();
      });
    }

    /* ════════════════════════ 纯函数（可离线单测）════════════════════════ */

    var EMPTY_SNAPSHOT = Object.freeze({
      current: null,
      groups: [],
      failures: [],
      status: "idle",
      pending: null,
      error: null,
      retainedEffort: undefined,
    });

    /** 在目录快照里找到当前模型条目（groups[].models[]）。 */
    function modelOf(state) {
      var current = state && state.current;
      if (!current || typeof current.provider !== "string" || typeof current.model !== "string") return null;
      var groups = state && Array.isArray(state.groups) ? state.groups : [];
      for (var i = 0; i < groups.length; i += 1) {
        var group = groups[i];
        if (!group || group.id !== current.provider) continue;
        var models = Array.isArray(group.models) ? group.models : [];
        for (var j = 0; j < models.length; j += 1) {
          if (models[j] && models[j].id === current.model) return models[j];
        }
      }
      return null;
    }

    /** 当前模型真实可用的档位列表（官方 id + 官方显示名，按目录顺序）。 */
    function levelsOf(state) {
      var model = modelOf(state);
      var efforts = model && model.reasoning && Array.isArray(model.reasoning.efforts) ? model.reasoning.efforts : [];
      var out = [];
      for (var i = 0; i < efforts.length; i += 1) {
        var effort = efforts[i];
        if (!effort || typeof effort.id !== "string" || effort.id.length === 0) continue;
        out.push({
          id: effort.id,
          name: typeof effort.name === "string" && effort.name.length > 0 ? effort.name : effort.id,
        });
      }
      return out;
    }

    // Match the 0.4 ModelSelect choices. A provider default is a command
    // to clear the override. It is never a literal pi-ai effort.
    var PROVIDER_DEFAULT = "cms:default";
    function agentLevels(state, levels, showOff) {
      if (!levels.length) return levels;
      var defaultId = modelOf(state).reasoning.defaultEffort;
      if (!showOff && ["deepseek-account", "deepseek-official"].includes(state.current.provider) && defaultId !== "off"
          && state.current.reasoningEffort !== "off" && levels.filter(level => !isAutoLevel(level)).length > 1) {
        levels = levels.filter(level => level.id !== "off");
      }
      if (defaultId === undefined) {
        var language = document.documentElement?.lang?.split("-")[0];
        var names = { ja: "デフォルト", es: "Predeterminado", fr: "Par défaut", de: "Standard", ru: "По умолчанию", pt: "Padrão" };
        levels = [{ id: PROVIDER_DEFAULT, name: names[language] || "Default" }].concat(levels);
      }
      return levels;
    }

    /**
     * 解析"本次渲染真正可用的档位列表"：
     *   活列表非空 → 更新缓存并返回它；
     *   活列表为空 → 若缓存属于同一模型（或身份未知），用缓存兜底；否则返回空。
     * 纯函数 + 显式传入缓存，便于单测（见 test/client.test.mjs 第 49 节）。
     */
    function resolveLevels(liveLevels, liveKey, cache) {
      if (liveLevels.length > 0) {
        cache.key = liveKey;
        cache.levels = liveLevels;
        return liveLevels;
      }
      var sameModel = liveKey === null || cache.key === null || liveKey === cache.key;
      if (cache.levels.length > 0 && sameModel) return cache.levels;
      return liveLevels;
    }

    /**
     * 当前**生效**的档位 id：显式设置优先；没设置过就是模型的默认档
     * （与官方 `syncInputs()` 的 `effort = intended.reasoningEffort ?? reasoning.defaultEffort` 同款）。
     */
    function effectiveEffortId(state) {
      var current = state && state.current;
      if (current && typeof current.reasoningEffort === "string" && current.reasoningEffort.length > 0) {
        return current.reasoningEffort;
      }
      var model = modelOf(state);
      var fallback = model && model.reasoning && model.reasoning.defaultEffort;
      return typeof fallback === "string" && fallback.length > 0 ? fallback : null;
    }

    function isAutoLevel(level) {
      return level.id.trim().toLowerCase() === "auto" || level.name.trim().toLowerCase() === "auto";
    }

    // 只交换已知强度的位置。供应商的私有档位保留原位，同强度别名保留目录顺序。
    var EFFORT_STRENGTH = {
      off: 0, none: 0, minimal: 1, light: 2, low: 3, medium: 4, mid: 4,
      high: 5, on: 5, extra_high: 6, xhigh: 7, max: 8, ultra: 9,
    };

    function orderManualLevels(visible) {
      var slots = [];
      var known = [];
      for (var i = 0; i < visible.length; i++) {
        var id = visible[i].id.trim().toLowerCase();
        if (!Object.prototype.hasOwnProperty.call(EFFORT_STRENGTH, id)) continue;
        slots.push(i);
        known.push({ level: visible[i], rank: EFFORT_STRENGTH[id] });
      }
      known.sort(function (a, b) { return a.rank - b.rank; });
      // visible 是筛选出来的新数组，不修改宿主目录或任何 level 对象。
      for (var j = 0; j < slots.length; j++) visible[slots[j]] = known[j].level;
      return visible;
    }

    function manualLevels(catalog) {
      return orderManualLevels(catalog.filter(function (level) { return !isAutoLevel(level); }));
    }

    // 只在手动档之间映射。不同服务商可能为同一档位使用不同 ID。
    function carriedLevelIndex(previous, levels) {
      var exact = indexOfLevel(levels, previous.id);
      if (exact >= 0) return exact;
      var name = previous.name.replace(/\s+/g, "").toLowerCase();
      if (name) {
        for (var i = 0; i < levels.length; i++) {
          if (levels[i].name.replace(/\s+/g, "").toLowerCase() === name) return i;
        }
      }
      // 关闭思考需要明确选择，不能仅凭相对位置把普通档映射成 Off。
      if (isOffLevel(previous)) return -1;
      var pct = pctFromIndex(previous.index, previous.count);
      var target = levels.filter(function (level) { return level.id !== PROVIDER_DEFAULT; });
      var nearest = target[indexFromPct(pct, target.length)];
      if (nearest && !isOffLevel(nearest)) return levels.indexOf(nearest);
      var active = target.filter(function (level) { return !isOffLevel(level); });
      return active.length ? levels.indexOf(active[indexFromPct(pct, active.length)]) : -1;
    }

    function indexOfLevel(levels, id) {
      if (typeof id !== "string") return -1;
      for (var i = 0; i < levels.length; i += 1) if (levels[i].id === id) return i;
      return -1;
    }

    function clamp01(value) {
      if (!(value > 0)) return 0; // 同时挡住 NaN
      return value > 1 ? 1 : value;
    }

    // WheelEvent 没有可靠的设备标识。分行或常见整格滚轮逐格响应，
    // 小幅像素流累计到阈值后锁住本次轻扫，包括后续的大幅惯性事件。
    function wheelStep(event, gesture, now) {
      var dy = event.deltaY;
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
          !dy || !isFinite(dy) || Math.abs(event.deltaX || 0) >= Math.abs(dy)) return 0;
      event.preventDefault();
      event.stopPropagation();
      if (gesture.last === undefined || now - gesture.last > 160) {
        gesture.smooth = false;
        gesture.sum = 0;
        gesture.used = false;
      }
      gesture.last = now;
      var distance = Math.abs(dy);
      if (event.deltaMode || (!gesture.smooth && distance >= 40 && distance % 10 === 0)) {
        return dy < 0 ? 1 : -1;
      }
      gesture.smooth = true;
      if (gesture.used) return 0;
      gesture.sum += dy;
      if (Math.abs(gesture.sum) < 10) return 0;
      gesture.used = true;
      return gesture.sum < 0 ? 1 : -1;
    }

    /** 百分比 → 最近档位下标（滑条连续，档位离散，所以必须吸附）。 */
    function indexFromPct(pct, count) {
      if (count <= 1) return 0;
      return Math.max(0, Math.min(count - 1, Math.round(clamp01(pct) * (count - 1))));
    }

    /** 档位下标 → 该档位在轨道上的百分比（刻度点与旋钮永远对齐）。 */
    function pctFromIndex(index, count) {
      // ⚠️ 只有一档时**直接拉满**（issue #7）：那一档就是"最大"，不是"最左/off"。
      //    count === 0（档位还没就绪）仍返回 0 —— 否则空列表会把旋钮甩到最右。
      if (count <= 0) return 0;
      if (count === 1) return 1;
      var safe = Math.max(0, Math.min(count - 1, index));
      return safe / (count - 1);
    }

    /** 「一档一格」的判定阈值：向前只越过 1/3 档距，向后要退回 2/3（滞回，防抖）。 */
    var DETENT_THIRD = 1 / 3;

    /**
     * 快速动画（Codex 手感）的档位判定（纯函数，便于单测）：
     *   pos   —— 指针在「档位坐标」上的连续位置，0 … count-1（不是百分比）
     *   cur   —— 当前停在第几格
     *   count —— 档位数
     * 规则：pos ≥ cur + 1/3 才向上（拖得快可一次跨多格）；pos ≤ cur − 2/3 才向下；否则不动。
     */
    function detentTargetIndex(pos, cur, count, third) {
      if (count <= 1) return 0;
      var th = (typeof third === "number" && third > 0 && third < 0.5) ? third : 1 / 3;
      var lo = Math.max(0, Math.min(count - 1, typeof cur === "number" ? cur : 0));
      var p = Math.max(0, Math.min(count - 1, pos));
      if (p >= lo + th) return Math.min(count - 1, Math.max(lo + 1, Math.round(p)));
      if (p <= lo - (1 - th)) return Math.max(0, Math.min(lo - 1, Math.round(p)));
      return lo;
    }

    /* ══════════════ 连续运动引擎（刹车预测 + 速度跟踪）══════════════
     *
     * 核心不变量：**目标可以突变，运动状态（位置 x / 速度 v / 加速度 a）不可以。**
     * 用户操作（按下 / 拖动 / 松手 / 键盘）只改 `m.target`，**绝不碰 x / v / a**。
     *
     * 早先几版都在"时长 + 缓动曲线"里打转（200ms ease-in-out → 80ms ease-out →
     * 追赶窗口），怎么调都不对。根因是：CSS transition 在目标变化时**必然重播
     * 一条固定曲线**，做不到"只换目标、不换运动状态"，于是永远在"取消旧动画 →
     * 播新动画"之间切换，视觉上就是"本来在减速突然又开始加速"的割裂感。
     *
     * ── 运动律：两步 ──
     *
     *   第 1 步：**由位置误差算出"期望速度"**（两个映射取小）
     *       v期望 = sign(e) · min( K·|e| , √(2·A·|e|) , vmax )
     *
     *   第 2 步：**由速度差算出加速度**（连续跟踪，不是 bang-bang）
     *       a = clamp(k · (v期望 − v), ±amax)
     *       v = clamp(v + a·dt, ±vmax);   x = x + v·dt
     *
     * ⚠️ **必须同时有那两项，只留刹车曲线会抖振**（实测定论，别重犯）：
     *   `√(2A|e|)` 是 **bang-bang 的切换曲线**，含义是"在**恒力 A 减速**下还能
     *   刹停的速度上限"，它和 `a = ±A` 是**一对**。一旦力律换成连续的
     *   `a = k(v期望 − v)`，就丢掉了"力恒定为 A"这个前提：
     *     · v期望 自身随 e→0 而下降，v 永远追不上一条持续下降的曲线
     *     · 到目标时仍有残速 → 冲过去 → e 变号 → v期望 反向 → 又冲回来
     *   实测只留 `√(2Ae)` 当速度目标：目标 0.5 时 **v 符号翻转 973 次、永不收敛**。
     *
     *   所以 `K·|e|` 才是**为连续力律设计的**位置→速度映射；`√(2A|e|)` 降级为
     *   **上限**（"别快过刹得住的速度"）。两者取小后实测零抖振、全部精确落点。
     *
     * ── 参数（四个旋钮）──
     *   K    = 位置→速度映射增益（1/s）。决定"离目标多远时想跑多快"。
     *   A    = 刹车斜率，只作速度上限。同时决定反向滑行距离 ≈ v²/(2A)。
     *   k    = 速度跟踪增益（1/s）。越大越接近 bang-bang（力陡），越小越柔和。
     *   vmax = 速度上限。
     *
     * 实测标定（真实事件率 125Hz + 帧 60Hz，行程 = 1.0）—— K=20 A=120 k=40 vmax=6：
     *
     *     指标                        本版      弹簧阻尼版   纯 bang-bang
     *     小幅动 10px 后的"弹"        0.28px    7.11px      0.00px
     *     召唤到 1%                   ~200ms    333ms       217ms
     *     过冲（各距离）              ≤0.2px    0.00px      0.00px
     *     各距离精确落点              全部 ✓    全部 ✓      全部 ✓
     *     抖振（v 符号翻转）          0         0           需要 16 子步抑制
     *
     * ⚠️ 两个实测确认"别加"的东西：
     *   1) **不要加加加速度(jmax)限幅**：会拖慢力对"预测切换时机"的响应，
     *      反而把弹从小到大（在 bang-bang 版上实测 0.32 → 1.40px）。
     *   2) **不要加指针速度前馈**：本律只看 x 与 v；叠前馈会把拖动领先放大
     *      （在 bang-bang 版上实测 1.0 → 4.6px）。
     *
     * ⚠️ 边界处理：位置夹住时必须同时把朝外的速度停住，否则会在端点"顶住"抖动。
     */
    var MOTION = {
      K: 20,       // 位置→速度映射增益（1/s）
      A: 120,      // 刹车斜率（pct/s²）：只作速度上限；反向滑行 ≈ v²/(2A)
      k: 40,       // 速度跟踪增益（1/s）
      amax: 240,   // 加速度上限（pct/s²，安全阀）
      vmax: 6,     // 速度上限（pct/s）
      epsX: 0.0015, // 到位判定：位置误差阈值
      epsV: 0.02,   // 到位判定：速度阈值
    };
    /** 「简洁动画」：比完整更干脆，但**必须稳定**（见下方警告）。 */
    var MOTION_REDUCED = {
      K: 40, A: 300, k: 40, amax: 200, vmax: 7,
      epsX: 0.0015, epsV: 0.02,
    };
    /* ⚠️⚠️ 参数稳定性硬约束（issue #12 的真因，别再犯）：
     *
     *   旧参数 { K:120, A:600, k:200, amax:1200, vmax:20 } 会**自激振荡** ✗：
     *   `amax × 每帧时长 = 1200 ÷ 60 = 20`，**正好等于 vmax** →
     *   速度能在一帧内从 +20 翻到 -20 → 位置每帧摆动 ±20/60 = **±0.333** ✗
     *   → 实测就是 issue #12 里"33.6% 前后跳、215 次单帧跳变" ✓（eff 却恒为 0.5 ✗）。
     *
     *   判据：**`amax × (1/60) ≤ 0.5 × vmax`**（60fps 下速度一帧最多变半档），
     *   否则控制器退化成 bang-bang（全速正反打），小幅调整也会抖。
     *   下面三组都满足：
     *     MOTION        amax 240 / 60 = 4    ≤ 0.5 × 6  = 3   ≈ 临界（够用）
     *     MOTION_REDUCED amax 200 / 60 = 3.3 ≤ 0.5 × 7  = 3.5 ✓
     *     MOTION_FAST   amax 300 / 60 = 5    ≤ 0.5 × 10 = 5   ✓
     */
    /**
     * 「快速动画」(fast) —— 复刻 Codex 桌面版的手感（2026-10-17 从 60fps 录屏逐帧量得）：
     *   · **不跟手**：旋钮停在档位格上，不随指针连续移动（见 moveTo 的 fast 分支）；
     *   · 越过「当前格 + 1/3」才切下一格、越过「当前格 − 2/3」才回上一格（滞回，见 detentTargetIndex）；
     *   · 吸附**很快**：实测半条轨道约 67ms（≈4 帧 @60fps）；
     *   · **无回弹**：落点后只留极小残差（视频实测 ≈±1%）。
     * 参数是手算+测试校出来的：vmax 10 / A 500 的刹车距离刚好覆盖，k·amax 让速度一帧最多变 5，
     * 所以小幅移动（0.2→1/3）3 帧到位、半条轨道 4~5 帧到位，**都不过冲**。
     * ⚠️ 别再把 amax/k 调大：a·dt 会接近 vmax，变成 bang-bang → 小幅移动会来回振荡（实测过）。
     */
    var MOTION_SMOOTH = { followRate: 19, epsX: 0.0004, epsV: 0.01 };
    var MOTION_FAST = {
      K: 60, A: 500, k: 60, amax: 300, vmax: 10,
      epsX: 0.0015, epsV: 0.02,
    };
    /** 松手落点外推时长（秒）：带着动量滑向它正要去的档位（"快滑跳过中间点"）。
     *  实测：这是指针速度的**连续函数**（v→0 时外推量→0），所以**不需要任何门槛**；
     *  1489 组样本中外推改变落点时 100% 顺着运动方向。速度抖动用 EMA 平滑即可。 */
    /** 松手外推时长（秒）。
     *  ⚠️ 实测诊断结论（两份 trace）：**任何非零外推都可能把落点推到另一档** ——
     *    指针可以停在档位区间内的任何位置（例如 31.3% 属于档位 1），
     *    而 0.04s × 最大指针速度(6/s) = 0.24，远大于"到区间边界的距离"，
     *    于是 releaseIndexFor 落到**档位 0**：滑条滑到 0% 后再跳回本体的 33.3% = 抽搐。
     *    预览页手感好，正是因为它的 vPtr 基本为 0（= 不外推）。
     *    故置 0（灵敏度关闭）；要重新启用惯性，必须先解决"外推不得跨档"。 */
    var RELEASE_PROJECT_S = 0;
    /** 指针速度 EMA 系数：防抖（松手瞬间鼠标微抖会让 vPtr 跳变）。非门槛。 */
    var POINTER_SPEED_EMA = 0.4;
    /**
     * 指针速度的"保鲜期"（秒）：超过这段时间没有新的 pointermove，就认为指针已停。
     * 2 帧 ≈ 33ms —— 足够容忍 60Hz 的 pointermove 间隔，又能及时判定"停住"。
     */
    var POINTER_STALE_S = 2 / 60;
    /** 指针速度陈旧后的衰减时间常数（秒）。30ms 实测：停住后偏移从 13.33% 降到 0.08%。 */
    var POINTER_SPEED_TAU = 0.03;
    /** 单帧 dt 上限（秒）：切标签/卡顿后回来时不要一帧跳一大段。 */
    var MAX_FRAME_DT = 0.05;

    // 连续模式按松手时的实际位置回档。固定时长让很短的回程也有过渡。
    function snapOnRelease(m, target, mode) {
      m.target = target;
      if (mode !== "quick" && mode !== "full") return;
      m.v = m.a = 0;
      m.snap = m.x === target ? null : {
        from: m.x, elapsed: 0, duration: mode === "quick" ? 0.14 : 0.21,
      };
    }

    function clampAbs(value, limit) {
      if (value > limit) return limit;
      return value < -limit ? -limit : value;
    }

    /**
     * 运动引擎单步演化（纯函数，原地修改 m，返回 m）。
     * 抽成纯函数是为了让测试能**注入固定 dt 精确断言**（零过冲/精确落点/收敛），
     * 不依赖真实时钟。
     *
     * @param m  { x, v, a, target } —— a 只是"本帧算出的加速度"，便于断言与调试
     * @param dt 秒
     * @param p  参数组（MOTION / MOTION_REDUCED）
     */
    function motionStep(m, dt, p) {
      if (m.snap) {
        var snap = m.snap;
        snap.elapsed += dt;
        var remaining = Math.max(0, 1 - snap.elapsed / snap.duration);
        m.x = m.target + (snap.from - m.target) * remaining * remaining;
        if (remaining === 0) m.snap = null;
        return m;
      }
      if (p.followRate) {
        m.x += (m.target - m.x) * (1 - Math.exp(-p.followRate * dt));
        m.v = m.a = 0;
        if (motionSettled(m, p)) m.x = m.target;
        return m;
      }
      // 1) 由**位置误差**算出「期望速度」——两个映射取小：
      //    · K·|e|        ：线性"位置→速度"映射，**这是为连续力律设计的**
      //    · √(2·A·|e|)   ：刹车预测上限（"以当前距离最多还能多快"）
      //    · vmax         ：硬上限
      var e = m.target - m.x;
      var vAbs = p.K * Math.abs(e);
      var brake = Math.sqrt(2 * p.A * Math.abs(e));
      if (brake < vAbs) vAbs = brake;
      if (vAbs > p.vmax) vAbs = p.vmax;
      var vDesired = e > 0 ? vAbs : (e < 0 ? -vAbs : 0);
      // 2) 由**速度差**算出加速度（连续跟踪）
      m.a = clampAbs(p.k * (vDesired - m.v), p.amax);
      // 3) 积分
      m.v = clampAbs(m.v + m.a * dt, p.vmax);
      // 3b) **防过冲**（issue #12 的另一半）：这一帧按速度要走出的位移如果已经 ≥ 剩余距离，
      //     说明目标就在这一帧之内 —— 直接精确落在目标上。
      //     否则帧量化会让人冲到目标外侧再弹回来（实测快速档回弹 3.33%，视频里只有 ±1%）。
      if (e !== 0 && Math.abs(m.v * dt) >= Math.abs(e)) {
        m.x = m.target;
        m.v = 0;
        m.a = 0;
        return m;
      }
      var xRaw = m.x + m.v * dt;
      var xClamped = xRaw < 0 ? 0 : (xRaw > 1 ? 1 : xRaw);
      // 4) 边界：位置夹住时**必须同时停住朝外的速度**，否则会在端点顶住抖动
      if (xClamped !== xRaw && ((xClamped === 0 && m.v < 0) || (xClamped === 1 && m.v > 0))) {
        m.v = 0;
        m.a = 0;
      }
      m.x = xClamped;
      // 5) 收口：到位时对齐目标（消除浮点残差，否则帧循环会为 1e-6 一直转）
      if (motionSettled(m, p)) { m.x = m.target; m.v = 0; m.a = 0; }
      return m;
    }

    /** 是否已到位（位置与速度都足够小）→ 可以停掉帧循环，不空转。 */
    function motionSettled(m, p) {
      return !m.snap && Math.abs(m.target - m.x) < p.epsX && Math.abs(m.v) < p.epsV;
    }

    /**
     * 指针速度的**陈旧衰减**（纯函数）。
     *
     * 为什么还需要它：`vPtr` 只在 `pointermove` 里更新，而**指针停下后不再有事件** ——
     * 它会永久冻结在最后一个速度值上。`vPtr` 现在**不参与运动演化**
     * （本版运动律只看 x 与 v，没有前馈项），但**松手落点外推**仍在用它：
     *
     *     落点 = 松手位置 + vPtr × 0.08s
     *
     * 若 vPtr 陈旧，指针明明已经停住，松手却会按旧速度多推一段（实测残留 vPtr=2
     * 会多推 16% 行程、vPtr=3 多推 24%）—— 4 档模型间距 33%，足以**落错档**。
     *
     * 修法：距上次 pointermove 超过 `staleS` 后按 `tau` 指数衰减到 0。
     *
     * ⚠️ 历史：在更早的"弹簧阻尼 + 前馈"版里，陈旧的 vPtr 危害**大得多** ——
     * 前馈项 `2ζω(vPtr − v)` 会变成一个**恒定的力**，把滑块永久推到鼠标一侧
     * （实测停在右侧 13.33%），而且让到位判定永不成立、帧循环空转烧 CPU
     * （实测 2 万帧仍未收敛）。本版运动律不含前馈项，那一整类问题从机理上消失。
     *
     * @param vPtr    上次算出的指针速度
     * @param sinceS  距上次 pointermove 的秒数
     */
    function decayPointerSpeed(vPtr, sinceS, staleS, tau) {
      if (!(sinceS > staleS)) return vPtr;
      return vPtr * Math.exp(-(sinceS - staleS) / tau);
    }

    /**
     * 松手落点：目标位置 + 指针速度 × 外推时长 → 最近档位。
     * 无门槛 —— 外推量随速度连续趋于 0，慢拖天然不受影响。
     */
    function releaseIndexFor(targetPct, vPtr, count) {
      return indexFromPct(clamp01(targetPct + vPtr * RELEASE_PROJECT_S), count);
    }

    /** rAF 适配：真机走 requestAnimationFrame；测试台/无 rAF 环境降级到 setTimeout。
     *  ⚠️ 降级**必须用裸 setTimeout**：实测测试台的 window 桩里没有 setTimeout
     *  （写 window.setTimeout 会 TypeError）；也不能写裸 requestAnimationFrame
     *  （Node 没有这个全局，直接 ReferenceError 让整包挂掉）。 */
    function scheduleFrame(cb) {
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        return { raf: true, id: window.requestAnimationFrame(cb) };
      }
      return { raf: false, id: setTimeout(function () { cb(nowMs()); }, 16) };
    }
    function cancelFrame(handle) {
      if (!handle) return;
      if (handle.raf) {
        if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(handle.id);
        }
      } else {
        clearTimeout(handle.id);
      }
    }
    /** 单调时钟（performance.now 在真机与测试台都可用；退回 Date.now）。 */
    function nowMs() {
      return (typeof performance !== "undefined" && typeof performance.now === "function")
        ? performance.now() : Date.now();
    }

    function errorText(error) {
      if (error === null || error === undefined) return "档位切换失败";
      if (typeof error === "string") return error;
      if (typeof error.message === "string" && error.message.length > 0) return error.message;
      if (typeof error.code === "string" && error.code.length > 0) return error.code;
      return String(error);
    }

    /* ─────────────────── 最高档能量层：参数与强度曲线 ─────────────────── */

    /**
     * 星尘粒子（星星）：**全部由下标算出，不用随机数** —— 每次渲染完全一致、可离线断言。
     *
     * 形态 = 3px 圆点；运动 = 横穿整条轨道（右 → 左），**不消失**、没有上下飘动。
     *
     * 高度与相位**必须用两条互不相关的分配**：
     *   · 相位 = 黄金比低差异序列（任意前缀都铺得开，拖动时逐渐加星也不会挤）；
     *   · 高度 = **随机排列**的等距槽位（哈希排序，确定性），并与相位排名解耦。
     * 早期版本这两者取自同一个数 `frac((i+1)×φ)`，结果"越靠右的星越高"，22 颗排成
     * 一条斜线（用户实测反馈"太规整，再随机一点"；相关系数实测 0.999）。
     * 再挑一个满足最小间隔的盐值：**相位相邻**（会在轨道上一直并排走）的两颗
     * 高度至少差 `MIN_HEIGHT_SLOTS` 槽，避免并成一坨。
     */
    var PARTICLES = (function buildParticles() {
      var count = 22;
      var out = [];
      var i;
      for (i = 0; i < count; i += 1) {
        out.push({ y: 0, phase: (i + 1) * GOLDEN_RATIO % 1 });
      }
      // 相位排名：黄金比序列里排名相邻 = 在轨道上位置相邻
      var byPhase = [];
      for (i = 0; i < count; i += 1) byPhase.push(i);
      byPhase.sort(function (a, b) {
        return out[a].phase - out[b].phase;
      });
      // 高度槽：找一个满足"相位相邻至少差 MIN_HEIGHT_SLOTS 槽"的确定性随机排列
      var slots = null;
      for (var salt = 71; salt < 4000 && slots === null; salt += 1) {
        var candidate = [];
        for (i = 0; i < count; i += 1) candidate.push(i);
        candidate.sort(function (a, b) {
          var ha = starHash01(a, salt);
          var hb = starHash01(b, salt);
          return ha === hb ? a - b : ha - hb;
        });
        var ok = true;
        for (var k = 1; k < count && ok; k += 1) {
          if (Math.abs(candidate[k] - candidate[k - 1]) < MIN_HEIGHT_SLOTS) ok = false;
        }
        if (ok) slots = candidate;
      }
      if (slots === null) {
        // 兜底：步长 5 与 22 互质 → 一定是排列，且相邻槽恒差 5（≥ MIN_HEIGHT_SLOTS）
        slots = [];
        for (i = 0; i < count; i += 1) slots.push(i * 5 % count);
      }
      for (var rank = 0; rank < count; rank += 1) {
        out[byPhase[rank]].y = 8 + (slots[rank] / (count - 1)) * 84;
      }
      return out;
    })();

    /* 颜色常量与 ENERGY_* 都声明在文件上部的「尺寸与速率常量」块里（供 CSS 插值用），
       这里只放纯函数 —— 不要再重复声明，否则会出现"改一处漏一处"的双份真相。 */

    function mixColor(from, to, t) {
      var k = clamp01(t);
      return [
        Math.round(from[0] + (to[0] - from[0]) * k),
        Math.round(from[1] + (to[1] - from[1]) * k),
        Math.round(from[2] + (to[2] - from[2]) * k),
      ];
    }

    function rgbOf(color) {
      return "rgb(" + color[0] + "," + color[1] + "," + color[2] + ")";
    }

    /** 位置 → 填充色（当前点的颜色，也就是渐变右端的颜色）。 */
    function paletteFor(settings) {
      if (!settings.customPalette && settings.startColor === "#4d93f8" && settings.midColor === "#9333ea" && settings.endColor === "#4c1d95") return null;
      function channels(hex) { return [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); }); }
      return { start: channels(settings.startColor), mid: channels(settings.midColor), end: channels(settings.endColor) };
    }

    function fillChannelsFor(pct, palette) {
      var t = clamp01(pct);
      var start = palette ? palette.start : COLOR_BLUE;
      var mid = palette ? palette.mid : COLOR_VIOLET;
      var end = palette ? palette.end : COLOR_DEEP;
      if (t <= ENERGY_START) return start;
      if (t <= ENERGY_END) return mixColor(start, mid, (t - ENERGY_START) / (ENERGY_END - ENERGY_START));
      return mixColor(mid, end, (t - ENERGY_END) / (1 - ENERGY_END));
    }

    function fillColorFor(pct, palette) {
      return rgbOf(fillChannelsFor(pct, palette));
    }

    /**
     * 位置 → 填充层的背景：**左端恒为蓝，右端（旋钮处）是当前位置的颜色**。
     * 于是 high 档自然呈现"左蓝右紫"的渐变，越往右右端越深。
     */
    function fillBackgroundFor(pct, palette) {
      return "linear-gradient(90deg, " + rgbOf(palette ? palette.start : COLOR_BLUE) + ", " + fillColorFor(pct, palette) + ")";
    }

    /**
     * 位置 → **官方那一行数值文字**（"Max"）的颜色。
     *
     * 与能量同源：蓝 → 紫罗兰，越往右越紫（用户要求"Max 的字体颜色能不能改变"）。
     * 刻意**不跟填充末尾的深紫走** —— `COLOR_DEEP` 当文字在深色底上几乎看不见；
     * 文字需要一个亮端，所以终点用 `COLOR_TEXT_VIOLET`。
     *
     * **Off 档返回空串**：不写内联色 = 官方原本的灰（用户要求"off 档两个界面都是灰的"）。
     * 调用方直接 `style.color = valueColorFor(...)`，空串在浏览器里就是"清掉内联色"。
     */
    function valueColorFor(pct, level, palette) {
      return levelColorsFor(pct, level, palette).text;
    }

    function levelColorsFor(pct, level, palette, persistent) {
      if (persistent && !palette) return { text: "light-dark(#5524a6,#c5a6ff)", glow: "85,36,166" };
      var channels = palette ? fillChannelsFor(pct, palette) : mixColor(COLOR_BLUE, COLOR_TEXT_VIOLET, energyFor(pct));
      return { text: isOffLevel(level) ? "" : rgbOf(channels), glow: palette ? channels.join(",") : "168,85,247" };
    }

    function seatRingShadow(energy, color) {
      var alpha = Math.round((0.16 + 0.34 * energy) * 100);
      return "inset 0 0 0 1px color-mix(in srgb, " + color + " " + alpha + "%, transparent),"
        + " 0 0 " + Math.round(energy * 16) + "px color-mix(in srgb, " + color + " 50%, transparent)";
    }

    /**
     * 是不是"关闭推理"那一档。
     *
     * DeepSeek 的档位表是 id `off` / name `Off`（见 `dsh-llm-deepseek/lib/index.js` 的
     * `REASONING_EFFORTS`），但 id 是 provider 自己的字符串，所以 id 和 name 都认一遍，
     * 并额外接受几个同义写法。认不出就是普通档位（照常着色）。
     */
    function isOffLevel(level) {
      if (!level) return false;
      var candidates = [level.id, level.name];
      for (var i = 0; i < candidates.length; i += 1) {
        if (typeof candidates[i] !== "string") continue;
        var flat = candidates[i].replace(/\s+/g, "").toLowerCase();
        if (flat === "off" || flat === "none" || flat === "关闭" || flat === "无") return true;
      }
      return false;
    }

    /**
     * 位置 → 能量强度 0..1（紫色星云 + 粒子的总强度）。
     * **纯位置驱动，与档位数无关**：第二档以前为 0（保持干净的蓝），之后线性渐入到最高档的 1。
     * 锚点：pct=1/3 → 0；pct=2/3（4 档模型的 high）→ 0.5；pct=1（max）→ 1。
     */
    function energyFor(pct) {
      return clamp01((clamp01(pct) - ENERGY_START) / (1 - ENERGY_START));
    }

    /**
     * 位置 → 粒子速率倍数。
     * 锚点来自实测反馈：**high 档（4 档模型的 2/3 处）= 1×（也就是现在这个速度刚刚好）**，
     * 最高档 = 2×。再往左按同一斜率降速，但设 0.35× 下限，免得左端变成静止。
     */
    function speedFor(pct) {
      // ⚠️ 2026-11-11：下限从 0.35 提到 0.55 ✓ —— 左侧不再"慢得像停住"，最高仍 2× ✓。
      //    （用户反馈"速度偏慢"✓：0.35 时 2s 基准会被拉到 ~5.7s ✗）
      return Math.min(2, Math.max(0.55, 3 * clamp01(pct) - 1));
    }

    /** 位置 → 可见粒子数（"粒子效果逐渐出现、变密集"）。 */
    function particleCountFor(pct) {
      return Math.round(energyFor(pct) * PARTICLES.length);
    }

    /* ── 星空：所有出现粒子的档位都用这一套（统一的动画）────────────────────

       运动模型：外层是一条**整轨宽度**的轨道，自己在做 `translate3d(-100%)` 的连续横穿；
       圆点在最右端出生、向左穿出，残影只在两端淡出（而那两端在可视区外）→ **从不消失**。
       每颗的亮度/大小由确定性伪随机给出（越亮越大，0.5~1），速率随**位置**变化（速度变化保留）。 */

    /** 确定性伪随机 [0,1)：不用 Math.random（可离线断言、重渲染不跳变），但看起来是随机的。 */
    function starHash01(index, salt) {
      var value = (index + 1) * salt * 2654435761 % 4294967296;
      return ((value >>> 8) % 1000) / 1000;
    }

    /** 第 index 颗粒子的亮度/大小系数，落在 [STARFIELD_MIN, 1]（越亮越大）。 */
    function starBrightnessFor(index) {
      return STARFIELD_MIN + (1 - STARFIELD_MIN) * starHash01(index, 61);
    }

    /**
     * 「横穿」动画的**固定时长**（秒）。
     * ⚠️ 2026-11-11 关键结论（用户实测"粒子回退"✗）：
     *   CSS 动画进度 = `(t − delay) / duration` = `t/duration + f` ✓ ——
     *   所以**只要 duration 随位置变**，`t/duration` 这一项就会跳 ✗：
     *     往左拖 → duration 变长 → t/duration 变小 → **粒子往回退** ✗✓
     *   （把 delay 按比例缩放只固定了 `f` ✓，固定不了 `t/duration` ✗。）
     *   → 正确做法：**duration 固定** ✓，速度用 `playbackRate` 缩放 ✓
     *     （playbackRate 是缩放 `t` ✓，不动 delay/duration ✓ → 相位连续 ✓ 绝不回退 ✓）。
     */
    var STARFIELD_DURATION_FIXED = 2;
    function starDurationFor(index, speedFactor) {
      // 各星之间只差 ±8%（错峰，避免整齐划一地一起跑 ✓）
      var spread = 1 - STARFIELD_DURATION_SPREAD + 2 * STARFIELD_DURATION_SPREAD * starHash01(index, 29);
      return STARFIELD_DURATION_FIXED * spread;
    }

    /**
     * 第 index 颗粒子的相位（负延迟，单位 s）。
     *
     * 相位用**黄金比低差异序列**铺开，而且**只跟 index 有关、跟当前显示几颗无关** ——
     * 这一点很关键：如果按 `i / 当前数量` 算，拖动过程中粒子数变化会让每颗已挂载动画的
     * `animation-delay` 被改写，按规范当前进度会按新起始时间重算，整片星空就会抖一下/重排一次。
     * 低差异序列还有个好处：**任意前缀**（前 N 颗）本身就是均匀铺开的。
     */
    function starDelayFor(index, duration) {
      var particle = PARTICLES[index];
      var phase = particle && typeof particle.phase === "number" ? particle.phase : 0;
      var jitter = starHash01(index, 53) * 0.03; // 一点点抖动，避免看起来像整齐的队列
      return -((phase + jitter) % 1) * duration;
    }

    /** 位置 → 可见星星数（"逐渐出现、变密集"）。 */
    function starCountFor(pct) {
      return particleCountFor(pct);
    }

    /**
     * 位置 → **星星层**的不透明度。
     *
     * 星星不能跟着星云一起淡入：星云层的透明度 = 能量强度，high 档只有 0.5，
     * 那么每颗星的实际不透明度会被压到 0.25~0.5，在紫色底上几乎看不见
     * （用户实测反馈："high 档一打开几乎没粒子"）。所以星星层单独给一个下限，
     * 只随能量轻微变化：high 档 0.8、MAX 档 1.0 —— "逐渐出现"交给**粒子数**去表达。
     */
    function starLayerOpacityFor(pct) {
      return 0.6 + 0.4 * energyFor(pct);
    }

    /**
     * 旋钮中心 / 填充终点 / 刻度的水平位置：`半径 + pct × (100% − 直径)`。
     * 这样 pct=0 时圆心正好落在左端圆角内、pct=1 时落在右端圆角内 —— 圆圈永远是完整的圆。
     */
    function knobOffsetOf(pct) {
      var t = Math.round(clamp01(pct) * 10000) / 10000;
      return "calc(" + KNOB_RADIUS + "px + " + t + " * (100% - " + KNOB_RADIUS * 2 + "px))";
    }

    /* ═════════════════ 官方目录访问（每会话一个，永不抛错）═════════════════ */

    /**
     * 每个会话一个访问器。它解决两件真实存在的事：
     *  1. `directoryFor(sessionId)` 在会话作用域/绑定尚未就绪时**按设计抛错**；
     *  2. 目录实例可能被重建（换模型代、连接重置），"抓一次揣着用"会变成永久坏的控件。
     * 所以每次读写都重新解析，解析失败就退避重试；订阅在一次成功解析后建立。
     */
    function createDirectoryAccess(ctx, sessionId, timers) {
      var listeners = new Set();
      var directory = null;
      var unsubscribe = null;
      var last = EMPTY_SNAPSHOT;
      var retryIndex = 0;
      var retryTimer = null;
      var closed = false;
      var lastLoadAt = 0;

      function notify() {
        var current = [];
        listeners.forEach(function (listener) { current.push(listener); });
        for (var i = 0; i < current.length; i += 1) {
          try { current[i](); } catch (error) { /* 单个订阅者抛错不影响其它订阅者 */ }
        }
      }

      function scheduleRetry() {
        if (closed || retryTimer !== null || retryIndex >= RETRY_DELAYS.length) return;
        var delay = RETRY_DELAYS[retryIndex];
        retryIndex += 1;
        retryTimer = timers.set(function () {
          retryTimer = null;
          // 解析成功后要主动通知一次：调用方（uSES）正等着 store 出现。
          if (resolve() !== null) {
            notify();
            return;
          }
          // 还没就绪就继续退避 —— 少了这一句，第一次重试失败后自愈链就永久断掉，
          // 控件会静默失效（这正是要防的那种"一次启动期抖动变成永久坏控件"）。
          scheduleRetry();
        }, delay);
      }

      /** 重新解析一次目录；实例变化时重挂订阅。返回当前目录（可能为 null）。 */
      function resolve() {
        if (closed) return null;
        var fresh = null;
        try {
          fresh = ctx.modelDirectories.directoryFor(sessionId);
        } catch (error) {
          fresh = null;
        }
        if (!fresh || !fresh.store || typeof fresh.store.getSnapshot !== "function") fresh = null;
        if (fresh === directory) return directory;
        if (unsubscribe !== null) {
          try { unsubscribe(); } catch (error) { /* 退订失败不影响新订阅 */ }
          unsubscribe = null;
        }
        directory = fresh;
        if (directory !== null) {
          retryIndex = 0;
          try {
            unsubscribe = typeof directory.store.subscribe === "function" ? directory.store.subscribe(notify) : null;
          } catch (error) {
            unsubscribe = null;
          }
          kickLoad();
        }
        return directory;
      }

      /** 主动拉一次目录（不 load 的话 store 停在 idle，档位列表是空的）。 */
      function kickLoad() {
        if (closed || directory === null || typeof directory.load !== "function") return;
        var now = Date.now();
        if (now - lastLoadAt < 400) return;
        lastLoadAt = now;
        var target = directory;
        try {
          Promise.resolve(target.load()).catch(function () { /* 失败原因由 store 的 error 字段呈现 */ });
        } catch (error) {
          /* load 同步抛：同样交给 store 状态 */
        }
      }

      return {
        getSnapshot: function () {
          if (closed) return EMPTY_SNAPSHOT;
          if (directory === null) {
            resolve();
            if (directory === null) scheduleRetry();
          }
          if (directory !== null) {
            try {
              var value = directory.store.getSnapshot();
              if (value && typeof value === "object") last = value;
            } catch (error) {
              /* 保留上一次快照，绝不把渲染打崩 */
            }
          }
          return last;
        },
        subscribe: function (listener) {
          if (closed) return function () {};
          listeners.add(listener);
          if (directory === null) {
            resolve();
            if (directory === null) scheduleRetry();
          }
          // StrictMode 会订阅/退订各跑一次；退订只清订阅，不永久关闭访问器。
          return function () {
            listeners.delete(listener);
          };
        },
        /** 取当前真正可写的目录（load/select 在调用时重新解析，避免用失效实例）。 */
        directory: function () {
          var fresh = resolve();
          return fresh !== null ? fresh : directory;
        },
        load: kickLoad,
        dispose: function () {
          closed = true;
          listeners.clear();
          if (retryTimer !== null) {
            try { timers.clear(retryTimer); } catch (error) { /* 忽略 */ }
            retryTimer = null;
          }
          if (unsubscribe !== null) {
            try { unsubscribe(); } catch (error) { /* 忽略 */ }
            unsubscribe = null;
          }
          directory = null;
        },
      };
    }

    /* ══════════ 官方菜单那一行的 DOM 桥（只动那一行，fail-open）══════════ */

    function firstSpanText(row) {
      try {
        var spans = row.querySelectorAll("span");
        for (var i = 0; i < spans.length; i += 1) {
          var text = spans[i].textContent;
          if (typeof text === "string" && text.length > 0) return text;
        }
      } catch (error) {
        /* 认不出就算了，调用方会退到结构判定 */
      }
      return "";
    }

    function setSeatLevels(element, labels) {
      if (!element) return;
      var current = element.getAttribute("data-ces-seat-levels");
      if (current === labels) return;
      if (labels) element.setAttribute("data-ces-seat-levels", labels);
      else if (current !== null) element.removeAttribute("data-ces-seat-levels");
    }

    function clearEffortPreview(element) {
      if (element && element.getAttribute("data-ces-preview") !== null) {
        element.removeAttribute("data-ces-preview");
      }
    }

    // DSH observes text changes in the composer to measure its control row.
    // An attribute-driven pseudo-element preserves the original text and layout during drag.
    function setEffortText(element, text, preview) {
      if (!element) return;
      var changed = element.textContent !== text;
      if (preview && changed) {
        if (element.getAttribute("data-ces-preview") !== text) element.setAttribute("data-ces-preview", text);
      } else {
        clearEffortPreview(element);
        if (changed) element.textContent = text;
      }
    }

    /**
     * 官方那一行右侧的**数值文字**（"Max" / "High"）—— 就是 `.cellValue` 那个 span。
     * 找不到 class 时退到结构：行内最后一个非空文字的 span（数值在标签之后、箭头之前）。
     */
    function findValueElement(row) {
      if (!row || typeof row.querySelectorAll !== "function") return null;
      try {
        var byClass = row.querySelectorAll("span[class*='cellValue']");
        if (byClass.length > 0) return byClass[byClass.length - 1];
        var spans = row.querySelectorAll("span");
        var pluginHost = row.querySelector('[data-ces-part="host"]');
        var found = null;
        for (var i = 1; i < spans.length; i += 1) {
          if (pluginHost && pluginHost.contains(spans[i])) continue;
          var text = spans[i].textContent;
          if (typeof text === "string" && text.replace(/\s+/g, "").length > 0) found = spans[i];
        }
        return found;
      } catch (error) {
        return null;
      }
    }

    /**
     * **收起的模型席按钮**（"DeepSeek-V41-Flash  High  ⌄"）里只显示档位名的那一小段文字。
     *
     * 官方渲染它用的是哈希 class（`wq12jW_triggerEffort`，前缀随构建变），靠 class 认迟早会失效，
     * 所以按**文字**认：官方 trigger 里的档位文字就是档位的 `name`，和我们从目录读到的是同一份数据。
     *
     * 传**全部档位名**（而不是只要当前那个）：档位刚切换、官方还没重渲染席按钮时，
     * 文字还是旧档位名 —— 只认当前名字会在那一瞬间"放手"，颜色闪一下。
     * 认不出任何已知档位名就返回 null（fail-open，绝不动别的文字）。
     */
    function findSeatEffort(doc, composer, expectedLabels) {
      if (!doc || !composer || typeof doc.querySelectorAll !== "function") return null;
      var list = typeof expectedLabels === "string" ? [expectedLabels] : expectedLabels;
      if (Object.prototype.toString.call(list) !== "[object Array]") return null;
      var wanted = [];
      for (var n = 0; n < list.length; n += 1) {
        var name = typeof list[n] === "string" ? list[n].replace(/\s+/g, "") : "";
        if (name.length > 0 && wanted.indexOf(name) < 0) wanted.push(name);
      }
      if (wanted.length === 0) return null;
      try {
        var queryRoot = typeof composer.querySelectorAll === "function" ? composer : doc;
        var seats = queryRoot.querySelectorAll('button[aria-haspopup="menu"]');
        for (var i = 0; i < seats.length; i += 1) {
          if (!composer.contains(seats[i])) continue;
          var spans = seats[i].querySelectorAll("span");
          for (var j = 0; j < spans.length; j += 1) {
            var text = spans[j].textContent;
            if (typeof text === "string" && wanted.indexOf(text.replace(/\s+/g, "")) >= 0) return spans[j];
          }
        }
      } catch (error) {
        return null;
      }
      return null;
    }

    /**
     * 在自己所属的 composer 里，找到"打开的那颗官方模型席"对应的菜单，再找到推理等级那一行。
     * 全部用官方**语义属性**（aria-haspopup / aria-expanded / aria-controls / role）定位，
     * 不依赖哈希 class —— 官方改样式不会影响这里，改语义才会（那种改动会先在我的测试里炸掉）。
     */
    function findEffortRow(doc, composer) {
      if (!doc || !composer || typeof doc.querySelectorAll !== "function") return null;
      var queryRoot = typeof composer.querySelectorAll === "function" ? composer : doc;
      var seats = queryRoot.querySelectorAll('button[aria-haspopup="menu"][aria-expanded="true"]');
      var seat = null;
      for (var i = 0; i < seats.length; i += 1) {
        if (composer.contains(seats[i])) { seat = seats[i]; break; }
      }
      if (seat === null) return null;

      var menuId = typeof seat.getAttribute === "function" ? seat.getAttribute("aria-controls") : null;
      var menu = menuId && typeof doc.getElementById === "function" ? doc.getElementById(menuId) : null;
      if (!menu) return null;

      var items = menu.querySelectorAll('button[role="menuitem"]');
      // Subscription pickers can add speed and verbosity rows. (#26)
      for (var j = 0; j < items.length; j += 1) {
        var label = firstSpanText(items[j]).trim();
        for (var k = 0; k < EFFORT_ROW_LABELS.length; k += 1) {
          if (label === EFFORT_ROW_LABELS[k]) return items[j];
        }
      }
      // Unknown rows must remain untouched (the second row may be Speed). (#26)
      return null;
    }

    /**
     * 监听文档，把滑条容器挂进官方那一行。
     *
     * @param options.doc      宿主 document
     * @param options.win       宿主 window（派发 resize 让官方重测菜单位置）
     * @param options.anchor    () => 本会话在 composer 里的锚点元素（用来判定"哪颗席是我的"）
     * @param options.active    () => boolean，当前是否值得注入（没有档位就不注入，免得白加高）
     * @param options.onChange  (host | null) => void
     */
    function createMenuBridge(options) {
      var doc = options.doc;
      var win = options.win;
      var anchor = options.anchor;
      var active = options.active;
      var onChange = options.onChange;
      if (!doc || typeof doc.createElement !== "function") return null;

      var current = null;
      var seat = null; // 收起态那一行里的档位文字（菜单没打开时也要着色）
      /** 对话栏彩条节点 ✓ + 我们改过的 composer position（退出时还原 ✓） */
      var composerBar = null;
      var composerBarPrevShadow = "";
      var seatColor = ""; // 组件给的当前颜色：重新抓到元素时立刻补上，不必等下一次渲染
      var seatLevels = null;
      var observer = null;
      var timer = null;
      var disposed = false;
      var seatLabels = options.seatLabels; // () => string[]，全部已知档位名

      /** 本会话的 composer 容器：从锚点往上找官方给 composer 卡片打的标记。 */
      function composerOf() {
        var node = anchor();
        if (!node) return null;
        var el = node;
        while (el && el.nodeType === 1) {
          if (typeof el.getAttribute === "function" && el.getAttribute("data-composer-card") !== null) return el;
          el = el.parentNode;
        }
        return null;
      }

      function detach() {
        if (current === null) return;
        var row = current.row;
        var container = current.container;
        try {
          if (container && container.parentNode) container.parentNode.removeChild(container);
        } catch (error) { /* 行可能已经被官方卸载 */ }
        try {
          var previous = current.previous;
          if (current.menu) cssVariable(current.menu, "--cms-effort-color", previous.accent);
          if (row && row.style) {
            row.style.height = previous.height;
            row.style.flexWrap = previous.flexWrap;
            row.style.paddingTop = previous.paddingTop;
            row.style.paddingBottom = previous.paddingBottom;
            row.style.boxShadow = previous.boxShadow;
          }
          clearEffortPreview(current.value);
          if (current.value && current.value.style) current.value.style.color = previous.valueColor;
        } catch (error) { /* 还原失败不影响官方菜单自身 */ }
        current = null;
        onChange(null);
      }

      // Only substitute the effort at the end of the host's localized text.
      // React can replace either attribute in place when switching models.
      function seatOverride(label) {
        if (!seat?.button || (!label && !seat.override)) return;
        var button = seat.button;
        var effort = seat.el.textContent;
        var previous = seat.override || {};
        var next = label ? {} : null;
        for (var name of ["aria-label", "title"]) {
          var current = button.getAttribute(name);
          var original = previous[name]?.applied === current ? previous[name].original : current;
          if (!original) continue;
          var index = label && effort ? original.lastIndexOf(effort) : -1;
          var applied = index < 0 ? original : original.slice(0, index) + label + original.slice(index + effort.length);
          if (next) next[name] = { original, applied };
          if (applied !== current) button.setAttribute(name, applied);
        }
        seat.override = next;
      }

      /** 还原模型按钮的档位文字样式。 */
      function releaseSeat() {
        if (seat === null) return;
        try {
          seatOverride(null);
          clearEffortPreview(seat.el);
          setSeatLevels(seat.el, null);
          if (seat.el && seat.el.style) seat.el.style.color = seat.previousColor;
        } catch (error) { /* 元素可能已被官方卸载 */ }
        seat = null;
      }

      /**
       * 同步收起态的档位文字。
       * 只在**元素换了**（官方重渲染换了节点）或还没抓到时重新抓 —— 文字变了不换元素，
       * 所以档位切换不会造成"还原→再上色"的闪动。
       */
      function syncSeat() {
        var composer = composerOf();
        if (composer === null || active() !== true) { releaseSeat(); return; }
        if (seat !== null && seat.el && doc.documentElement && doc.documentElement.contains(seat.el)) {
          if (seatColor && seat.el.style) seat.el.style.color = seatColor; // 官方清过内联样式就补回来
          return;
        }
        releaseSeat();
        var wanted = typeof seatLabels === "function" ? seatLabels() : null;
        var el = findSeatEffort(doc, composer, wanted);
        if (el === null || !el.style) return;
        seat = { el: el, button: el.closest?.("button") || el.parentNode, previousColor: el.style.color || "" };
        setSeatLevels(el, seatLevels);
        if (seatColor) el.style.color = seatColor;
      }

      function scan() {
        if (disposed) return;
        // ⚠️ #24 原补丁在这里加了个"已挂好就整段跳过"的提前返回 ✗ —— 实测它会**跳过关闭检测**
        //    （`composerOf()` 返回 null 才是"菜单关了"的信号 ✗），导致 10 条还原类断言失败 ✗。
        //    所以只取它的 **rAF 防抖** ✓（真正把 N 次/帧压到 1 次/帧 ✓），不取这个提前返回 ✗。
        // 收起态的档位文字：跟菜单那一行互相独立，任一处失败都不该拖垮另一处
        var previousSeat = seat;
        try { syncSeat(); } catch (error) { /* 忽略 */ }
        var rebound = seat !== null && seat !== previousSeat;
        try {
          var composer = composerOf();
          if (composer === null || active() !== true) { detach(); return; }

          var row = findEffortRow(doc, composer);
          if (row === null) {
            detach();
            if (rebound && options.onRebind) options.onRebind();
            return;
          }
          // (#26) React 切换子面板时可能复用已连接的行、或移掉我们的容器：
          // 必须同时复核"行是同一行"且"容器还在行里"，否则要重建。
          if (current !== null && current.row === row && row.contains(current.container)) {
            if (!current.value || !row.contains(current.value)) {
              var replacement = findValueElement(row);
              if (replacement !== current.value) {
                clearEffortPreview(current.value);
                if (current.value) current.value.style.color = current.previous.valueColor;
                current.value = replacement;
                current.previous.valueColor = replacement ? replacement.style.color || "" : "";
                rebound = true;
              }
            }
            if (rebound && options.onRebind) options.onRebind();
            return;
          }
          detach();

          var value = findValueElement(row);
          var menu = row.closest ? row.closest('[role="menu"]') : row.parentNode;
          var previous = {
            accent: menu?.style.getPropertyValue?.("--cms-effort-color") || "",
            // 真实 DOM 里未设置的内联属性读作 ""，这里统一成同样的语义，还原时才不会写回
            // 字面量 "undefined"（那在浏览器里是无效值，会把我们的加高留在原地）。
            height: row.style.height || "",
            flexWrap: row.style.flexWrap || "",
            paddingTop: row.style.paddingTop || "",
            paddingBottom: row.style.paddingBottom || "",
            boxShadow: row.style.boxShadow || "",
            // 数值文字原来的内联颜色（通常没设过，读作 ""）
            valueColor: value && value.style ? value.style.color || "" : "",
          };
          // 「加高那一栏的上下距离」+ 允许折行，让滑条落到第二行并铺满整行宽度。
          row.style.height = "auto";
          row.style.flexWrap = "wrap";
          row.style.paddingTop = ROW_PADDING_BLOCK;
          row.style.paddingBottom = ROW_PADDING_BLOCK;

          var container = doc.createElement("div");
          container.className = "cms-slider-root";
          container.setAttribute("data-ces-part", "host");
          row.appendChild(container);

          current = { row: row, menu: menu, container: container, value: value, previous: previous };
          onChange(current);

          // (#26) 这里**不要**再派发 `resize` ✗ —— 官方菜单在 resize 上有 dismiss 监听，
          // 派发会让菜单刚打开就关掉（Codex 订阅弹窗尤其明显）。现代宿主用 ResizeObserver 自己重定位。
        } catch (error) {
          try { detach(); } catch (inner) { /* 兜到底 */ }
        }
      }

      function start() {
        scan();
        var MO = win && (win.MutationObserver || (typeof MutationObserver === "function" ? MutationObserver : null));
        if (typeof MO === "function") {
          try {
            // perf (#24)：给 MO 回调加 rAF 防抖 ✓ —— 拖动时每次 React setState 都会触发 MO，
            // 若每次都同步 scan() 就会 querySelectorAll → 强制回流，形成级联布局抖动。
            var scanPending = false;
            observer = new MO(function () {
              if (scanPending) return;
              scanPending = true;
              (typeof win.requestAnimationFrame === "function" ? win.requestAnimationFrame : function (cb) { setTimeout(cb, 16); })(function () {
                scanPending = false;
                if (!disposed) scan();
              });
            });
            observer.observe(doc.body || doc.documentElement, { childList: true, subtree: true });
            return;
          } catch (error) {
            observer = null;
          }
        }
        // 没有 MutationObserver 时退化成低频轮询；反正每轮都很便宜。
        if (win && typeof win.setInterval === "function") timer = win.setInterval(scan, 400);
      }

      return {
        scan: scan,
        start: start,
        /** 组件把当前该用的颜色给进来；桥负责在（重新）抓到元素时立刻应用。 */
        setSeatColor: function (color) {
          seatColor = typeof color === "string" ? color : "";
          if (seat !== null && seat.el && seat.el.style) {
            try { seat.el.style.color = seatColor; } catch (error) { /* 忽略 */ }
          }
        },
        setSeatLevels: function (labels) {
          seatLevels = labels;
          if (seat !== null) setSeatLevels(seat.el, labels);
        },
        setSeatEffort: function (text, preview, override) {
          if (seat === null || typeof text !== "string" || text === "") return;
          seatOverride(override ? text : null);
          setEffortText(seat.el, text, preview);
        },
        clearSeatPreview: function () {
          seatOverride(null);
          if (seat !== null) clearEffortPreview(seat.el);
        },
        /**
         * 模型按钮「彩环」✓ —— **完全照抄滑条周围那一圈**（用户 2026-11-17 最终规格）：
         *   · 1px 纯色描边：`rgba(168,85,247, 0.16 + 0.34 × energy)` ✓（和官方那一行的紫边公式一致 ✓）
         *   · 外发光：`0 0 energy×16px rgba(168,85,247,.5)` ✓（和滑条轨道的柔光一致 ✓）
         *   → energy 随位置从 0 → 1 ✓，所以**拖动时彩环渐渐显示** ✓；off 档 energy=0 → 完全不显示 ✓。
         * 直接写按钮的 boxShadow ✓（不加节点 ✓、不会被 overflow:hidden 裁 ✓），关闭/卸载时还原 ✓。
         */
        restoreSeatRing: function () {
          if (composerBar === null) return;
          try { composerBar.style.boxShadow = composerBarPrevShadow; } catch (error) { /* 忽略 */ }
          composerBar = null;
          composerBarPrevShadow = "";
        },
        setComposerBar: function (energy, color) {
          var host = null;
          try {
            // ① 优先：用「收起态档位文字」所在的那个按钮 ✓（syncSeat 已经精确定位 ✓）
            if (seat !== null && seat.el && typeof seat.el.closest === "function") {
              host = seat.el.closest("button");
            }
            // ② 退路：composer 里**文本含已知档位名**的按钮 ✓
            //   ⚠️ 绝不能拿"第一个 aria-haspopup 按钮" ✗ —— 输入栏里还有别的菜单按钮，
            //      会被一起描上紫边（issue #28 实测 ✓）。
            if (!host) {
              var comp = composerOf();
              if (comp && typeof comp.querySelectorAll === "function") {
                var btns = comp.querySelectorAll('button[aria-haspopup="menu"]');
                var wanted = typeof seatLabels === "function" ? seatLabels() : null;
                for (var b = 0; btns && b < btns.length; b += 1) {
                  var txt = btns[b] && typeof btns[b].textContent === "string" ? btns[b].textContent : "";
                  if (!txt) continue;
                  if (Array.isArray(wanted) && wanted.length > 0) {
                    for (var w = 0; w < wanted.length; w += 1) {
                      if (wanted[w] && txt.indexOf(wanted[w]) >= 0) { host = btns[b]; break; }
                    }
                    if (host) break;
                  }
                }
              }
            }
          } catch (error) { host = null; }
          if (host === null || !host.style) return;
          var e = typeof energy === "number" && isFinite(energy) ? Math.max(0, Math.min(1, energy)) : 0;
          // energy=0（off 档 / 开关关掉）→ 不描边 ✓
          if (e <= 0) {
            if (composerBar !== null && composerBar !== host) {
              try { composerBar.style.boxShadow = composerBarPrevShadow; } catch (error) { /* 忽略 */ }
              composerBar = null;
              composerBarPrevShadow = "";
            }
            if (host === composerBar) this.restoreSeatRing();
            return;
          }
          if (composerBar !== host) {
            this.restoreSeatRing();
            composerBar = host;
            composerBarPrevShadow = host.style.boxShadow || "";
          }
          // 颜色跟着档位走 ✓（用户 2026-11-28 要求）：color 由调用方用 valueColorFor(pct, level) 给 ✓
          // 缺省（没给/空）时退回固定紫 ✓，保证 Off 档或异常时行为和原来一致 ✓
          var ringColor = (typeof color === "string" && color) ? color : "rgb(168,85,247)";
          var shadow = seatRingShadow(e, ringColor);
          try { if (host.style.boxShadow !== shadow) host.style.boxShadow = shadow; } catch (error) { /* 忽略 */ }
        },
        dispose: function () {
          disposed = true;
          // 还原模型按钮的 boxShadow ✓
          try { if (composerBar !== null) composerBar.style.boxShadow = composerBarPrevShadow; } catch (error) { /* 忽略 */ }
          composerBar = null;
          composerBarPrevShadow = "";
          if (observer !== null) {
            try { observer.disconnect(); } catch (error) { /* 忽略 */ }
            observer = null;
          }
          if (timer !== null) {
            try { win.clearInterval(timer); } catch (error) { /* 忽略 */ }
            timer = null;
          }
          releaseSeat();
          detach();
        },
        host: function () { return current; },
      };
    }

    /* ════════════════════════════ 组件 ════════════════════════════ */

    /**
     * 单组件设计：锚点 + 桥 + 滑条（portal 进官方那一行）都在同一个函数里，
     * 所有 hook 都在同一个实例上，展开/收起不会改变 hook 顺序。
     */
    function starSlot(el, dot, index) {
      // Each small speck shares its dot's motion, with a fixed offset and
      // no extra elements or per-frame updates.
      var x = Math.round(52 * starHash01(index, 83)) - 26;
      var y = Math.round(9 * starHash01(index, 101)) + 3;
      cssVariable(dot, "--ces-speck", x + "px " + (PARTICLES[index].y < 50 ? y : -y) + "px");
      return {
        el: el, dot: dot, index: index, rank: index, lap: 0,
        band: Math.min(3, Math.floor((PARTICLES[index].y - 8) / 21)),
        brightness: starBrightnessFor(index), visibility: 0, animations: null
      };
    }

    function paintStar(slot, glow) {
      var brightness = (slot.brightness * glow).toFixed(3);
      if (brightness !== slot.b) {
        slot.b = brightness;
        cssVariable(slot.dot, "--ces-b", brightness);
        slot.dot.setAttribute("data-brightness", brightness);
      }
      var opacity = (slot.visibility * (0.7 + 0.3 * slot.brightness)).toFixed(3);
      if (slot.opacity !== opacity) {
        slot.opacity = opacity;
        slot.dot.style.opacity = opacity;
      }
    }

    function nextStarPass(parts, event) {
      if (!parts || event.animationName !== "ces-star-sweep") return;
      var stars = parts.particles;
      var slot = stars.find(function (p) { return p.el === event.target; });
      if (!slot) return;
      var turn = slot.index + (++slot.lap) * stars.length;
      if (parts.meteor && parts.starEnergy > 0 && slot.index === 0 && slot.lap % 3 === 1) {
        parts.meteor.style.top = (30 + 40 * starHash01(turn, 45)) + "%";
        playStarEffect(parts.meteor, [
          { transform:"translateX(0%)", opacity:0 },
          { transform:"translateX(-12%)", opacity:1, offset:.12 },
          { transform:"translateX(-85%)", opacity:1, offset:.85 },
          { transform:"translateX(-100%)", opacity:0 }
        ], 780);
      }
      // 分成四段，优先补到较稀的一段；段内的位置每一趟重新取样。
      var population = [0, 0, 0, 0];
      for (var i = 0; i < stars.length; i++) population[stars[i].band] += 1 + stars[i].visibility;
      var first = (slot.band + 1 + Math.floor(starHash01(turn, 73) * 3)) % 4;
      var band = first;
      for (var j = 1; j < 4; j++) {
        var candidate = (first + j) % 4;
        if (candidate !== slot.band && population[candidate] < population[band]) band = candidate;
      }
      slot.band = band;
      slot.el.style.top = (8 + 21 * (band + starHash01(turn, 113))).toFixed(2) + "%";
      slot.brightness = (starBrightnessFor(slot.index) + starBrightnessFor(turn)) / 2;
      paintStar(slot, parts.starGlow);

      // 两颗都隐藏时才交换出现顺序，下一次升档能补入不同的星。
      if (slot.visibility === 0) {
        var peer = stars[(slot.index + 1 + Math.floor(starHash01(turn, 97) * (stars.length - 1))) % stars.length];
        if (peer.visibility === 0) {
          var rank = slot.rank;
          slot.rank = peer.rank;
          peer.rank = rank;
        }
      }
    }

    function playStarEffect(el, keyframes, duration) {
      if (typeof el.animate !== "function") return;
      el.getAnimations().forEach(function (animation) { animation.cancel(); });
      el.animate(keyframes, { duration: duration, easing: "linear" });
    }

    function burstOnEntry(parts, previous, next, count) {
      if (!parts || !parts.burst || count < 2 || previous == null || previous === next || next !== count - 1) return;
      // 从已点亮的区段起跳时，记录这一瞬间的旋钮位置；从最左端起跳则随旋钮露出。
      parts.burst.style.left = parts.starEnergy > 0 ? knobOffsetOf(parts.positionPct) : "";
      var sparks = parts.burst.children;
      for (var i = 0; i < sparks.length; i++) {
        var y = (i - 2) * 5;
        var x = -42 + Math.abs(i - 2) * 12;
        playStarEffect(sparks[i], [
          { transform: "translate(0,0) scale(.55)", opacity: 0 },
          { transform: "translate(" + x * .22 + "px," + y * .22 + "px) scale(1)", opacity: 1, offset: .10 },
          { transform: "translate(" + x * .76 + "px," + y * .76 + "px) scale(.88)", opacity: .95, offset: .48 },
          { transform: "translate(" + x + "px," + y + "px) scale(.38)", opacity: 0 }
        ], 520 - 16 * Math.abs(i - 2));
      }
    }

    function effectElement(parent, part, className) {
      var el = document.createElement("span");
      el.className = className;
      el.setAttribute("data-ces-part", part);
      parent.appendChild(el);
      return el;
    }

    function syncParticleEffects(parts, settings) {
      var host = parts.effectsHost;
      function layer(host, enabled, name, className, populate) {
        var el = host.querySelector('[data-ces-part="' + name + '"]');
        if (!enabled) { if (el) el.remove(); return null; }
        if (!el) {
          el = effectElement(host, name, className);
          if (populate) populate(el);
        }
        return el;
      }
      var field = layer(host, settings.effectDepth, "far-field", "ces-far-field", function (field) {
        for (var i = 0; i < 8; i++) {
          var star = effectElement(field, "far-star", "ces-far-star");
          var duration = starDurationFor(i);
          star.style.top = (8 + 83 * starHash01(i, 113)) + "%";
          star.style.animationDuration = duration + "s";
          star.style.animationDelay = starDelayFor(i, duration) + "s";
        }
      });
      // 与主星一样，只复用同一元素的动画。关闭远景时释放旧引用。
      var previousFar = parts.farStars;
      parts.farStars = field ? Array.from(field.children, function (el, index) {
        var prior = previousFar && previousFar[index];
        return prior && prior.el === el ? prior : { el: el, animations: null };
      }) : [];
      parts.meteor = layer(host, settings.effectMeteor, "meteor", "ces-meteor");
      parts.burst = layer(parts.burstPlane, settings.effectBurst, "burst", "ces-burst", function (burst) {
        for (var i = 0; i < 5; i++) burst.appendChild(document.createElement("i"));
      });
      parts.root.setAttribute("data-twinkle", settings.effectTwinkle ? "1" : "0");
    }

    function sliderParts(track, previous) {
      function one(name) { return track.querySelector('[data-ces-part="' + name + '"]'); }
      return {
        track: track, root: track.parentNode, visuals: one("visuals"), fill: one("fill"), knobMotion: one("knob-motion"),
        energy: one("energy"), stars: one("stars"), effectsHost: one("effects"), burstPlane: one("burst-plane"), ticks: track.querySelectorAll('[data-ces-part="tick"]'),
        farStars: previous && previous.farStars,
        particles: Array.from(track.querySelectorAll('[data-ces-part="star"]'), function (el, i) {
          var dot = el.querySelector('[data-ces-part="particle"]');
          var prior = previous && previous.particles[i];
          return prior && prior.el === el && prior.dot === dot ? prior : starSlot(el, dot, i);
        })
      };
    }

    function cssVariable(el, key, value) {
      if (el.style.setProperty) el.style.setProperty(key, value);
      else el.style[key] = value;
    }

    // Batch animation reads before paintStar and playbackRate writes to avoid repeated style flushes.
    function cacheStarAnimations(stars) {
      for (var i = 0; i < stars.length; i++) {
        var star = stars[i];
        if (star.animations && star.animations.length) continue;
        if (typeof star.el.getAnimations === "function") star.animations = star.el.getAnimations();
      }
    }

    function setStarRate(star, rate) {
      if (!star.animations) return;
      for (var i = 0; i < star.animations.length; i++) {
        var animation = star.animations[i];
        if (animation.playbackRate !== rate) animation.playbackRate = rate;
      }
    }

    function paintPosition(parts, pct, count, palette, time) {
      var energy = energyFor(pct);
      var energyChanged = parts.starEnergy === undefined || (parts.starEnergy > 0) !== (energy > 0);
      parts.starEnergy = energy;
      var moved = parts.positionPct !== pct;
      if (moved) {
        var offset = knobOffsetOf(pct);
        parts.positionPct = pct;
        parts.knobMotion.style.transform = "translateX(" + (pct * 100) + "%)";
        cssVariable(parts.visuals, "--ces-fill-edge", offset);
        if (parts.burst && !parts.burst.style.left) cssVariable(parts.burstPlane, "--ces-live-knob", offset);
        cssVariable(parts.root, "--ces-energy", String(energy));
      }
      if (moved || parts.palette !== palette) {
        parts.palette = palette;
        parts.fill.style.backgroundImage = fillBackgroundFor(pct, palette);
      }
      if (energyChanged) parts.root.setAttribute("data-energy", energy > 0 ? "1" : "0");

      // Animations keep running between updates. Update particle appearance and speed at 30 Hz during motion.
      // A direct draw (mount, settings or settling) applies the exact position immediately.
      if (time !== undefined && !energyChanged && time - parts.particlePaintAt < PARTICLE_UPDATE_MS) return;
      parts.particlePaintAt = time;
      parts.particlePct = pct;
      parts.stars.style.opacity = starLayerOpacityFor(pct).toFixed(3);
      var anchor = count > 1 ? pctFromIndex(1, count) : 0;
      var progress = anchor < 1 ? clamp01((pct - anchor) / (1 - anchor)) : pct;
      var glow = 0.45 + 0.55 * progress;
      parts.starGlow = glow;
      var rate = speedFor(pct);
      cacheStarAnimations(parts.farStars);
      cacheStarAnimations(parts.particles);
      if (parts.farStars.length) {
        var t = clamp01((pct - ENERGY_END) / (1 - ENERGY_END));
        var farRate = rate * (.32 + .28 * t * t * (3 - 2 * t));
        for (var k = 0; k < parts.farStars.length; k++) setStarRate(parts.farStars[k], farRate);
      }
      for (var i = 0; i < parts.particles.length; i++) {
        var p = parts.particles[i];
        p.visibility = clamp01((progress - p.rank / parts.particles.length) / 0.22);
        paintStar(p, glow);
        setStarRate(p, rate);
      }
    }

    // Persistent temporarily masks the native selection without changing it.
    // A local detent, intentionally without a wire ID. Never put it into the DSH catalog.
    var PERSISTENT = { name: "Persistent" };

    function atPersistentStop(x, maxCenter, infinityCenter, previous) {
      // Each side owns half the gap. A small dead band avoids toggling on jitter.
      var distance = infinityCenter - maxCenter;
      var margin = previous == null ? 0 : (previous ? -1 : 1) * distance / 18;
      return x >= maxCenter + distance / 2 + margin;
    }
    var MOON_PATH = "M20.4 14.4A9 9 0 0 1 9.6 3.6a8.8 8.8 0 1 0 10.8 10.8Z";
    var INFINITY_PATH = "M12 12C9.9 9.1 8.5 7.3 6 7.3a4.7 4.7 0 1 0 0 9.4c2.5 0 3.9-1.8 6-4.7s3.5-4.7 6-4.7a4.7 4.7 0 1 1 0 9.4c-2.5 0-3.9-1.8-6-4.7Z";

    function restTime(ms) {
      var seconds = Math.max(0, Math.ceil(ms / 1000));
      var pad = n => String(n).padStart(2, "0");
      return (seconds >= 3600 ? Math.floor(seconds / 3600) + ":" : "")
        + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
    }

    function Resting(props) {
      var tick = React.useState(0)[1];
      React.useEffect(function () {
        var timer = window.setInterval(() => tick(n => n + 1), 1000);
        return function () { window.clearInterval(timer); };
      }, [props.until]);
      return React.createElement("span", { className: "cms-rest", "data-ces-part": "rest", role: "status" },
        React.createElement("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none",
          stroke: "currentColor", strokeWidth: 1.8, strokeLinejoin: "round", "aria-hidden": true },
          React.createElement("path", { d: MOON_PATH })),
        "Resting", React.createElement("span", { "aria-hidden": true }, restTime(props.until - Date.now())));
    }

    // The host only sends changes, including a snapshot on first attach.
    // A disconnected/missing status channel must never lock the selector.
    async function followRest(route, signal, update) {
      var url = new URL("api/dsh-codex-model-selector/rest", document.baseURI);
      var send = window.__DSH_TRANSPORT__?.fetch || window.fetch;
      var response = await send(url.href, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(route), signal,
      });
      if (!response.ok || !response.body?.getReader) return;
      var reader = response.body.getReader();
      var decoder = new window.TextDecoder();
      var buffer = "";
      try {
        while (!signal.aborted) {
          var chunk = await reader.read();
          if (chunk.done || signal.aborted) return;
          var lines = (buffer + decoder.decode(chunk.value, { stream: true })).split("\n");
          buffer = lines.pop();
          for (var line of lines) {
            var ms = JSON.parse(line).waitMs;
            if (Number.isSafeInteger(ms) && ms >= 0) update(ms);
          }
        }
      } finally {
        await reader.cancel().catch(function () {});
      }
    }

    function useReasoning(sessionId, current, enabled, setError) {
      var provider = current?.provider;
      var model = current?.model;
      var redraw = React.useState(0)[1];
      var choice = React.useMemo(function () {
        if (!enabled || !sessionId || !provider || !model || !(window.__DSH_TRANSPORT__?.fetch || window.fetch)) return null;
        return { route: { sessionId, provider, model }, state: null, busy: false, reading: true };
      }, [enabled, sessionId, provider, model]);

      React.useEffect(function () {
        if (!choice) return;
        var live = true;
        choice.active = true;
        queuePreference("reasoning", choice.route).then(function (state) {
          if (!live) return;
          choice.reading = false;
          choice.state = state;
          redraw(n => n + 1);
        }, function (error) {
          if (!live) return;
          choice.reading = false;
          setError(errorText(error));
        });
        return function () { live = choice.active = false; };
      }, [choice]);

      var persistent = !!choice?.state?.persistent;
      React.useEffect(function () {
        if (!persistent || !window.AbortController || !window.TextDecoder) return;
        var controller;
        function update(ms) {
          var until = ms ? Date.now() + ms : 0;
          if (until === (choice.restUntil || 0)) return;
          choice.restUntil = until;
          if (choice.active) redraw(n => n + 1);
        }
        function connect() {
          controller?.abort();
          update(0);
          if (document.hidden) return;
          controller = new window.AbortController();
          var signal = controller.signal;
          var apply = ms => { if (!signal.aborted) update(ms); };
          followRest(choice.route, signal, apply).catch(function () {}).finally(() => apply(0));
        }
        connect();
        document.addEventListener("visibilitychange", connect);
        return function () {
          document.removeEventListener("visibilitychange", connect);
          controller?.abort();
          choice.restUntil = 0;
        };
      }, [choice, persistent]);

      function save(persistent) {
        if (!choice?.active || choice.busy) return;
        choice.busy = true;
        redraw(n => n + 1);
        return queuePreference("reasoning", choice.route, { persistent }).then(function (state) {
          choice.state = state;
        }).finally(function () {
          choice.busy = false;
          if (choice.active) redraw(n => n + 1);
        });
      }
      return { choice, save };
    }

    function persistentLabel(on) {
      return on ? "Persistent · 向左拖动选择档位，点击恢复之前的推理等级" : "Persistent · 本地持续模式，可能增加用量和费用";
    }

    function infinityControl(on, disabled, toggle, drag) {
      var text = persistentLabel(on);
      return React.createElement("span", {
        className: "cms-persistent", "data-ces-part": "persistent", role: "button",
        "aria-label": text, "aria-pressed": String(on), "aria-disabled": String(disabled), title: text,
        tabIndex: disabled ? -1 : 0,
        onPointerDown: drag.start, onPointerMove: drag.move, onPointerUp: drag.end,
        onPointerCancel: drag.cancel, onLostPointerCapture: drag.cancel,
        onClick: function (event) {
          event.stopPropagation();
          // Pointer release already committed. Keep AT and scripted clicks working.
          if (!disabled && (drag.clickOnly || (!event.detail && !event.nativeEvent?.pointerType))) toggle();
        },
        onKeyDown: function (event) {
          if (event.key !== "Enter" && event.key !== " ") return drag.key(event);
          event.stopPropagation();
          event.preventDefault();
          if (!disabled && !event.repeat) toggle();
        },
      }, React.createElement("svg", {
        viewBox: "0 0 24 24", width: 16, height: 16, "aria-hidden": true,
        fill: "none", stroke: "currentColor", strokeWidth: 1.5,
      }, React.createElement("path", { d: INFINITY_PATH })));
    }

    function studioColor(levels, index, settings) {
      const last = levels.length - 1;
      const start = isOffLevel(levels[0]) ? 1 : 0;
      if (index < start) return "";
      if (settings.startColor === "#4d93f8" && settings.midColor === "#a14af2" && settings.endColor === "#8459e8" &&
          (/^(high|高)$/i.test(levels[index].id) || /^(high|高)$/i.test(levels[index].name))) return settings.midColor;
      if (index === last) return settings.endColor;
      if (index === start) return settings.startColor;
      const t = 2 * (index - start) / (last - start);
      const from = t <= 1 ? settings.startColor : settings.midColor;
      const to = t <= 1 ? settings.midColor : settings.endColor;
      return "#" + [1,3,5].map(i => {
        const a = parseInt(from.slice(i,i+2),16), b = parseInt(to.slice(i,i+2),16);
        return Math.round(a+(b-a)*(t<=1?t:t-1)).toString(16).padStart(2,"0");
      }).join("");
    }

    // Optional upstream 2.0.8 renderer. Its button, drag gesture and keyboard
    // all use the same commit path as the standard DSH/DS Bot slider.
    // Cache only immutable geometry, never DOM nodes or session state.
    var orbitGeometry;
    function mountStudio(pad, levels, index, on, settings, api) {
     const events=new AbortController(), signal=events.signal;
     const listen=(node,type,cb,opts={})=>node.addEventListener(type,cb,{...opts,signal});
     pad.innerHTML='<span class="ces-p-lane"></span><canvas class="ces-p-stars" aria-hidden="true"></canvas><canvas class="ces-p-glass" aria-hidden="true"></canvas><input class="ces-p-range" type="range" min="0" aria-label="推理等级"><button type="button" class="ces-p-button" aria-label="Persistent"><svg viewBox="0 0 32 32" width="26" height="26" stroke-linecap="round" stroke-width="2.8" fill="none" aria-hidden="true"> <path class="ces-p-base" stroke="currentColor" d="M16 16C12 10.8 10.2 9 7.4 9C.1 9 .1 23 7.4 23C13.4 23 18.6 9 24.6 9C31.9 9 31.9 23 24.6 23C21.8 23 20 21.2 16 16Z"/> <path class="ces-p-ink" stroke="#7235d6" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" d="M16 16C12 10.8 10.2 9 7.4 9C.1 9 .1 23 7.4 23C13.4 23 18.6 9 24.6 9C31.9 9 31.9 23 24.6 23C21.8 23 20 21.2 16 16Z"/> </svg></button>';
     const $=sel=>pad.querySelector(sel),demo=pad,range=$('.ces-p-range'),infinity=$('.ces-p-button'),ink=$('.ces-p-ink'),base=$('.ces-p-base');
     const stars=$('.ces-p-stars'),glass=$('.ces-p-glass'),g=stars.getContext('2d'),kn=glass.getContext('2d');
     if(!g||!kn)throw Error('Canvas 2D unavailable');
     const last=levels.length-1,marks=levels.map(()=>0),off=isOffLevel(levels[0]);
     const unitScale=1.5,gesture={},opt={};
     range.max=String(last+1);
     let disposed=false,locked=false,mode=0,ring=0,cloud=0,buttonScale=0,fusion=1,colors=[],palette;
     let meteorAt=0,burstAt=-10,starTime=.5;
     const reduced={get matches(){return !opt.motion}};
     let stops=[],gradientCache;
     const colorAt=v=>v>last?colors[3]:stops[v]||colors[0];
     const {abs,min,max,pow,exp,cos,sin,PI,round,sqrt}=Math;
     const tau=2*PI,rad=PI/180,clamp=(x,b=1)=>min(b,max(0,x)),lerp=(a,b,t)=>a+(b-a)*t;
     const ease=x=>{x=clamp(x);return x*x*(3-2*x)};
     const smooth=(v,target,ms,lag)=>abs(v-target)<.0003?target:lerp(v,target,1-exp(-ms/lag));
     const R=KNOB_RADIUS*unitScale,interval=INFINITY_STEP*unitScale;
     let W=0,end=0,top=0,step=0,dpr=1,selected=index,enabled=on,view=index,down=null;
     let x=0,dest=0,spring=null,over=0,hit=-1,hover=-100;
     let raf=0,prev=0,onscreen=true,phase='',lastView=-1,lastLoad=-1,handleX=-1,handleA=0,handleB=0,headScale=0;
     let tint=0,lit=1,gather=0,flow=.12,clock=0,anticipation=0,travel=0,age=2,plan=false;
     let railColor='',lastScene=-1;
     const at=i=>last?R+i*step:top,detent=z=>round(last*clamp((z-R)/(top-R)));
     const active=()=>enabled;
     const pos=()=>enabled?end:at(selected);

     let lastDrag=false,frameSpacing=16.67,skipped=0,lastX=-1,dirty=true;
     function feedback(force=false){
       const state=enabled?'on':'manual';
       const v=enabled?last+1:view;
       if(force||phase!==state||lastView!==v||lastDrag!==!!down){
         phase=state;pad.dataset.phase=state;lastDrag=!!down;
         if(opt.burst&&lastView>=0&&lastView<last&&v===last&&!reduced.matches)burstAt=clock;
         if(v!==last)burstAt=-10;
         lastView=v;
         const text=enabled?'Persistent':levels[view].name;
         pad.style.setProperty('--ces-tone',colorAt(v));
         range.value=String(v);range.setAttribute('aria-valuetext',text);
         infinity.setAttribute('aria-pressed',String(enabled));infinity.setAttribute('aria-label',persistentLabel(enabled));
         infinity.title=persistentLabel(enabled);
         api.paint(view,enabled,!!down,text);
       }
       const p=enabled?1:clamp(over/interval);
       if(p!==lastLoad){
         ink.style.strokeDashoffset=String(100*(1-p));base.style.opacity=String(1-.7*clamp(p/.18));lastLoad=p;
       }
     }
     // Use a low-resolution color field and separate full-resolution particles.
     const small=document.createElement('canvas'),bg=small.getContext('2d');
     small.width=100;small.height=13;
     const pixels=bg.createImageData(small.width,small.height);
     const pigments=[
       [151,98,242, .18,.36,.18,.42,.42,.50],[211,180,244, .34,.62,.24,.38,.62,.47],
       [76,3,105, .52,.30,.28,.36,.38,.58],[36,14,123, .70,.68,.24,.40,.54,.41],
       [151,0,253, .88,.36,.16,.42,.74,.64],[200,118,234, .12,.72,.20,.30,.48,.70],
       [186,148,255, .30,.44,.22,.42,.58,.52],[101,54,210, .46,.72,.26,.32,.68,.56],
       [225,176,255, .60,.26,.28,.38,.44,.60],[127,87,245, .76,.54,.22,.40,.50,.66],
       [169,72,232, .92,.66,.15,.30,.70,.46],[55,17,104, .06,.32,.14,.40,.40,.60]
     ].map((p,i)=>({p,wx:new Float32Array(small.width),wy:new Float32Array(small.height),f:.72+(.19+i*.24)% .61}));
     const grain=document.createElement('canvas');grain.width=grain.height=96;
     const ng=grain.getContext('2d'),noise=ng.createImageData(96,96);
     for(let j=0;j<noise.data.length;j+=4){
       const n=starHash01(j,71),b=n<.5?0:255;
       noise.data[j]=noise.data[j+1]=noise.data[j+2]=b;
       noise.data[j+3]=Math.abs(n-.5)*16;
     }
     ng.putImageData(noise,0,0);
     let dust;
     const rgbOf=s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16));
     const mix=(a,b,z)=>a.map((v,i)=>lerp(v,b[i],z));
     const rgb=a=>'rgb('+a.map(round).join(',')+')';
     function setPalette(){
       palette=colors.map(rgbOf);
       // A cyclic palette avoids a seam when a coloured patch passes the starting angle.
       for(let i=0;i<1024;i++){
         const j=i>>8,t=(i&255)/256,blend=.32*t+.68*ease(t);
         for(let c=0;c<3;c++)wheel[3*i+c]=lerp(palette[j][c],palette[(j+1)&3][c],blend);
       }
       const white=[255,255,255];
       ink.setAttribute('stroke',colorAt(last+1));
       light=[0,1,3,2,0].map((n,i)=>stamp('#'+mix(palette[n],white,i===0?.73:.42).map(c=>round(c).toString(16).padStart(2,'0')).join('')));
       lastView=-1;lastScene=fieldAt=-1;feedback();wake();
     }
     function gradient(right){
       if(tint===1&&fusion===0)return colors[3];
       if(gradientCache && gradientCache.view===view && gradientCache.right===right &&
         gradientCache.tint===tint && gradientCache.fusion===fusion)return gradientCache.paint;
       const k=clamp((view-Number(off))*2/max(1,last-Number(off)));
       const [lo,hi,mx,inf]=palette,front=rgbOf(colorAt(view));
       const middle=mix(mix(lo,hi,k),front,.56);
       const paint=g.createLinearGradient(0,0,max(1,right-R),0);
       gradientCache={view,right,tint,fusion,paint};
       if(!tint){
         paint.addColorStop(0,rgb(lo));paint.addColorStop(.53,rgb(middle));paint.addColorStop(1,colorAt(view));
         return paint;
       }
       const colorsAt=(t,c)=>{
         const normal=t<.53?mix(lo,middle,t/.53):mix(middle,front,(t-.53)/.47);
         paint.addColorStop(t,rgb(mix(normal,mix(inf,c,fusion),tint)));
       };
       colorsAt(0,lo);colorsAt(.30,hi);colorsAt(.62,mx);colorsAt(.96,inf);colorsAt(1,inf);
       return paint;
     }
     function texture(){
       const t=1.25*clock;
       for(let i=0;i<12;i++){
         const {p,wx,wy,f}=pigments[i],a=(i%2)*PI/2;
         const cx=p[3]+p[5]*sin(t*p[7]+a),cy=p[4]+p[6]*cos(t*p[8]-a),power=.7+.3*sin(f*clock+a);
         for(let u=0;u<100;u++)wx[u]=power*exp(-28.83*((u+.5)/100-cx)**2);
         for(let v=0;v<13;v++)wy[v]=exp(-12*(.4+.18*(1-(v+.5)/13)-cy)**2);
       }
       const rgb=pixels.data;
       for(let v=0,n=0;v<13;v++)for(let u=0;u<100;u++){
         let a=0,r=0,b=0,c=0;
         for(const dot of pigments){
           const f=dot.wx[u]*dot.wy[v];a+=f;r+=f*dot.p[0];c+=f*dot.p[1];b+=f*dot.p[2];
         }
         const lightness=clamp((.4*r+.5*c+.1*b)/(a*255));
         const tone=lightness>.46?255:0;
         rgb[n++]=tone;rgb[n++]=tone;rgb[n++]=tone;rgb[n++]=min(126,360*abs(lightness-.46));
       }
       bg.putImageData(pixels,0,0);
     }
     const wheel=new Float32Array(1024*3),unit=1024/tau;
     const paintLayer=document.createElement('canvas'),paintCtx=paintLayer.getContext('2d');
     const pw=paintLayer.width=176,ph=paintLayer.height=34;
     const colorFrame=paintCtx.createImageData(pw,ph);
     // Store the projected angle and falloff once per point, independent of the animation clock.
     function geometry(tilt){
       const grid=new Float32Array(pw*ph*4);
       for(let j=0,k=0;j<ph;j++)for(let i=0;i<pw;i++){
         const xx=2*(i+.5)/pw-1,yy=42*((j+.5)/ph-.5);
         const y=tilt?(yy+5*xx)/14.25:yy/13.8;
         const x=tilt?xx/(.92+.08*clamp((1+y)*.5)):xx;
         const r=sqrt(x*x+y*y),a=Math.atan2(y,x);
         const center=1-ease((r-.035)/(tilt?.57:.51));
         const rim=exp(-(((r-.86)/(tilt?.255:.41))**2));
         const depth=clamp(.5+.5*y);
         const twist=tilt?.39*(r-.85)+.06*sin(2*a):1.52*(r-.75)+.12*sin(2*a+r);
         grid[k++]=(a+twist)*unit;
         grid[k++]=center;
         grid[k++]=tilt?.55+.33*rim+.12*depth:.68+.22*rim;
         grid[k++]=tilt?rim*(.055+.172*depth):.045*rim;
       }
       return grid;
     }
     let natural,inclined;
     function orbitColor(width,amount){
       if(amount<=.001||width<=0)return;
       if(!natural){
         if(!orbitGeometry)orbitGeometry=[geometry(false),geometry(true)];
         [natural,inclined]=orbitGeometry;
       }
       const data=colorFrame.data,core=palette[3];
       const plainPhase=(.925*travel+.45*anticipation)*unit;
       const ringPhase=(1.135*travel+.65*anticipation)*unit;
       for(let i=0;i<data.length;i+=4){
         const p=3*((natural[i]-plainPhase)&1023),q=3*((inclined[i]-ringPhase)&1023);
         const middle=lerp(natural[i+1],inclined[i+1],ring);
         const shade=lerp(natural[i+2],inclined[i+2],ring);
         const glow=lerp(natural[i+3],inclined[i+3],ring);
         for(let c=0;c<3;c++){
           const hue=lerp(wheel[p+c],wheel[q+c],ring);
           data[i+c]=lerp(lerp(hue,core[c],middle)*shade,255,glow);
         }
         data[i+3]=255;
       }
       paintCtx.putImageData(colorFrame,0,0);
       g.globalAlpha=amount;
       g.drawImage(paintLayer,0,1,width,42);
       // Extend the final colour under the rounded corners of the handle.
       g.drawImage(paintLayer,pw-1,0,1,ph,width-.45,1,W-width+1,42);
       g.globalAlpha=1;
     }
     const dots=Array.from({length:29+levels.length},(_,i)=>{
       const tick=i>=29,n=tick?i-29:i,p=(n*.38196601125)%1,y=sin(n*75*rad);
       return {i,n,p,tick,angle:0,homeY:y*9.9,r:tick?1.68:1.32+.56*sin(3.2*tau*p),
         speed:rad*(tick?49+n*3:53+18*y),rx:tick?.82+.11*cos(104*n*rad):.72+.245*cos(n*251*rad),
         ry:1.48*(tick?8+1.6*sin(105*n*rad):8.4+2.8*y),jitter:.38*cos(p*tau*1.37),
         drift:rad*(26+7*sin(tau*p+.7156))};
     });
     function home(d){return d.tick?at(d.n):top*(1-((d.p+flow)%1))}
     function pairOrbits(){
       const angles=dots.map(d=>tau*(d.i+.25+.38*sin(d.p*tau))/dots.length).sort((a,b)=>cos(a)-cos(b));
       [...dots].sort((a,b)=>home(a)-home(b)).forEach((d,i)=>d.angle=angles[i]);plan=true;
     }
     function dotAt(px,py,r,alpha){
       if(alpha<.003||r<.1)return;
       g.globalAlpha=min(1,alpha);g.beginPath();g.arc(px,22+py,r,0,tau);g.fill();
     }
     // Radial stamps keep the luminous dust off the knob and avoid a blur filter per star.
     function stamp(color){
       const c=document.createElement('canvas');c.width=c.height=96;
       const ctx=c.getContext('2d'),r=ctx.createRadialGradient(48,48,0,48,48,48);
       r.addColorStop(0,color);r.addColorStop(.26,color+'a0');r.addColorStop(.57,color+'38');r.addColorStop(1,color+'00');
       ctx.fillStyle=r;ctx.fillRect(0,0,96,96);return c;
     }
     let light=[];
     function haze(id,x,y,w,h,a){
       if(a<.001||w<=0)return;
       const single=tint*(1-fusion);
       if(single<1){g.globalAlpha=min(1,a)*(1-single);g.drawImage(light[id],x-w,22+y-h,2*w,2*h)}
       if(single>0){g.globalAlpha=min(1,a)*single;g.drawImage(light[2],x-w,22+y-h,2*w,2*h)}
     }
     function sparkle(x,y,r,alpha){
       g.globalAlpha=clamp(alpha);g.beginPath();g.moveTo(x,22+y-r*2);
       for(let k=0;k<4;k++){
         const a=k*PI/2;
         g.quadraticCurveTo(x+.17*r*(cos(a)+sin(a)),22+y+.17*r*(sin(a)-cos(a)),x+1.6*r*cos(a),22+y+2*r*sin(a));
       }
       g.fill();
     }
     // Sample a continuous field across the entire rail. Changing effort reveals
     // more of the same moving gas, without rescaling the visible part.
     const gas=document.createElement('canvas'),pg=gas.getContext('2d');
     const gw=gas.width=136,gh=gas.height=24,field=pg.createImageData(gw,gh);
     // Cache screen-space polar geometry only for the soft fog, never downsample stars.
     let fogGrid=null,geometryWidth=0;
     function fogGeometry(){
       if(geometryWidth===W && fogGrid)return fogGrid;
       geometryWidth=W;
       const grid=fogGrid=new Float32Array(gw*gh*10),scale=W/(end-R);
       for(let j=0,q=0;j<gh;j++)for(let n=0;n<gw;n++){
         const u=(n+.5)/gw*scale,v=(j+.5)/gh-.5,xx=2.06*(u-.5),yy=2.02*v+.195*xx;
         const r2=xx*xx+yy*yy,r=sqrt(r2);
         grid[q++]=u;grid[q++]=v*.23*3.65;grid[q++]=xx;grid[q++]=yy;
         grid[q++]=r;grid[q++]=1/(1+3.9*r2);grid[q++]=exp(-8.5*r2);
         grid[q++]=1-ease((r-.58)/.62);grid[q++]=1-ease((r-.04)/.37);
         grid[q++]=Math.atan2(yy,xx)+.84*(r-.56);
       }
       return grid;
     }
     let mistPhase=0;
     let cloudTime=1.3,turn=0,curl=0,pressure=0,fieldAt=-1,wind=0;
     let high=0,peak=0;
     const powerAt=p=>.21*ease(p*3)+.33*ease((p-.35)*3.2)+.34*ease((p-.69)*3.23);
     const cells=Float32Array.from({length:4096},(_,i)=>{
       const h=sin(i*32.193+7.05)*13687.31;return h-Math.floor(h);
     });
     function noise2(x,y){
       const a=Math.floor(x),b=Math.floor(y),i=a&63,j=(a+1)&63,u=(b&63)*64,v=((b+1)&63)*64;
       const s=ease(x-a),t=ease(y-b);
       return lerp(lerp(cells[u+i],cells[u+j],s),lerp(cells[v+i],cells[v+j],s),t);
     }
     function vapor(){
       const t=cloudTime,buf=field.data,grid=fogGeometry();
       const gatherFog=ease(curl),drift=.055*sin(.63*t),sway=.26*sin(t*.56);
       const twist=curl*(4.85+.24*sin(t*.8)),dye=mode===3?0:tint*fusion;
       for(let q=0,i=0;q<grid.length;){
         const u=grid[q++],flatY=grid[q++],xx=grid[q++],yy=grid[q++];
         const radius=grid[q++],spin=twist*grid[q++],nucleus=grid[q++];
         const falloff=grid[q++],core=grid[q++],polar=grid[q++];
         const a=cos(spin),b=sin(spin);
         const h=xx*a+yy*b,k=yy*a-xx*b;
         const sx=lerp((u-.5)*4.6,h*1.58,curl)+7.2+t*.19;
         const sy=lerp(flatY,k*1.12,curl)+1.24;
         const mass=noise2(sx,sy+sway)-.5;
         const swell=noise2(sx*1.6-t*.40+.44*mass,sy*1.72+t*.14)-.5;
         const soft=noise2(sx*3.25+.55*swell,sy*3.31-.22*t)-.5;
         const fog=ease(.51+.78*mass+.46*swell+.17*soft);
         const angle=mistPhase+drift+.33*swell+.18*mass;
         const armX=h*cos(angle)+k*sin(angle),armY=k*cos(angle)-h*sin(angle);
         const hazeWidth=.29+.16*radius+.11*mass;
         const arms=exp(-(armY*armY)/(hazeWidth*hazeWidth))*falloff;
         const density=lerp(.14+.86*fog,.075+.43*fog+arms*(.51+.2*mass)+.24*nucleus,gatherFog);
         const warm=dye===1?0:lerp(ease(.49+.32*sin(8*u-.46*t)+.42*swell+.22*peak),
           ease(.5+.94*armX+.25*swell),gatherFog);
         const opacity=clamp(density*(.42+.48*pressure)*opt.vapor);
         const brightness=.36+.14*fog+.22*gatherFog*nucleus-.16*tint*fusion;
         if(tint===1&&fusion===0){
           for(let ch=0;ch<3;ch++)buf[i++]=lerp(palette[3][ch],255,brightness);
           buf[i++]=255*opacity;
           continue;
         }
         // The same warped coordinates form the two arms and carry their pigments.
         const ribbon=dye>0?3*(((polar-spin-angle+.23*mass)*unit+32)&1023):0;
         const filaments=clamp(opt.vapor*(.09+.43*arms+.25*fog+.16*nucleus));
         const illumination=.44+.16*fog+.32*filaments;
         const luminous=clamp(.24*filaments*filaments+.12*nucleus+.09*arms*fog);
         for(let ch=0;ch<3;ch++){
           const hue=lerp(wheel[ribbon+ch],palette[3][ch],core);
           const dyed=lerp(hue*illumination,255,luminous);
           if(dye===1){buf[i++]=dyed;continue}
           const normal=lerp(palette[0][ch],palette[1][ch],warm*high);
           const vaporColor=lerp(normal,palette[2][ch],peak*ease((u-.24)/.53)*.82);
           const base=lerp(vaporColor,palette[3][ch],gatherFog*.57);
           const mistColor=lerp(lerp(base,palette[3][ch],tint),255,brightness);
           buf[i++]=lerp(mistColor,dyed,dye);
         }
         buf[i++]=255*lerp(opacity,1,dye);
       }
       pg.putImageData(field,0,0);
     }
     const mist=Array.from({length:86},(_,i)=>({
       seed:cells[5*i],depth:cells[5*i+1],y:(cells[5*i+2]-.5)*34,
       radius:.42+.55*cells[5*i+3],phase:tau*cells[5*i+4]
     }));
     function nebula(now,weight){
       const width=end-R,t=cloudTime;
       if(now-fieldAt>=(curl>.01?10:24)||fieldAt<0||reduced.matches){vapor();fieldAt=now}
       g.save();
       // Only the particle centers stop at the knob. Fog extends under both rounded corners.
       g.globalAlpha=weight;g.drawImage(gas,0,1,W,42);
       g.globalCompositeOperation='lighter';
       const glow=weight*opt.vapor*(.042+.095*pressure)*(1-.76*tint*fusion);
       haze(4,width*(.147+.078*sin(.67*t)),12*cos(.73*t),width*.32,41,glow);
       haze(2,width*(.7+.16*cos(.48*t)),16*sin(.63*t),width*.36,48,glow);
       haze(1,width*.50,0,width*.45,38,glow*curl);
       haze(2,width*.50,0,width*.165,11,.17*curl*weight);
       if(tint*fusion>.001){
         const phase=mistPhase+.055*sin(.63*t)+(4.85+.24*sin(t*.8))/(1+3.9*.55*.55);
         for(let j=0;j<2;j++){
           const theta=phase+PI*j;
           haze(j?3:4,width*(.5+.27*cos(theta)),11.5*sin(theta)-2.25*cos(theta),
                width*.19,11,.19*weight*tint*fusion*opt.vapor);
         }
       }
       for(const d of mist){
         const strength=ease((pressure-d.depth+.12)*3.6);
         if(strength<.001)continue;
         const u=1-((d.seed+wind*(.6+d.depth))%1);
         const w=.12+.84*d.depth;
         const spiral=mistPhase+4.85/(1+3.9*w*w)+(d.phase>PI?PI:0)+.45*sin(d.phase*3+turn);
         const a=d.depth<.62?spiral:d.phase+turn*(1.3-.61*d.depth);
         const px=width*lerp(u,.5+.48*w*cos(a),curl);
         const py=lerp(d.y+2*sin(t+d.phase),18*w*sin(a)-3.7*w*cos(a),curl);
         const opacity=weight*strength*(.39+.18*sin(d.phase+1.28*t))*ease(13*min(u,1-u));
         g.fillStyle='#ecebff';dotAt(px,py,d.radius*opt.size,opacity);
         if(curl>.005)haze(d.depth>.45?1:2,px,py,17,10,opacity*.09*curl);
       }
       g.restore();
     }
     function ringPoint(i,angle,width,weight,radius){
       const near=(sin(angle)+1)/2;
       const depth=.86+.14*near;
       const xx=width*.5*(1+radius*depth*cos(angle)),yy=radius*(14.2*sin(angle)-5*cos(angle));
       const alpha=weight*(.27+.67*near);
       const size=opt.size*(.62+1.12*near)*(.86+.18*cos(i*1.2));
       if(near>.53)haze(0,xx,yy,4*size,3*size,.28*alpha);
       starAt(xx,yy,size,alpha*twinkle(i));
     }
     function starAt(px,py,r,a){
       if(a<.006||r<.1)return;
       if(opt.shape==='dot'){dotAt(px,py,r,a);return}
       if(opt.shape==='spark'){sparkle(px,py,r*1.64,a);return}
       g.globalAlpha=clamp(a);
       if(opt.shape==='diamond'){
         const y=22+py;
         g.beginPath();g.moveTo(px,y-2*r);g.lineTo(px+r*1.5,y);
         g.lineTo(px,y+2*r);g.lineTo(px-r*1.5,y);g.closePath();g.fill();return;
       }
       g.font=round(max(7,6.3*r+2))+'px "Segoe UI Symbol",sans-serif';
       g.textAlign='center';g.textBaseline='middle';g.fillText(opt.glyph,px,22+py);
     }
     function twinkle(i){
       return opt.blink?.18+1.12*pow(.5+.5*sin(clock*(3.3+cells[i]*3)+i*4.27),1.6):1;
     }
     function extras(width){
       if(width<5)return;
       const orbit=mode===3?0:gather;
       if(opt.far){
         for(let i=0;i<32;i++){
           const j=6*i,angle=cells[j]*tau+starTime*2.55;
           const u=1-((cells[j]+starTime*(.34+.25*cells[j+2]))%1);
           const px=width*lerp(u,.5+.48*cos(angle),orbit);
           const py=lerp(33*(cells[j+1]-.5),15*sin(angle)-3*cos(angle),orbit);
           dotAt(px,py,.45+.51*cells[j+3],(.42+.34*cells[j+4])*twinkle(i+54)*ease(min(px,width-px)/7));
         }
       }
       if(reduced.matches)return;
       if(opt.meteor){
         const age=(clock-meteorAt)%3.2;
         if(age<.8){
           const p=age/.8,alpha=ease(p*6)*ease((1-p)*5);
           for(let i=14;i>=0;i--){
             const t=p-i*.016,a=t*3.4-1.45;
             const px=width*lerp(.99-t,.5+.46*cos(a+1.2),orbit);
             const py=lerp(-14+28*t,16*sin(a+1.2),orbit);
             const s=alpha*(1-i/15)**2*ease((width-px)/6);
             if(!i){haze(0,px,py,10,7,s*.76);sparkle(px,py,2.3,s)}
             else dotAt(px,py,1.35-i*.063,s*.71);
           }
         }
       }
       const b=(clock-burstAt)/.84;
       if(opt.burst&&b>=0&&b<1){
         const q=1-(1-b)**3,f=ease(b*12)*(1-b*b);
         haze(0,width-10,0,52,28,.63*f*(1-b));
         for(let i=0;i<23;i++){
           const px=width-q*(9+90*cells[i*5+1]),py=(cells[i*5+2]-.5)*q*39;
           if(i%5===0)sparkle(px,py,(1.75+cells[5*i])*(1-.3*b),f);
           else dotAt(px,py,.5+cells[5*i],f);
         }
       }
     }
     // Preserve the chosen endpoint after shading the rail, before drawing sparks.
     let edgeCache=null;
     function paintEdge(right){
       const extent=right-R;
       if(extent<1||(!view&&!active()))return;
       const color=colorAt(active()?last+1:view);
       if(!edgeCache||edgeCache.color!==color||edgeCache.extent!==extent){
         const end=max(.25,extent-12),start=max(0,end-min(48,extent*.55));
         const fade=g.createLinearGradient(start,0,end,0);
         fade.addColorStop(0,color+'00');fade.addColorStop(.28,color+'26');
         fade.addColorStop(.74,color+'d7');fade.addColorStop(1,color);
         edgeCache={color,extent,fade,start};
       }
       g.globalAlpha=1;g.fillStyle=edgeCache.fade;g.fillRect(edgeCache.start,1,right-edgeCache.start,42);
     }
     function scene(now){
       g.clearRect(0,0,W,44);
       const right=clamp(x, W),clear=max(0,x-R*(1.12+max(0,impact(now))));
       if(right>R+.1){
         g.save();g.beginPath();g.roundRect(0,1,W,42,15);g.clip();g.beginPath();g.rect(0,0,right,44);g.clip();
         const orbit=mode===3?0:tint*fusion;
         if(orbit<1||cloud===1){g.fillStyle=orbit===1?colors[3]:gradient(right);g.fillRect(0,1,right,42)}
         if(cloud<1)orbitColor(clear,orbit);
         g.fillStyle='#0d0a19';g.globalAlpha=.11+.13*ring*gather+.14*cloud+.20*curl*cloud;
         g.fillRect(0,1,right,42);
         if(lit>.001&&cloud<.999&&mode!==3){
           if(now-lastScene>=15||lastScene<0||reduced.matches){texture();lastScene=now}
           g.globalAlpha=lit*(1-cloud)*(1-.59*orbit);g.drawImage(small,0,1,W,42);
           if(ring>.001){
             const a=1.135*travel+.65*anticipation-1.57;
             haze(4,clear*lerp(.74,.5+.41*cos(a),orbit),lerp(9,12.5*sin(a)-4*cos(a),orbit),clear*.44,23,lit*ring*.22);
           }
         }
         if(cloud>.001&&pressure>.001){
           nebula(now,cloud);
         }
         g.globalAlpha=.7;g.fillStyle=dust;g.fillRect(0,1,right,42);
         paintEdge(right);
         g.fillStyle='#fff';
         extras(clear);
         if(mode!==3&&ring*gather>.001){
           for(let i=0;i<19;i++)ringPoint(i,i*tau/19+travel*1.17+anticipation*.75,clear,gather*ring,.73+.023*cos(i*1.07));
         }
         for(const d of dots){
           const phi=tau*d.p,wiggle=phi+clock*tau/3;
           const blend=mode===3?0:gather+d.jitter*gather*(1-gather);
           const a=d.angle+anticipation*d.drift+travel*d.speed;
           let px=home(d),py=d.homeY,r=d.r,alpha;
           if(d.tick){
             if(opt.ticks==='hide')continue;
             py=0;r=2.35*(1+.61*marks[d.n]*opt.hover);
             g.fillStyle=opt.ticks==='dim'?railColor:'#fff';
             dotAt(px,py,r,.89*(1-blend)*ease((clear-px)/9));g.fillStyle='#fff';continue;
           }
           if(mode===3){
             px=(end-R)*(1-((d.p+starTime*(.68+.64*cells[d.i]))%1));
             py=(cells[13+d.i]-.5)*31;
           }
           alpha=clamp((15+4*peak+4*gather)*opt.density-d.i)*(.74+.11*sin(phi+clock*2.46));
           const b=d.angle+anticipation*.58+travel*(1.11+.048*cos(d.i*5));
           const near=.5+.5*sin(b);
           const plane=.96+.018*cos(2*phi);
           const galaxyRadius=.23+.73*((d.i*.618+.06)%1);
           const c=d.angle+anticipation*d.drift+travel*(1.46-.69*galaxyRadius);
           const ax=d.rx*cos(a),ay=d.ry*sin(a);
           const bx=plane*(.84+.16*near)*cos(b),by=plane*(14.25*sin(b)-5*cos(b));
           const cx=galaxyRadius*cos(c),cy=galaxyRadius*(14*sin(c)-4*cos(c));
           px=lerp(px,clear*.5*(1+ax+ring*(bx-ax)+cloud*(cx-ax)),blend);
           py=lerp(py,ay+ring*(by-ay)+cloud*(cy-ay),blend);
           r*=lerp(1,opt.size,d.tick?lit:1);
           r*=1+ring*blend*((.6+near*1.56)/d.r-1)+cloud*blend*(.23*cos(phi*3)-.1);
           alpha*=lerp(1,.48+.78*near,ring*blend)*twinkle(d.i);
           if(mode===3&&gather>.01)alpha*=1-.19*gather;
           const wave=clamp(1-abs(age-.31*(1-px/W)-.055)/.093);
           px-=wave*5.85;r*=1+.38*wave;alpha=min(1,alpha+wave*.29);
           alpha*=ease((clear-px-r-1)/10)*ease(px/7.5)*ease((18.75-abs(py)-.55*r)/1.5);
           if(ring*blend>.001||cloud*blend>.001)haze(cloud>.5?d.i%2+1:0,px,py,r*4,r*3.6,alpha*blend*(ring*.46*near+cloud*.52));
           starAt(px,py,r,alpha);
         }
         g.restore();
       }
       g.fillStyle=railColor;
       for(let i=0;i<=last;i++)if(at(i)>x+R-1)dotAt(at(i),0,2.4*(1+.68*marks[i]*opt.hover),1);
       g.globalAlpha=1;
     }
     function pulse(t,period,damping){
       if(t<=0)return 0;
       const z=t*tau/period,k=sqrt(1-damping*damping);
       return 1-exp(-damping*z)*(cos(k*z)+damping*sin(k*z)/k);
     }
     function impact(now){
       if(hit<0||now-hit>510||reduced.matches)return 0;
       const t=now-hit;return .245*(pulse(t,218,.52)-pulse(t-81,218,.52));
     }
     // The two rounded shapes share a smooth contour only while they are close.
     function silhouette(cx,a,b){
       const gap=abs(end-cx),k=16*ease(gap/45),left=min(cx-a,end-b),right=max(cx+a,end+b);
       const path=new Path2D();
       const lobe=(c,r)=>{
         path.moveTo(c+r,0);
         const h=.55228475*r;
         path.bezierCurveTo(c+r,h,c+h,r,c,r);path.bezierCurveTo(c-h,r,c-r,h,c-r,0);
         path.bezierCurveTo(c-r,-h,c-h,-r,c,-r);path.bezierCurveTo(c+h,-r,c+r,-h,c+r,0);path.closePath();
       };
       if(gap>a+b+12){lobe(cx,a);lobe(end,b);return path}
       if(gap<.15){lobe(end,max(a,b));return path}
       const count=Math.ceil((right-left)*2.4),rows=[];
       function close(){if(!rows.length)return;path.moveTo(rows[0][0],0);for(const [z,h] of rows)path.lineTo(z,-h);
         for(let i=rows.length-1;i>=0;i--)path.lineTo(rows[i][0],rows[i][1]);path.closePath();rows.length=0}
       const aa=1/(2*a),bb=1/(2*b);
       for(let i=0;i<=count;i++){
         const z=lerp(left,right,i/count),u=(z-cx)**2-a*a,v=(z-end)**2-b*b;
         const inside=h=>{const l=(u+h*h)*aa,r=(v+h*h)*bb;
           return min(l,r)<max(0,k-abs(r-l))**2/(4*k)};
         if(!inside(0)){close();continue}
         let lo=0,hi=34;
         for(let j=0;j<10;j++){const mid=(lo+hi)/2;if(inside(mid))lo=mid;else hi=mid}
         rows.push([z,lo]);
       }
       close();return path;
     }
     function handle(now){
       const dist=abs(x-end),hitSize=impact(now),pull=clamp((x-top)/6)*(1-tint)*clamp(dist/30);
       const a=R*(1+.12*pull+hitSize+.09*headScale*opt.hover*(enabled?0:1));
       const b=R*(1-.095*pull*ease((interval-dist-5)/12)*(enabled?0:1)+hitSize+.065*buttonScale*opt.hover);
       if(x===handleX && abs(a-handleA)<.005 && abs(b-handleB)<.005)return;
       handleX=x;handleA=a;handleB=b;
       kn.clearRect(-12,-34,W+24,68);
       kn.fillStyle='#fff';kn.shadowColor='rgba(15,5,40,.29)';kn.shadowBlur=4*dpr;kn.shadowOffsetY=1.3*dpr;
       kn.fill(silhouette(x,a,b));
     }
     function to(z,mode='settle'){
       dest=z;
       if(mode==='follow'||reduced.matches||abs(z-x)<.01){x=z;spring=null}
       else spring={from:x,time:performance.now(),mode};
       wake();
     }
     function activate(now){
       hit=now;age=0;
       if(!plan)pairOrbits();
       to(end,'snap');
     }
     function frame(now){
       raf=0;
       if(disposed||!W||!onscreen||document.hidden||!pad.isConnected)return;
       const ms=prev?clamp(now-prev,50):16.67,dt=reduced.matches?0:ms/1000;
       prev=now;
       if(spring){
         const t=max(0,now-spring.time),snap=spring.mode==='snap';
         const full=opt.feel==='full',duration=opt.feel==='fast'?92:full?280:205;
         const mix=snap?pulse(t,177,.7):full?pulse(t,182,.77):1-(1-clamp(t/duration))**3.6;
         x=lerp(spring.from,dest,mix);
         if(t>=(snap?300:duration)||reduced.matches){x=dest;spring=null}
       }
       const lock=active(),shine=lock||view===last||over>0;
       const rise=lock?1:0;
       tint+=Math.sign(rise-tint)*min(abs(rise-tint),ms/140);
       const blendTarget=Number(opt.blend);
       fusion=reduced.matches||!tint?blendTarget:smooth(fusion,blendTarget,ms,54);
       lit+=Math.sign(Number(shine)-lit)*min(abs(Number(shine)-lit),ms/140);
       const touching=clamp((x-top-4.6)/19.36);
       const target=lock ? 1 : over>0 ? .42*touching : 0;
       if(target>0&&!plan)pairOrbits();
       if(target>0)gather=smooth(gather,target,ms,90);else gather=max(0,pow(gather,.25)-ms/280)**4;
       const hoverTarget=Number(!down&&abs(hover-x)<R),buttonTarget=Number(!down&&abs(hover-end)<R+1);
       const ringTarget=Number(mode===1),cloudTarget=Number(mode===2);
       ring=reduced.matches?ringTarget:smooth(ring,ringTarget,ms,80);
       cloud=reduced.matches?cloudTarget:smooth(cloud,cloudTarget,ms,80);
       buttonScale=reduced.matches?buttonTarget:smooth(buttonScale,buttonTarget,ms,45);
       let marksMoving=false;
       for(let i=0;i<=last;i++){
         const near=Number(!down&&!enabled&&abs(hover-at(i))<15);
         marks[i]=reduced.matches?near:smooth(marks[i],near,ms,42);
         marksMoving||=near!==marks[i];
       }
       headScale=smooth(headScale,hoverTarget,ms,45);
       if(reduced.matches){gather=target;tint=rise;lit=Number(shine);headScale=hoverTarget;age=2}
       clock+=dt;
       const extension=clamp((x-R)/(top-R));
       const levelFog=clamp(powerAt(extension)+.12*gather);
       pressure=reduced.matches?levelFog:smooth(pressure,levelFog,ms,63);
       high=ease((pressure-.22)/.32);
       peak=ease((pressure-.55)/.32);
       curl=reduced.matches?gather:smooth(curl,gather,ms,gather>curl?108:157);
       const gasStep=dt*opt.drift;
       cloudTime+=gasStep*(.33+.29*high+.3*peak);
       wind+=gasStep*(.012+.027*high+.042*peak);
       turn+=gasStep*(.12+.82*curl)*(.6+.4*opt.speed);
       mistPhase+=gasStep*curl*(.36+.25*opt.speed);
       starTime+=dt*(.04+.064*high+.08*peak+.12*gather)*opt.speed*.5;
       if(!gather&&!target){plan=false;anticipation=travel=0;flow=(flow+dt*lerp(.05+.056*high+.044*peak,.025+.049*high+.065*peak,cloud)*opt.speed*.5)%1}
       else if(lock){age=min(2,age+dt*.82);travel+=dt*.82*opt.speed*(1-.35*clamp((age-.62)/.44))}
       else if(over>0)anticipation+=dt;
       feedback();
       // Use whole refresh intervals for idle particles. Track motion at native refresh.
       if(ms>0 && ms<24)frameSpacing=lerp(frameSpacing,ms,.1);
       const stride=max(1,round(12/frameSpacing));
       if(++skipped>=stride||spring||x!==lastX||dirty||reduced.matches||marksMoving||hit>=0&&now-hit<550){
         scene(now);skipped=0;lastX=x;dirty=false;
       }
       handle(now);
       if(spring||!reduced.matches&&(extension>.001||lit>0||gather>0||marksMoving||headScale!==hoverTarget||buttonScale!==buttonTarget||ring!==ringTarget||cloud!==cloudTarget||hit>=0&&now-hit<550))wake();
     }
     function wake(){
       if(W&&!raf&&onscreen&&!disposed&&!document.hidden)raf=requestAnimationFrame(frame);
     }
     function updateVisibility(){
       if(!onscreen||disposed||document.hidden){cancelAnimationFrame(raf);raf=0;prev=0;finish(false)}
       else wake();
     }
     // The extra position is local. Preserve the last committed manual
     // index when crossing it, including moves that go back and forth.
     function choose(i,wheel=false){
       const entering=i===last+1;
       over=0;hover=-100;
       if(!entering)selected=i;
       view=selected;
       if(entering&&!enabled)activate(performance.now());
       enabled=entering;
       if(!enabled){hit=-1;to(pos())}
       feedback(true);
       api.commit(selected,enabled,wheel);
     }
     function toggle(){choose(enabled?selected:last+1)}
     function previewAt(local,previous){
       const next=atPersistentStop(local,top,end,previous);
       over=max(0,local-top);
       if(next){
         if(!enabled)activate(performance.now());
       }else{
         hit=-1;
         view=detent(local);
         if(opt.feel==='fast'||opt.feel==='smooth'||last===0){
           if(dest!==at(view))to(at(view));
         }else to(max(R,min(top,local)),'follow');
       }
       enabled=next;
       feedback();wake();
     }
     function drag(e){
       const d=down;if(!d||d.id!==e.pointerId)return;
       const dx=(e.clientX-d.client)/d.zoom;
       if(abs(dx)>3)d.moved=true;
       if(d.moved)previewAt(d.origin+dx,enabled);
     }
     listen(pad,'pointerdown',e=>{
       if(locked||!W||down||!e.isPrimary||e.button!==0)return;
       e.preventDefault();hover=-100;
       const box=pad.getBoundingClientRect(),zoom=box.width/W,local=(e.clientX-box.left)/zoom;
       const button=infinity.contains(e.target),el=button?infinity:range;
       api.start();
       down={id:e.pointerId,client:e.clientX,el,zoom,button,on:enabled,origin:local,moved:false};
       try{el.setPointerCapture(e.pointerId)}catch{down=null;return}
       demo.setAttribute('data-grab','');
       if(!button)previewAt(local,null);
       else feedback();
     });
     listen(pad,'pointermove',e=>{
       if(down)drag(e);
       else if(e.pointerType==='mouse'){const rect=pad.getBoundingClientRect();hover=(e.clientX-rect.left)*W/rect.width;wake()}
     });
     listen(pad,'pointerleave',()=>{hover=-100;wake()});
     function finish(commit){
       const d=down;if(!d)return;
       down=null;demo.removeAttribute('data-grab');hover=-100;over=0;
       if(d.el.hasPointerCapture(d.id))d.el.releasePointerCapture(d.id);
       if(!commit){enabled=d.on;view=selected;hit=-1;to(pos());feedback(true);return}
       if(d.button&&!d.moved){toggle();return}
       choose(enabled?last+1:view);
     }
     listen(pad,'pointerup',e=>{if(down?.id===e.pointerId){drag(e);finish(true)}});
     for(const name of ['pointercancel','lostpointercapture'])listen(pad,name,e=>{if(down?.id===e.pointerId)finish(false)});
     listen(infinity,'click',e=>{if(!locked&&!down&&e.detail===0&&!e.pointerType)toggle()});
     listen(infinity,'keydown',e=>{
       const index=enabled?last+1:selected;
       let next;
       if(e.key==='ArrowLeft'||e.key==='ArrowDown')next=max(0,index-1);
       else if(e.key==='ArrowRight'||e.key==='ArrowUp')next=min(last+1,index+1);
       else if(e.key==='Home')next=0;
       else if(e.key==='End')next=last+1;
       else if(e.key!=='Enter'&&e.key!==' ')return;
       e.preventDefault();e.stopPropagation();
       if(locked||down)return;
       if(next!==undefined)choose(next);
       else if(!e.repeat)toggle();
     });
     listen(range,'input',()=>{
       if(!locked&&!down)choose(+range.value);
       else range.value=String(enabled?last+1:selected);
     });
     listen(pad,'wheel',e=>{
       if(!settings.wheelTrack||locked||down||!pad.isConnected)return;
       const step=wheelStep(e,gesture,nowMs());if(!step)return;
       const next=(enabled?last+1:selected)+step;
       if(next>=0&&next<=last+1)choose(next,true);
     },{passive:false});
     listen(window,'blur',()=>finish(false));
     listen(window,'keydown',e=>{if(e.key==='Escape')finish(false)});
     listen(document,'visibilitychange',updateVisibility);
     function measure(){
       const size=pad.clientWidth*unitScale;if(!size||W===size||disposed)return;
       finish(false);W=size;end=W-22;top=end-interval;step=(top-R)/max(1,last);
       dpr=min((devicePixelRatio||1)/unitScale,2);
       stars.width=round(W*dpr);stars.height=round(44*dpr);g.setTransform(dpr,0,0,dpr,0,0);
       glass.width=round((W+24)*dpr);glass.height=round(68*dpr);kn.setTransform(dpr,0,0,dpr,12*dpr,34*dpr);
       railColor=document.body.hasAttribute('data-ds-dark-theme')?'#787884':'#999ba9';dust=g.createPattern(grain,'repeat');
       handleX=-1;lastScene=fieldAt=-1;spring=null;x=dest=pos();dirty=true;wake();
     }
     function configure(s){
       settings=s;
       Object.assign(opt,{motion:s.playMotion,speed:s.orbitSpeed,
         drift:s.cloudDrift,vapor:s.cloudDensity,hover:s.hoverScale,size:s.starSize,density:s.starDensity,
         shape:s.particleShape,glyph:s.particleGlyph,feel:s.motion,burst:s.effectBurst,far:s.effectDepth,
         meteor:s.effectMeteor,blink:s.effectTwinkle,blend:s.mixStages,
         ticks:({hidden:'hide',dim:'dim',highlight:'lit'})[s.reachedTicks]});
       mode=['native','ring','cloud','classic'].indexOf(s.particleStyle);
       const next=[s.startColor,s.midColor,s.endColor,s.persistentColor];
       if(next.some((c,i)=>c!==colors[i])){
         stops=levels.map((_,i)=>studioColor(levels,i,s));
         colors=next;gradientCache=null;setPalette()
       }
       fieldAt=-1;dirty=true;wake();
     }
     function sync(s,i,active,lock,pending){
       // Native disabled on a focused element makes DSH close its menu.
       // The range stays interactive at ∞, just as at a manual detent.
       locked=lock;
       range.setAttribute('aria-disabled',String(locked));
       infinity.setAttribute('aria-disabled',String(locked));
       if(locked&&down)finish(false);
       if(settings!==s)configure(s);
       if(down||pending)return;
       if(i!==selected||enabled!==active){
         selected=view=i;enabled=active;to(pos());feedback(true)
       }
     }
     configure(settings);
     enabled=on;ring=Number(mode===1);cloud=Number(mode===2);fusion=Number(opt.blend);
     pressure=on?1:powerAt(last?index/last:1);curl=tint=gather=Number(on);lit=Number(on||index===last);
     measure();feedback(true);
     const ro=new ResizeObserver(measure);ro.observe(pad);
     const io=new IntersectionObserver(([entry])=>{onscreen=entry.isIntersecting;updateVisibility()});
     io.observe(pad);
     return {sync,dragging:()=>!!down,refresh:()=>feedback(true),dispose(){
       disposed=true;events.abort();ro.disconnect();io.disconnect();cancelAnimationFrame(raf);down=null;pad.replaceChildren();
     }};
    }

    function CodexEffortSlider(props) {
      var sessionId = typeof props.sessionId === "string" && props.sessionId.length > 0 ? props.sessionId : null;
      var locked = props.locked === true;
      var ctx = props.__ctx;

      /* ⚠️⚠️ 本插件的三种动画**完全不受系统「减少动态效果」影响**（用户明确要求）。
         所以：reducedMotion 恒为 false —— 作者原本的"减少动态 → jumpTo"分支全部成为死代码；
         动画强度只由设置里的 motion 决定（quick = 简洁 / full = 完整 / fast = 快速·Codex 手感）。 */
      /* ⚠️⚠️ 唯一实例守卫 —— 实测这个插件会被**加载两次**（两份模块、两个滑条组件），
         两份引擎的 draft 会渲染进官方同一行、互相打架 → 视觉上"松手乱跳"，
         而且只在**重启**后出现（热重载时只有一份，所以手感正常）。
         只允许第一份活着的实例渲染；其余返回 null。
         ⚠️ Hooks 顺序：判定只做一次且永不改变（__cesDecided），所以每个实例的 Hook 数量恒定。 */
      var __slotWin = (typeof window !== "undefined") ? window : null;
      if (!__cesDecided && __slotWin) {
        __cesDecided = true;
        if (__slotWin.__cesActiveSliderOwner == null) {
          __slotWin.__cesActiveSliderOwner = __cesOwnerToken;
          __cesIsOwner = true;
        }
      } else if (!__slotWin) {
        __cesDecided = true;
        __cesIsOwner = true;
      }
      if (__cesIsOwner) {
        // 只有 owner 会调用这个 effect（非 owner 在下面直接 return null，不调用任何 Hook）
        React.useEffect(function () {
          return function () {
            if (typeof window !== "undefined" && window.__cesActiveSliderOwner === __cesOwnerToken) {
              window.__cesActiveSliderOwner = null;   // 释放，让后来的一份还能接管
            }
          };
        }, []);
      } else {
        return null;
      }

      /** 本组件实例的编号（诊断）。 */
      var instanceRef = React.useRef(null);
      if (instanceRef.current === null) instanceRef.current = ++__cesInstanceSeq;
      var __cesInstanceId = instanceRef.current;
      /** 只用于观感（星尘放缓 / 提示文案 / data-motion），取值来自设置。 */
      var settings = readSettings();
      var palette = React.useMemo(function () { return paletteFor(settings); },
        [settings.startColor, settings.midColor, settings.endColor, settings.customPalette]);
      var effectiveReducedMotion = settings.motion === "quick";

      var settingsTick = React.useState(0);
      React.useEffect(function () {
        installSettingsUi();
        var bump = function () { settingsTick[1](function (n) { return n + 1; }); };
        if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
          window.addEventListener(settingsEventName(), bump);
        }
        return function () {
          if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
            window.removeEventListener(settingsEventName(), bump);
          }
        };
      }, []);

      /** 拖动安全网用的按键状态（pointerup 只挂在轨道上，轨道外松开时会丢事件）。 */
      var buttonDownRef = React.useRef(false);
      var activePointerRef = React.useRef(null);
      var infinityPressRef = React.useRef(null);
      var autoDragStartRef = React.useRef(null);
      /** 当前渲染下的"已生效档位"百分比（循环闭包要读最新值，不能用闭包变量）。 */
      var effectivePctRef = React.useRef(0);
      /** 吸附完成后为等提交追上而多持有显示的帧数（兜底上限）。 */
      var holdFramesRef = React.useRef(0);
      /** 上一次"已写回宿主"的档位下标：拖动时只在**跨过档位边界**的那一刻写一次。 */
      var previewIdRef = React.useRef(null);
      /** 官方那一行的「值元素」（"Max"/"高"）✓ —— 拖动中命令式改它，避免写 store 引发整树重渲染 ✓ */
      var visualRef = React.useRef(null);
      var partsRef = React.useRef(null);
      var dragRectRef = React.useRef(null);
      /** 松手提交重试的代次：每次按下拖动就 +1，旧重试立即作废（绝不能覆盖新操作）。 */
      var releaseGenRef = React.useRef(0);
      /** 最近一次**有效**档位下标：档位列表暂时为空时的显示兜底（绝不用 0）。 */
      var lastValidIndexRef = React.useRef(0);
      /** 本次渲染解析出的档位列表：`endDrag` 这类"长寿闭包"必须读 ref，不能读闭包变量。 */
      var levelsRef = React.useRef([]);
      /**
       * 最新一版的 `endDrag`。
       * 窗口级 pointerup 安全网只在**挂载时**绑定一次；如果它直接调用闭包里的 `endDrag`，
       * 用的就永远是**首次渲染**的那份闭包 —— 而首渲染时 `levelCount` 还是 0 ✗，
       * 于是每次松手都走 `release-abort` → 不写回 → 显示交还旧档位 = 用户说的"点一下顿一下"。
       * 诊断证据：`{"k":"endDrag-enter","inst":1,…}` 后面紧跟 `release-abort levelCount=0`。
       */
      var endDragRef = React.useRef(null);
      /** 快速动画的"当前停在第几格"（-1 = 还没对齐过）。 */
      var detentIndexRef = React.useRef(-1);
      React.useEffect(function () {
        if (typeof window === "undefined" || typeof window.addEventListener !== "function") return undefined;
        var stopDrag = function (event) {
          if (!ownsDrag(event)) return;
          buttonDownRef.current = false;
          // ⚠️ 必须调用**最新**的 endDrag：这个监听只绑定一次，闭包里的 endDrag 是首渲染的旧版本。
          if (draggingRef.current && typeof endDragRef.current === "function") endDragRef.current(event);
        };
        window.addEventListener("pointerup", stopDrag, true);
        window.addEventListener("pointercancel", cancelPointerDrag, true);
        window.addEventListener("blur", cancelPointerDrag);
        return function () {
          window.removeEventListener("pointerup", stopDrag, true);
          window.removeEventListener("pointercancel", cancelPointerDrag, true);
          window.removeEventListener("blur", cancelPointerDrag);
        };
      }, []);

      var access = React.useMemo(
        function () {
          if (props.botDirectory) return props.botDirectory;
          if (sessionId === null || !ctx) return null;
          return createDirectoryAccess(ctx, sessionId, {
            set: function (fn, delay) { return setTimeout(fn, delay); },
            clear: function (handle) { clearTimeout(handle); },
          });
        },
        [ctx, sessionId, props.botDirectory],
      );

      React.useEffect(function () {
        return function () {
          if (access !== null) access.dispose();
        };
      }, [access]);

      var subscribe = React.useCallback(
        function (onChange) { return access === null ? function () {} : access.subscribe(onChange); },
        [access],
      );
      var getSnapshot = React.useCallback(
        function () { return access === null ? EMPTY_SNAPSHOT : access.getSnapshot(); },
        [access],
      );
      var state = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

      var errorState = React.useState(null);
      var errorText_ = errorState[0];
      var setError = errorState[1];
      var liveLevels = levelsOf(state);
      if (!props.panelHost) liveLevels = agentLevels(state, liveLevels, settings.showOff);
      // 模型身份：缓存的有效性判断（provider + model 变了就不复用缓存）。
      var liveLevelKey = (state && state.current && typeof state.current.provider === "string" && typeof state.current.model === "string")
        ? state.current.provider + "\u0000" + state.current.model
        : null;
      var sessionCache = React.useMemo(function () { return { key: null, levels: [] }; }, [sessionId]);
      var catalogLevels = resolveLevels(liveLevels, liveLevelKey, sessionCache);
      if (liveLevels.length) sessionCache.defaultId = modelOf(state).reasoning.defaultEffort ?? PROVIDER_DEFAULT;
      var effectiveId = effectiveEffortId(state);
      if (!effectiveId && catalogLevels.length) effectiveId = sessionCache.defaultId;
      var autoOption = catalogLevels.find(isAutoLevel);
      var autoMode = !!autoOption && effectiveId === autoOption.id;
      var levels = manualLevels(catalogLevels);
      // Auto-only models still need a visual track, but never a writable detent.
      if (autoMode && !levels.length) levels = [autoOption];
      var modes = useReasoning(sessionId, state?.current, !!catalogLevels.length, setError);
      var saved = modes.choice?.state;
      var persistent = !!saved?.persistent;
      var resting = persistent && modes.choice.restUntil;
      var canPersist = !!saved?.canPersist && (!autoMode || persistent);
      // Auto only decorates the track. A previously saved ∞ can still be tapped off.
      var hasTail = canPersist && !autoMode;
      if ((autoMode && persistent) || modes.choice?.reading) locked = true;
      var scope = sessionId + "\u0000" + (liveLevelKey || sessionCache.key || "");
      var scopeRef = React.useRef(scope);
      scopeRef.current = scope;
      // 只在"活列表为空、靠缓存兜底"时记一笔（正常渲染不刷屏）
      var levelsCacheUsed = liveLevels.length === 0 && levels.length > 0;
      if (levelsCacheUsed !== __levelsCacheHit) {
        __levelsCacheHit = levelsCacheUsed;
        tracePush({ k: "levels-cache", hit: levelsCacheUsed, n: levels.length, emptyLive: liveLevels.length === 0 });
      }
      var committedIndex = indexOfLevel(levels, effectiveId);
      var levelCount = levels.length;
      var stopCount = levelCount + Number(hasTail);
      // Never copy an overlay (or a draft) into a model preference. A Bot has
      // its own profile and reset logic. Let DS Bot handle model switches.
      var previous = sessionCache.previousEffort;
      var carryIndex = -1;
      if (settings.carryEffort && !props.panelHost && !persistent && !locked && !autoMode && (!modes.choice || saved) &&
          previous && previous.key !== liveLevelKey && liveLevels.length && levelCount &&
          state.routable !== false && (state.status === "ready" || state.status === "selecting") &&
          (!effectiveId || effectiveId === sessionCache.defaultId)) {
        carryIndex = carriedLevelIndex(previous, levels);
      }

      var draftRef = React.useRef(null);
      var optimisticState = React.useState(null);
      var optimistic = optimisticState[0];
      var setOptimistic = optimisticState[1];
      var busyState = React.useState(false);
      var busy = busyState[0];
      var setBusy = busyState[1];
      var hostState = React.useState(null);
      var host = props.panelHost || hostState[0];
      var setHost = hostState[1];

      var anchorRef = React.useRef(null);
      var trackRef = React.useRef(null);
      var optimisticIdRef = React.useRef(null);
      /** 拖动的"最新位置"放 ref：React 会把同一 tick 的多次 setState 合并，
       *  松手那一帧若从 state 读位置，可能读到上一次渲染的旧值，从而写错档位。 */
      var pending = React.useMemo(function () {
        return { timer: null, inFlight: false, queued: null, safetyTimer: null, active: true };
      }, [access, scope, autoMode]);
      // Serial slider writes can queue. A separate infinity toggle or reset
      // must settle first so a late effort cannot silently undo the toggle.
      if (modes.choice?.busy && !pending.inFlight) locked = true;
      var draggingRef = React.useRef(false);
      var levelCountRef = React.useRef(0);
      var seatNamesRef = React.useRef([]); // 全部已知档位名（认官方席按钮上的那段文字用）
      var bridgeRef = React.useRef(null);
      levelCountRef.current = levelCount;
      // 每次渲染都把"最新"的档位列表与 endDrag 放进 ref（供窗口安全网等长寿闭包读取）
      levelsRef.current = levels;
      endDragRef.current = endDrag;

      /* 桥：找到官方菜单那一行，把滑条容器挂进去 */
      React.useEffect(function () {
        if (sessionId === null || !ctx || props.panelHost) return undefined;
        var bridge = createMenuBridge({
          doc: typeof document === "undefined" ? null : document,
          win: typeof window === "undefined" ? null : window,
          anchor: function () { return anchorRef.current; },
          active: function () { return levelCountRef.current > 0; },
          onChange: function (next) { setHost(next); },
          onRebind: function () {
            var draft = draftRef.current;
            paintLevel(draft ? draft.pct : effectivePctRef.current, draft ? draft.index : visualRef.current.effectiveIndex);
          },
          // 收起态那一行显示的档位名（官方 trigger 里的文字就是它）；给全部名字更抗"官方还没重渲染"
          seatLabels: function () { return seatNamesRef.current; },
        });
        if (bridge === null) return undefined;
        bridgeRef.current = bridge;
        bridge.start();
        return function () {
          bridgeRef.current = null;
          bridge.dispose();
        };
      }, [ctx, sessionId]);

      /**
       * 档位是**后到**的（目录 load 完才有 efforts）。那时 DOM 没有任何变化，
       * MutationObserver 不会响，所以这里在档位数变化时主动重扫一次 ——
       * 少了这一句，"目录晚到"会让滑条永远挂不上去（起步期抖动变永久失效）。
       */
      React.useEffect(function () {
        if (bridgeRef.current !== null) bridgeRef.current.scan();
      }, [levels.length, scope, autoMode]);

      // 乐观值：提交后先按用户选的那一档显示，直到宿主真实回报（或超时回滚）。
      var optimisticId = optimistic !== null && optimistic.scope === scope ? optimistic.id : null;
      var optimisticIndex = optimisticId === null ? -1 : indexOfLevel(levels, optimisticId);

      // **已生效**的档位（乐观值优先，其次真实值）：收起态那一行显示的是它，不是拖动中的草稿。
      // ⚠️ 兜底**绝不能用 0**：档位列表暂时为空/未就绪时，用"最近一次有效档位"。
      //    用 0 会让显示瞬间跳到最左（实测就是"闪回最左边"那一下）。
      if (committedIndex >= 0) lastValidIndexRef.current = committedIndex;
      // 兜底优先级：①最近一次有效档位（且仍落在当前列表范围内）②当前档位数的正中（issue #6 的约定）。
      // 绝不默认 0（0 = 最左 / off，看起来就是"显示错档位"）。
      var midIndex = Math.max(0, Math.min(Math.max(0, levelCount - 1), Math.floor((levelCount - 1) / 2)));
      var lastIdx = lastValidIndexRef.current;
      var fallbackIndex = (typeof lastIdx === "number" && lastIdx >= 0 && lastIdx < levelCount) ? lastIdx : midIndex;
      var effectiveIndex = committedIndex >= 0 ? committedIndex : fallbackIndex;
      if (carryIndex >= 0) effectiveIndex = carryIndex;
      if (optimisticIndex >= 0) effectiveIndex = optimisticIndex;
      // ∞ only changes the rendered position. Keep the previous manual detent
      // available for leaving Persistent, including when toggling the renderer.
      var manualIndex = effectiveIndex;
      if (persistent) effectiveIndex = levelCount;
      var studioRef = React.useRef(null);
      var studioFailed = React.useState(false);
      var studio = settings.studio && canPersist && !autoMode && !studioFailed[0] &&
        typeof ResizeObserver === "function" && typeof IntersectionObserver === "function";
      var studioKey = studio ? JSON.stringify(levels.map(level => [level.id, level.name])) : "";
      var effectivePct = pctFromIndex(effectiveIndex, levelCount);
      effectivePctRef.current = effectivePct;
      // 席按钮上可能出现的是**任意一个档位名**（档位刚切换时官方还没重渲染）
      var seatNames = [];
      for (var n = 0; n < catalogLevels.length; n += 1) {
        seatNames.push(catalogLevels[n].name);
      }
      seatNamesRef.current = seatNames;

      var useLayoutEffect = React.useLayoutEffect || React.useEffect;
      // 仅在菜单内可交互时占位。拖动和回档动画共用这一宽度。
      var seatWidthLabels = host && !autoMode && levelCount > 1
        ? levels.map(function (level) { return level.name; }).join("\n") : null;
      if (canPersist) seatWidthLabels = (seatWidthLabels ? seatWidthLabels + "\n" : "") + PERSISTENT.name;
      useLayoutEffect(function () {
        if (bridgeRef.current) bridgeRef.current.setSeatLevels(seatWidthLabels);
      }, [host, seatWidthLabels]);
      visualRef.current = { host: host, palette: palette, settings: settings, pending: pending, effectiveIndex: effectiveIndex,
        autoLevel: autoMode ? autoOption : null, persistent: persistent, resting: resting, canPersist: canPersist, panel: !!props.panelHost,
        studio: studio, locked: locked, hasTail: hasTail };

      function paintLevel(pct, index, gesture) {
        var view = visualRef.current;
        if (view.studio && studioRef.current && !gesture) {
          studioRef.current.refresh();
          return;
        }
        var on = gesture ? gesture.on : view.canPersist && index === levelsRef.current.length;
        var root = view.studio ? trackRef.current?.parentNode : partsRef.current?.root;
        if (root && view.canPersist) {
          var end = on ? "on" : "off";
          if (root.getAttribute("data-ces-end") !== end) root.setAttribute("data-ces-end", end);
        } else if (root) root.removeAttribute("data-ces-end");
        var label = on ? PERSISTENT : view.autoLevel || levelsRef.current[index];
        if (!label) return;
        var energy = energyFor(pct);
        var colorPct = view.palette && !view.autoLevel ? pctFromIndex(index, levelsRef.current.length) : pct;
        var colors = levelColorsFor(colorPct, label, view.palette, on);
        var color = view.studio
          ? on ? view.settings.persistentColor : studioColor(levelsRef.current, index, view.settings)
          : colors.text;
        var preview = draggingRef.current || gesture?.dragging || view.pending.timer !== null || on || view.panel;
        var target = view.host;
        if (target) {
          // Share the current frame with the native speed slot. Custom palettes
          // interpolate continuously, even while the text snaps to a detent.
          var accent = view.studio ? color || view.settings.startColor :
            view.palette || !color ? valueColorFor(pct, null, view.palette) : color;
          if (target.menu && target.accent !== accent) {
            cssVariable(target.menu, "--cms-effort-color", accent);
            target.accent = accent;
          }
          target.row.style.boxShadow = view.canPersist ? target.previous.boxShadow :
            energy > 0 ? "inset 0 0 0 1px rgba(" + colors.glow + "," + (0.16 + 0.34 * energy).toFixed(2) + ")" : "";
          if (target.value) {
            target.value.style.color = color;
            setEffortText(target.value, gesture?.text || label.name, preview);
          }
        }
        var bridge = bridgeRef.current;
        if (bridge) {
          bridge.setSeatColor(color);
          bridge.setSeatEffort(view.resting && on ? "Resting" : label.name, preview, on && !draggingRef.current && !gesture?.dragging);
          bridge.setComposerBar(view.settings.composerBar ? energy : 0, color);
        }
        var parts = partsRef.current;
        if (parts && parts.glow !== colors.glow) {
          cssVariable(parts.root, "--ces-glow", colors.glow);
          parts.glow = colors.glow;
        }
        if (!parts) return;
        var valueNow = view.autoLevel ? Math.round(pct * 100) : index;
        if (parts.valueNow !== valueNow) {
          parts.track.setAttribute("aria-valuenow", String(valueNow));
          parts.valueNow = valueNow;
        }
        if (parts.index === index && parts.label === label.name) return;
        parts.index = index;
        parts.label = label.name;
        parts.track.setAttribute("aria-valuetext", label.name);
        parts.track.setAttribute("title", on ? "Persistent · 可能更快用完额度，向左拖动选择档位，点击 ∞ 恢复原档" :
          view.autoLevel ? label.name + " · 拖动仅改变装饰效果，点击上方可选择档位" : "推理等级：" + label.name);
        for (var i = 0; i < parts.ticks.length; i++) parts.ticks[i].setAttribute("data-on", i <= index ? "1" : "0");
      }

      function draw(pct, index, time) {
        if (partsRef.current) paintPosition(partsRef.current, pct, levelsRef.current.length, visualRef.current.palette, time);
        paintLevel(pct, index);
      }

      useLayoutEffect(function () {
        return cancelMotion;
      }, [scope, host, locked, autoMode, levelCount, studio, canPersist]);

      useLayoutEffect(function () {
        if (!studio || !host || !trackRef.current) return;
        var pad = trackRef.current;
        var engine;
        partsRef.current = null;
        try {
          engine = mountStudio(pad, levels, manualIndex, persistent, settings, {
            start: cancelWheel,
            paint: function (index, on, dragging, text) {
              paintLevel(on ? 1 : pctFromIndex(index, levels.length), index, { on, dragging, text });
            },
            commit: function (index, on, wheel) {
              var view = visualRef.current;
              if (!isCurrentCommit() || engine !== studioRef.current || !view.studio || view.locked) return;
              if (on || levels[index]) requestCommit(on ? PERSISTENT : levels[index].id, !wheel);
            },
          });
        } catch (error) {
          // Embedded browsers with no Canvas 2D keep the standard slider and ∞.
          tracePush({ k: "studio-unavailable", error: errorText(error) });
          pad.replaceChildren();
          studioFailed[1](true);
          return;
        }
        studioRef.current = engine;
        return function () {
          studioRef.current = null;
          engine.dispose();
        };
      }, [host, pending, studioKey]);

      // React owns the portal and its lifetime. Each new set of nodes is painted before display.
      useLayoutEffect(function () {
        if (pending.timer !== null && !settings.wheelTrack) cancelMotion();
        if (studio) {
          var engine = studioRef.current;
          if (engine) {
            engine.sync(settings, manualIndex, persistent, visualRef.current.locked,
              pending.timer !== null || pending.inFlight || modes.choice.busy);
            engine.refresh();
          } else paintLevel(effectivePct, effectiveIndex);
          return;
        }
        var track = host && levelCount > 0 ? trackRef.current : null;
        partsRef.current = track ? sliderParts(track, partsRef.current) : null;
        if (partsRef.current) syncParticleEffects(partsRef.current, settings);
        var current = draftRef.current;
        draw(current ? current.pct : effectivePct, current ? current.index : effectiveIndex);
      });

      // 宿主追上乐观值 → 撤掉乐观态（此后以真实目录为准）。
      React.useEffect(function () {
        if (optimisticId !== null && effectiveId === optimisticId) setOptimistic(null);
      }, [effectiveId, optimisticId]);

      // 超时兜底：宿主迟迟不回报就回滚并说明，不继续假装已生效。
      React.useEffect(function () {
        if (optimisticId === null) return undefined;
        var handle = setTimeout(function () {
          if (isCurrentCommit() && optimisticIdRef.current === optimisticId) {
            if (!draggingRef.current && pending.queued === null && pending.timer === null) cancelMotion();
            optimisticIdRef.current = null;
            setOptimistic(null);
            setError("档位切换超时，宿主未回报结果（已回滚显示）");
          }
        }, COMMIT_DEADLINE_MS);
        return function () { clearTimeout(handle); };
      }, [optimisticId, pending]);

      // 组件卸载：清掉降频定时器（否则会在卸载后写一次宿主）。
      useLayoutEffect(function () {
        pending.active = true;
        optimisticIdRef.current = null;
        setBusy(false);
        setError(null);
        setOptimistic(null);
        return function () {
          pending.active = false;
          clearTimeout(pending.timer);
          clearTimeout(pending.safetyTimer);
          pending.queued = null;
        };
      }, [pending]);

      // Do not consume a switch before the per-route ∞ preference has loaded.
      // Record the snapshot first, so retries/rerenders cannot reapply a carry.
      useLayoutEffect(function () {
        if (props.panelHost || !liveLevelKey || state.pending || state.status !== "ready" ||
            state.routable === false || currentState() !== state || modes.choice?.reading) return;
        if (!liveLevels.length) {
          var model = modelOf(state);
          if (model && !model.reasoning) sessionCache.previousEffort = null;
          return;
        }
        var level = levels[committedIndex];
        var steps = levels.filter(function (item) { return item.id !== PROVIDER_DEFAULT; });
        sessionCache.previousEffort = !autoMode && !persistent && !locked && level && level.id !== PROVIDER_DEFAULT ? {
          key: liveLevelKey, id: level.id, name: level.name, index: steps.indexOf(level), count: steps.length,
        } : null;
        if (carryIndex >= 0 && carryIndex !== committedIndex) requestCommit(levels[carryIndex].id, true);
      }, [state, sessionCache, carryIndex, levelCount, modes.choice?.reading, persistent, locked]);

      function togglePersistent() {
        if (draggingRef.current || !isCurrentCommit() || pending.inFlight || !modes.choice?.active ||
            modes.choice.busy || props.locked || !canPersist) return;
        var latest = currentState();
        if (!latest.current || sessionId + "\u0000" + latest.current.provider + "\u0000" + latest.current.model !== scope) return;
        if (!persistent && levelsOf(latest).some(level => isAutoLevel(level) && level.id === effectiveEffortId(latest))) return;
        cancelMotion();
        setError(null);
        modes.save(!persistent)?.catch(function (error) {
          if (modes.choice.active) setError(errorText(error));
        });
      }

      // Let DS Bot handle the native reset, and clear our overlay with it.
      useLayoutEffect(function () {
        if (!props.panelHost || !persistent) return;
        var parent = props.panelHost.row;
        function reset(event) {
          if (modes.choice.busy || props.locked || !event.target.closest?.(".bt-effort-reset")) return;
          setError(null);
          modes.save(false)?.catch(error => { if (modes.choice.active) setError(errorText(error)); });
        }
        parent.addEventListener("click", reset, true);
        return function () { parent.removeEventListener("click", reset, true); };
      }, [props.panelHost, saved, props.locked]);

      // Right enters the same slider at any selected detent, including ∞.
      useLayoutEffect(function () {
        if (!host?.row || props.panelHost) return;
        function block(event) {
          if (host.container.contains(event.target)) return;
          if (event.type === "keydown" && event.key === "ArrowRight") {
            var control = studio ? host.container.querySelector(".ces-p-range") :
              persistent && autoMode ? host.container.querySelector(".cms-persistent") : trackRef.current;
            if (control?.getAttribute("aria-disabled") !== "true") control?.focus?.();
          } else if (!persistent || (event.type === "keydown" && !["Enter", " ", "Tab"].includes(event.key))) {
            return;
          }
          if (event.key === "Tab" && event.shiftKey) return;
          event.preventDefault();
          event.stopPropagation();
        }
        host.row.addEventListener?.("click", block, true);
        host.row.addEventListener?.("keydown", block, true);
        return function () {
          host.row.removeEventListener?.("click", block, true);
          host.row.removeEventListener?.("keydown", block, true);
        };
      }, [host, persistent, studio, autoMode]);

      function isCurrentCommit() {
        return pending.active && scopeRef.current === scope;
      }

      function currentState() {
        return access === null ? EMPTY_SNAPSHOT : access.getSnapshot();
      }

      function flush() {
        if (!isCurrentCommit() || pending.inFlight) return;
        var levelId = pending.queued;
        pending.queued = null;
        if (pending.safetyTimer !== null) { clearTimeout(pending.safetyTimer); pending.safetyTimer = null; }
        tracePush({ k: "flush", id: levelId });
        if (levelId === null || levelId === undefined || access === null) return;

        var snapshot = currentState();
        var current = snapshot && snapshot.current;
        if (!current || typeof current.provider !== "string" || typeof current.model !== "string") {
          setError("模型目录尚未就绪，无法写入档位");
          return;
        }
        // 发送前再判一次：可能宿主已经把这个档位写好了（去重的第二道闸）。
        var selectedId = effectiveEffortId(snapshot) ?? PROVIDER_DEFAULT;
        // The official picker can update the store before React renders the new mode.
        var latestAuto = levelsOf(snapshot).find(isAutoLevel) || autoOption;
        if (autoMode || (latestAuto && selectedId === latestAuto.id)) return;
        if (scope !== sessionId + "\u0000" + current.provider + "\u0000" + current.model) return;

        // Serialize the local ∞ flag and DSH's real effort on the same route.
        // A reverse drag must turn off the overlay before selecting its landing
        // point. A newer input can supersede that point while the flag saves.
        var enter = levelId === PERSISTENT;
        if (enter || modes.choice?.state?.persistent) {
          if (!modes.choice?.active || !modes.choice.state?.canPersist ||
              enter === modes.choice.state.persistent) return;
          pending.inFlight = true;
          setError(null);
          modes.save(enter).then(function () {
            if (!isCurrentCommit()) return;
            pending.inFlight = false;
            if (modes.choice.state.persistent !== enter) {
              pending.queued = null;
              cancelMotion();
              setError("Persistent 状态未更新");
              return;
            }
            if (!enter && pending.queued === null && pending.timer === null &&
                indexOfLevel(levelsRef.current, levelId) >= 0) pending.queued = levelId;
            if (pending.queued !== null) flush();
          }, function (error) {
            if (!isCurrentCommit()) return;
            pending.inFlight = false;
            pending.queued = null;
            cancelMotion();
            setError(errorText(error));
          });
          return;
        }
        if (selectedId === levelId) { tracePush({ k: "flush-skip", id: levelId, why: "dedupe" }); return; }
        var directory = access.directory();
        if (directory === null || typeof directory.select !== "function") {
          setError("模型目录不可用，档位未写入");
          return;
        }

        pending.inFlight = true;
        optimisticIdRef.current = levelId;
        setOptimistic({ id: levelId, scope: scope });
        setError(null);
        setBusy(true);

        var result;
        try {
          result = directory.select({
            provider: current.provider,
            model: current.model,
            ...(levelId === PROVIDER_DEFAULT && !props.panelHost ? {} : { reasoningEffort: levelId }),
          });
        } catch (error) {
          result = Promise.reject(error);
        }

        Promise.resolve(result).then(
          function (outcome) {
            if (!isCurrentCommit()) return;
            pending.inFlight = false;
            tracePush({ k: outcome && outcome.ok === false ? "commit-fail" : "commit-ok" });
            if (outcome && outcome.ok === false) {
              if (!draggingRef.current && pending.queued === null && pending.timer === null) cancelMotion();
              optimisticIdRef.current = null;
              setOptimistic(null);
              setError(errorText(outcome.error));
            }
          },
          function (error) {
            if (!isCurrentCommit()) return;
            if (!draggingRef.current && pending.queued === null && pending.timer === null) cancelMotion();
            pending.inFlight = false;
            optimisticIdRef.current = null;
            setOptimistic(null);
            setError(errorText(error));
          },
        ).then(function () {
          if (!isCurrentCommit()) return;
          setBusy(false);
          // 在途合并：拖动期间攒下的最新值在这里补发。
          tracePush({ k: "commit-settle", inFlight: pending.inFlight, queued: pending.queued });
          if (pending.queued !== null) flush();
        });
      }

      /** 请求写回某一档：同档位去重 + 在途合并 + 降频；immediate 用于松手/键盘。 */
      function requestCommit(levelId, immediate) {
        if (autoMode || levelId === null || levelId === undefined) return;
        if (!isCurrentCommit()) return;
        cancelWheel();
        if (!immediate) {
          // Only the last wheel position enters the ordinary serialized write queue.
          pending.queued = null;
          pending.timer = setTimeout(function () {
            pending.timer = null;
            if (isCurrentCommit() && (levelId === PERSISTENT ? visualRef.current.hasTail :
                indexOfLevel(levelsRef.current, levelId) >= 0)) requestCommit(levelId, true);
          }, COMMIT_THROTTLE_MS);
          return;
        }
        var snapshot = currentState();
        var activeId = effectiveEffortId(snapshot) ?? PROVIDER_DEFAULT;
        if (!modes.choice?.state?.persistent && activeId === levelId && pending.queued === null && !pending.inFlight) return;
        pending.queued = levelId;
        tracePush({ k: "req", id: levelId, imm: immediate === true, inFlight: pending.inFlight, queued: pending.queued });
        if (pending.inFlight) {
          // ⚠️ 不能直接 return：那次在途的收尾可能**已经**跑完了（微任务早于本次同步调用），
          //    排队值就会永远躺在 queued 里没人发 —— 实测 eff 长期不更新就是这么来的。
          //    这里加一个**有界轮询**，直到在途结束并把它发出去。
          if (pending.safetyTimer === null) {
            var armSafety = function () {
              pending.safetyTimer = setTimeout(function () {
                pending.safetyTimer = null;
                if (!isCurrentCommit() || pending.queued === null) return;
                if (pending.inFlight) { armSafety(); return; }
                tracePush({ k: "safety-flush", id: pending.queued });
                flush();
              }, 50);
            };
            armSafety();
          }
          return;
        }
        flush();
      }

      function cancelWheel() {
        if (pending.timer === null) return;
        clearTimeout(pending.timer);
        pending.timer = null;
      }

      /*
       * ── 引擎接线 ──
       * 五个入口（按下 / 拖动 / 松手 / 键盘 / 滚轮）**只改 m.target 与 m.vPtr**，
       * 绝不写 m.x / m.v / m.a —— 这是整套模型的命门：
       * 一旦谁重置了运动状态，就退化成"取消旧动画播新动画"，割裂感立刻回来。
       */
      var motionRef = React.useRef(null);
      var frameRef = React.useRef(null);
      var lastTsRef = React.useRef(0);
      var lastPtrPctRef = React.useRef(null);
      /**
       * **上次 pointermove 的时刻**。单独用一个 ref，不能复用 lastTsRef ——
       * 后者是"上一帧的时刻"（帧循环每帧都改它），拿它算指针速度会得到错的 dt；
       * 而衰减判定要的正是"距上次真实指针事件过了多久"。
       */
      var lastPointerAtRef = React.useRef(0);
      /** 松手后"决定的档位"：吸附过程中档位标签要冻结在它上面，不能跟着中间位置跳。 */
      var snapIndexRef = React.useRef(null);

      function motionParams() {
        // 只看设置：「quick」= 简洁动画（紧参数）/「full」= 完整动画（他的松参数）
        return motionParamsForMode();
      }

      /** 懒建引擎：以当前显示位置为起点（**不是**从 0 或从档位点）。 */
      function ensureMotion() {
        if (motionRef.current === null) {
          var x0 = (draftRef.current !== null && typeof draftRef.current.pct === "number")
            ? draftRef.current.pct : effectivePctRef.current;
          motionRef.current = { x: x0, v: 0, a: 0, target: x0, vPtr: 0 };
        }
        return motionRef.current;
      }

      function publishMotion(m, frameMs, settled) {
        var count = levelsRef.current.length;
        var idx = draggingRef.current ? (previewIdRef.current === PERSISTENT ? count :
          indexOfLevel(levelsRef.current, previewIdRef.current)) : snapIndexRef.current;
        if (idx === null || idx < 0) idx = indexFromPct(m.x, count);
        var prev = draftRef.current;
        if (prev && prev.pct === m.x && prev.index === idx) {
          var parts = partsRef.current;
          if (settled && parts && parts.particlePct !== m.x) paintPosition(parts, m.x, count, visualRef.current.palette);
          return;
        }
        burstOnEntry(partsRef.current, prev ? prev.index : visualRef.current.effectiveIndex, idx, count);
        draftRef.current = { pct: m.x, index: idx };
        var paintAt = nowMs();
        draw(m.x, idx, settled ? undefined : paintAt);
        tracePush({ k: "s", inst: __cesInstanceId, shown: m.x, eff: effectivePctRef.current,
          frameMs: frameMs === undefined ? undefined : Math.round(frameMs * 10) / 10,
          paintMs: Math.round((nowMs() - paintAt) * 100) / 100,
          w: dragRectRef.current ? Math.round(dragRectRef.current.width) : -1 });
      }

      /**
       * ⚠️ **引擎必须跟随"已生效档位"的变化**（这是一个真实 bug 的修法）。
       *
       * 场景（用户报的"点一下跳到 max"）：
       *   官方模型菜单是 **pane 状态机**（`root` / `model` / `effort`，见
       *   ui-model-selection 的 ModelSelect.tsx）：点进"推理等级"后 `pane='effort'`，
       *   **root 那一整块被替换掉** —— 我们注入的那一行（含滑条）随之不渲染，
       *   用户在那期间**看不到滑条**，也不可能同时拖动。
       *   选完档位回到 root 时，显示的档位已经变了（`effectivePct` 变了）。
       *
       *   而引擎 `x` 只被"滑条自己的操作"更新 —— 它**不知道**官方改了档位。实测：
       *     1) 滑块拖到 max    → 显示 1.0，引擎 x = 1.0
       *     2) 官方菜单选 low  → 显示 1/3（走 effectivePct），**引擎 x 仍是 1.0**
       *     3) 在滑块里点 max  → target=1.0 而 x 已=1.0 → **一帧内 settled**
       *                          → 显示从 1/3 直接跳成 1.0（瞬移，实测跳变 66.67%）
       *   点"显示位置 low"更明显：引擎从错误的 1.0 起点动画，
       *   会**先瞬移回 max 再往下滑**。
       *
       * 修法：**只有在引擎空闲时**（既不在拖动、也不在吸附 → `draftRef.current === null`）
       * 才把引擎对齐到 `effectivePct`。这样：
       *   · 官方改档（引擎空闲）→ 对齐到新档位 → 不再瞬移
       *   · 用户拖动/吸附中 → `draftRef.current !== null` → **不碰引擎**（用户操作优先）
       *
       * ⚠️ 绝不能把这个对齐放进 `ensureMotion()`：`endDrag()` 里也调用 `ensureMotion()`，
       * 而"快速按下即松手"时 `draftRef.current` 还是 null，那时对齐会把
       * `m.target` 改写成当前档位 → 松手算出的落点变成"原地不动" → **写回丢失**
       * （实测：60 次拖动的写回从 ≥1 次变成 0 次）。对齐必须只在"档位真的变了"时发生。
       */
      React.useEffect(function () {
        var m = motionRef.current;
        if (m === null) return;
        if (draftRef.current !== null) return;   // 拖动/吸附中：用户优先
        m.x = effectivePct;
        m.v = 0;
        m.a = 0;
        m.target = effectivePct;
        m.vPtr = 0;
      }, [effectivePct]);

      /**
       * 启动帧循环（幂等：已在跑就直接返回）。
       * dt 用**真实帧间隔**并夹到 MAX_FRAME_DT，避免切标签回来时一帧跳一大段。
       */
      function startFrames() {
        if (frameRef.current !== null) return;
        lastTsRef.current = nowMs();
        var generation = releaseGenRef.current;
        var step = function (ts) {
          if (generation !== releaseGenRef.current || !motionRef.current) return;
          var m = motionRef.current;
          var p = motionParams();
          var frameMs = ts - lastTsRef.current;
          var dt = Math.min(MAX_FRAME_DT, Math.max(0.001, frameMs / 1000));
          lastTsRef.current = ts;
          m.vPtr = decayPointerSpeed(m.vPtr, (ts - lastPointerAtRef.current) / 1000, POINTER_STALE_S, POINTER_SPEED_TAU);
          motionStep(m, dt, p);
          var settled = motionSettled(m, p);
          if (settled) {
            m.x = m.target;
            m.v = 0;
            m.a = 0;
            if (!draggingRef.current && visualRef.current.autoLevel) {
              publishMotion(m, frameMs, true);
              frameRef.current = null;
              return;
            }
            // Max and ∞ share the manual endpoint percentage, but have distinct
            // indices. Do not drop a wheel/keyboard preview while a save is pending.
            var waitingForStop = visualRef.current.hasTail && snapIndexRef.current !== visualRef.current.effectiveIndex &&
              (pending.timer !== null || pending.inFlight);
            if (!draggingRef.current && !waitingForStop && (Math.abs(effectivePctRef.current - m.target) <= 0.001 || holdFramesRef.current++ >= 45)) {
              frameRef.current = null;
              snapIndexRef.current = null;
              draftRef.current = null;
              m.target = m.x = effectivePctRef.current;
              draw(m.x, visualRef.current.effectiveIndex);
              return;
            }
          }
          publishMotion(m, frameMs, settled);
          frameRef.current = scheduleFrame(step);
        };
        frameRef.current = scheduleFrame(step);
      }

      function pctAt(clientX) {
        var track = trackRef.current;
        if (!track || typeof track.getBoundingClientRect !== "function") return null;
        var rect = dragRectRef.current || (dragRectRef.current = track.getBoundingClientRect());
        var usable = rect.width - KNOB_RADIUS * 2;
        return usable > 0 ? clamp01((clientX - rect.left - KNOB_RADIUS) / usable) : null;
      }

      function swallow(event) {
        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
      }

      /** 拖动落点：只改 target（**不碰 x/v/a**），并按指针速度更新前馈。 */
      function moveTo(clientX) {
        if (levelCount === 0 || !Number.isFinite(clientX)) return;
        var pct = pctAt(clientX);
        if (pct === null) return;
        var press = infinityPressRef.current;
        if (press && Math.abs(clientX - press.origin) > 3) press.moved = true;
        var rect = dragRectRef.current;
        var maxCenter = rect.left + rect.width - KNOB_RADIUS;
        var atEnd = hasTail && ((press && !press.moved) || atPersistentStop(clientX,
          maxCenter, maxCenter + INFINITY_STEP, previewIdRef.current == null ? null : previewIdRef.current === PERSISTENT));
        var m = ensureMotion();
        // 指针速度（EMA 平滑防抖）：用于前馈 + 松手外推。
        // ⚠️ 时间基准必须用**上次 pointermove 的时刻**（lastPointerAtRef），
        // 不能用 lastTsRef —— 后者是帧循环的帧时刻，两次 pointermove 之间可能夹着
        // 若干帧，拿它算 dt 会把速度算错（实测偏低，导致前馈失效）。
        var now = nowMs();
        var dtPtr = (now - lastPointerAtRef.current) / 1000;
        if (lastPtrPctRef.current !== null && dtPtr > 0.001) {
          var raw = (pct - lastPtrPctRef.current) / dtPtr;
          m.vPtr = m.vPtr * (1 - POINTER_SPEED_EMA) + clampAbs(raw, MOTION.vmax) * POINTER_SPEED_EMA;
        }
        lastPtrPctRef.current = pct;
        lastPointerAtRef.current = now; // ← 记录真实事件时刻（衰减判定也用它）
        // 新的指针输入立即接管未完成的回档。
        m.snap = null;
        var mode = motionMode();
        var fastMode = !autoMode && mode === "fast";
        if (fastMode) {
          // 不跟手：目标永远是"档位格"，指针只在**越过判定线**时才把档位推进一格
          // （前进 1/3、后退 2/3，滞回；见 detentTargetIndex）。
          // 于是观感 = 旋钮停在格子上，一格一格跳，与 Codex 录屏一致。
          var pos = pct * Math.max(1, levelCount - 1);
          var curDetent = detentIndexRef.current;
          if (!(curDetent >= 0)) curDetent = indexFromPct(m.target, levelCount);
          curDetent = detentTargetIndex(pos, curDetent, levelCount, DETENT_THIRD);
          detentIndexRef.current = curDetent;
          m.target = pctFromIndex(curDetent, levelCount);
        } else {
          m.target = pct; // ← 唯一被改的东西
        }
        var idx = fastMode ? detentIndexRef.current : indexFromPct(pct, levelCount);
        if (!autoMode && mode === "smooth") m.target = pctFromIndex(idx, levelCount);
        previewIdRef.current = atEnd ? PERSISTENT : levels[idx].id;
        // Pointer feedback and release refer to the same displayed ID, even before the next frame.
        publishMotion(m);
        startFrames();
      }

      function endDrag(event) {
        tracePush({ k: "endDrag-enter", inst: __cesInstanceId, dragging: draggingRef.current, buttonDown: buttonDownRef.current });
        if (!draggingRef.current) return;
        // A short flick may reach pointerup before the next pointermove frame.
        if (hasTail && Number.isFinite(event?.clientX)) moveTo(event.clientX);
        draggingRef.current = false;
        activePointerRef.current = null;
        autoDragStartRef.current = null;
        buttonDownRef.current = false;
        var m = ensureMotion();
        // ⚠️ 这里**必须**读 ref，不能读闭包变量：
        //    窗口级 pointerup 安全网是"挂载时绑定一次"的长寿闭包，直接读闭包里的
        //    levelCount/levels 会永远停在**首次渲染**（那时 levelCount 还是 0）✗ → 每次松手都
        //    release-abort → 不写回 → 显示交还旧档位 = "点一下顿一下"。
        var levelCountNow = levelCountRef.current;
        var levelsNow = levelsRef.current;
        // 档位列表真的为空（从未就绪）时仍然不能落点：indexFromPct(pct, 0) 恒返回 0。
        if (!(levelCountNow > 0) || !levelsNow || levelsNow.length < levelCountNow) {
          tracePush({ k: "release-abort", why: "levelCount=0", mTarget: Math.round(m.target * 10000) / 10000 });
          cancelMotion();
          return;
        }
        var press = infinityPressRef.current;
        infinityPressRef.current = null;
        if (press && !press.moved && press.restore) {
          togglePersistent();
          return;
        }
        var atEnd = previewIdRef.current === PERSISTENT && visualRef.current.hasTail;
        var idx = atEnd ? levelCountNow : indexOfLevel(levelsNow, previewIdRef.current);
        if (idx < 0) { cancelMotion(); return; }
        snapIndexRef.current = idx;
        m.vPtr = 0;
        if (!autoMode) {
          snapOnRelease(m, pctFromIndex(idx, levelCountNow), motionMode());
          if (m.snap) lastTsRef.current = nowMs();
        }
        dragRectRef.current = null;
        // The last pointer event may already have drawn this position and index.
        paintLevel(m.x, idx);
        if (!autoMode) requestCommit(atEnd ? PERSISTENT : levelsNow[idx].id, true);
        tracePush({ k: "release", idx: idx, x: m.x, target: m.target });
        publishMotion(m);
        startFrames();
      }

      function ownsDrag(event) {
        return draggingRef.current && (event.pointerId === undefined || event.pointerId === activePointerRef.current);
      }

      function cancelPointerDrag(event) {
        if (!ownsDrag(event)) return;
        var previous = autoDragStartRef.current;
        cancelMotion();
        draftRef.current = previous;
        draw(previous ? previous.pct : effectivePctRef.current, previous ? previous.index : visualRef.current.effectiveIndex);
      }

      function onTrackPointerDown(event, fromInfinity) {
        if (locked || draggingRef.current || levelCount === 0 || (event.button !== undefined && event.button !== 0)) return;
        swallow(event);
        cancelWheel();
        activePointerRef.current = event.pointerId;
        infinityPressRef.current = fromInfinity ? { origin: event.clientX, restore: persistent, moved: false } : null;
        autoDragStartRef.current = autoMode ? draftRef.current : null;
        draggingRef.current = true;
        buttonDownRef.current = true;
        previewIdRef.current = null;
        dragRectRef.current = null;
        detentIndexRef.current = -1;
        if (motionMode() === "fast") {
          var p0 = pctAt(event.clientX);
          if (p0 !== null && levelCount > 0) detentIndexRef.current = indexFromPct(p0, levelCount);
        }
        holdFramesRef.current = 0;
        snapIndexRef.current = null;
        try {
          if (event.currentTarget && typeof event.currentTarget.setPointerCapture === "function" && event.pointerId !== undefined) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        } catch (error) { /* 指针捕获失败不影响拖动 */ }
        // 按下 = **召唤**：目标改成指针位置，但 x/v/a 全部保留（不是"抓住滑块"，没有抓取偏移）。
        lastPtrPctRef.current = null;
        moveTo(event.clientX);
      }

      function onTrackPointerMove(event) {
        if (!ownsDrag(event)) return;
        // 没按着键 ⇒ 不是拖动（松手瞬间的合并事件 / pointerup 丢失的残留状态）。
        // 只忽略、不结束：在这里 endDrag() 会导致"先往左再回正"那种抽搐。
        if (event && event.buttons === 0 && buttonDownRef.current !== true) return;
        swallow(event);
        moveTo(event.clientX);
      }

      function onKeyDown(event) {
        if (locked || levelCount === 0) return;
        var key = event.key;
        var count = autoMode ? 11 : stopCount;
        var index = draftRef.current !== null ? draftRef.current.index : effectiveIndex;
        if (autoMode) index = indexFromPct(ensureMotion().target, count);
        var next = null;
        if (key === "ArrowLeft" || key === "ArrowDown") next = Math.max(0, index - 1);
        else if (key === "ArrowRight" || key === "ArrowUp") next = Math.min(count - 1, index + 1);
        else if (key === "Home") next = 0;
        else if (key === "End") next = count - 1;
        else return; // Escape / Enter / Tab 交给官方菜单自己处理
        swallow(event);
        if (typeof event.preventDefault === "function") event.preventDefault();
        moveByStep(next, count, true);
      }

      // 键盘与滚轮共用动画。滚轮先用覆盖文字预览，停滚后才写回。
      function moveByStep(next, count, immediate) {
        var m = ensureMotion();
        holdFramesRef.current = 0;
        var targetPct = pctFromIndex(next, autoMode ? count : levelCount);
        var id = autoMode ? null : next === levelCount ? PERSISTENT : levels[next].id;
        m.snap = null;
        snapIndexRef.current = autoMode ? indexFromPct(targetPct, levelCount) : next;
        m.target = targetPct;
        m.vPtr = 0;
        if (!immediate && !autoMode) requestCommit(id, false);
        else cancelWheel();
        publishMotion(m);
        startFrames();
        if (immediate && !autoMode) requestCommit(id, true);
      }

      var wheelGesture = React.useMemo(function () { return {}; },
        [scope, host, locked, autoMode, stopCount, settings.wheelTrack]);
      useLayoutEffect(function () {
        var node = trackRef.current;
        if (!host || !node || studio || locked || autoMode || !settings.wheelTrack || stopCount < 2) return;
        function onWheel(event) {
          if (draggingRef.current || !isCurrentCommit() || !document.body.contains(node)) return;
          var step = wheelStep(event, wheelGesture, nowMs());
          if (!step) return;
          var index = draftRef.current ? draftRef.current.index : effectiveIndex;
          var next = index + step;
          if (next >= 0 && next < stopCount) moveByStep(next, stopCount, false);
        }
        // 只在当前滑条上拦截纵向滚动，不能用 React 默认的被动 wheel 监听。
        var tail = hasTail && node.parentNode?.querySelector(".cms-persistent");
        node.addEventListener("wheel", onWheel, { passive: false });
        if (tail) tail.addEventListener("wheel", onWheel, { passive: false });
        return function () {
          node.removeEventListener("wheel", onWheel);
          if (tail) tail.removeEventListener("wheel", onWheel);
        };
      });

      function cancelMotion() {
        cancelWheel();
        infinityPressRef.current = null;
        activePointerRef.current = null;
        autoDragStartRef.current = null;
        var target = visualRef.current.host;
        if (target) clearEffortPreview(target.value);
        var bridge = bridgeRef.current;
        if (bridge) bridge.clearSeatPreview();
        releaseGenRef.current++;
        cancelFrame(frameRef.current);
        frameRef.current = null;
        motionRef.current = null;
        draftRef.current = null;
        previewIdRef.current = null;
        snapIndexRef.current = null;
        dragRectRef.current = null;
        draggingRef.current = buttonDownRef.current = false;
        holdFramesRef.current = 0;
      }

      React.useEffect(function () {
        if (!host || !window.addEventListener) return;
        var invalidate = function () { dragRectRef.current = null; };
        window.addEventListener("resize", invalidate);
        window.addEventListener("scroll", invalidate, true);
        var observer = typeof ResizeObserver === "function" && trackRef.current ? new ResizeObserver(invalidate) : null;
        if (observer) observer.observe(trackRef.current);
        return function () {
          window.removeEventListener("resize", invalidate);
          window.removeEventListener("scroll", invalidate, true);
          if (observer) observer.disconnect();
        };
      }, [host, levelCount > 0]);

      var tickNodes = studio ? null : levels.map(function (level, t) {
        return React.createElement("span", { key: level.id, className: "ces-tick", "data-ces-part": "tick",
          style: { left: knobOffsetOf(pctFromIndex(t, levelCount)) } });
      });
      var particleNodes = studio ? null : PARTICLES.map(function (p, i) {
        var duration = starDurationFor(i);
        return React.createElement("span", { key: i, className: i % 3 === 0 ? "ces-star ces-glint" : "ces-star", "data-ces-part": "star",
          style: { top: p.y + "%", animationDuration: duration.toFixed(3) + "s", animationDelay: starDelayFor(i, duration).toFixed(3) + "s",
            "--ces-glint-period": (1.7 + 1.4 * starHash01(i,47)) + "s", "--ces-glint-delay": (-3 * starHash01(i,79)) + "s" } },
          React.createElement("span", { className: "ces-star__dot", "data-ces-part": "particle",
            "data-symbol": settings.particleShape === "glyph" ? settings.particleGlyph : undefined }));
      });

      var ui = null;
      if (host !== null && host.container && levels.length > 0) {
        ui = ReactDOM.createPortal(
          React.createElement(
            "div",
            {
              className: "cms-slider-root",
              "data-ces-part": "root",
              "data-motion": settings.motion === "smooth" ? "smooth" : effectiveReducedMotion ? "concise" : "full",
              "data-reached-ticks": settings.reachedTicks,
              "data-shape": settings.particleShape,
              "data-busy": busy || modes.choice?.busy ? "1" : "0",
              "data-ces-modes": canPersist ? "1" : undefined,
              "data-studio": studio ? "1" : undefined,
              "data-persistent": canPersist ? (persistent ? "on" : "off") : undefined,
              style: canPersist && palette ? { "--cms-infinity-ink": "color-mix(in srgb," + settings.endColor + " 70%,black)" } : undefined,
            },
            studio ? React.createElement("div", {
              key: "studio", ref: trackRef, className: "ces-p-track", "data-ces-part": "track",
              onClick: swallow, onPointerDown: swallow,
              onKeyDown: function (event) {
                if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();
              },
            }) : React.createElement(
              "div",
              {
                ref: trackRef,
                className: "ces-track",
                "data-ces-part": "track",
                role: "slider",
                tabIndex: locked ? -1 : 0,
                "aria-label": autoMode ? "自动推理等级，滑条仅控制装饰效果" : "推理等级",
                "aria-valuemin": 0,
                "aria-valuemax": autoMode ? 100 : Math.max(0, stopCount - 1),
                "aria-disabled": locked ? "true" : undefined,
                onPointerDown: onTrackPointerDown,
                onPointerMove: onTrackPointerMove,
                onPointerUp: function (event) { if (ownsDrag(event)) endDrag(event); },
                onPointerCancel: cancelPointerDrag,
                onLostPointerCapture: cancelPointerDrag,
                onKeyDown: onKeyDown,
                onClick: swallow,
              },
              React.createElement(
                "div",
                { className: "ces-visuals", "data-ces-part": "visuals" },
                React.createElement("div", { className: "ces-fill", "data-ces-part": "fill" }),
                React.createElement(
                  "div",
                  { className: "ces-energy", "data-ces-part": "energy",
                    style: palette ? { backgroundImage: "linear-gradient(90deg," + settings.startColor + "," + settings.midColor + "," + settings.endColor + ")" } : undefined },
                  React.createElement("div", { className: "ces-energy__sweep", "data-ces-part": "sweep" }),
                ),
                // 星星独立于星云淡入，保留高档位星点的亮度。
                React.createElement(
                  "div",
                  { className: "ces-stars", "data-ces-part": "stars",
                    onAnimationIteration: function (event) { nextStarPass(partsRef.current, event); } },
                  React.createElement("span", { className:"ces-effects", "data-ces-part":"effects", "aria-hidden":"true" }),
                  particleNodes,
                ),
              ),
              tickNodes,
              React.createElement("span", { className: "ces-burst-plane", "data-ces-part": "burst-plane", "aria-hidden": "true" }),
              React.createElement(
                "div",
                { className: "ces-knob-motion", "data-ces-part": "knob-motion" },
                React.createElement("div", { className: "ces-knob", "data-ces-part": "knob" }),
              ),
            ),
            resting ? React.createElement(Resting, { until: resting }) : null,
            canPersist && !studio && infinityControl(persistent, !!props.locked || busy || modes.choice.busy, togglePersistent, {
              clickOnly: autoMode,
              start: function (event) {
                if (autoMode && persistent) return;
                onTrackPointerDown(event, true);
              },
              move: onTrackPointerMove,
              end: function (event) { if (ownsDrag(event)) endDrag(event); },
              cancel: cancelPointerDrag,
              key: onKeyDown,
            }),
            errorText_ !== null
              ? React.createElement("div", { className: "ces-error", "data-ces-part": "error", role: "status" }, errorText_)
              : null,
          ),
          host.container,
        );
      }

      // 锚点：不可见、不占位，只用来(1)拿住插槽给的 sessionId 上下文 (2)反查自己的 composer。
      return React.createElement("span", {
        ref: anchorRef,
        hidden: true,
        "data-ces-part": "anchor",
        "aria-hidden": "true",
      }, ui);
    }

    /* ════════════════════════════ 插件接线 ════════════════════════════ */

    /**
     * 三个服务都是官方客户端插件已经在用的（slots 不必说；sessions 与 modelDirectories
     * 是 client-ui-model-selection / client-ui-workspace 的既有注入面）。
     * 这里刻意**不**注入 locale / theme：多声明一个可能不存在的服务会让 fiber 停在
     * PENDING，代价远大于省下两行文案。
     *
     * ⚠️ 补充 `remote` / `remote.session`（参考实现的事故 #2）：
     *    接管官方那一席之后，本插件成了 `directoryFor()` 的**唯一调用方** —— Cordis 的服务访问
     *    跟着**调用方 ctx** 走，少声明这两个服务时，目录解析会在"会话作用域/绑定尚未就绪"时长期
     *    失败 → `modelDirectories.directoryFor(sessionId)` 拿不到目录 → **档位列表为空**
     *    （实测 `levelCount = 0`）→ 于是：拖动不开始 / 落点算成第 0 档 / 松手写回被放弃
     *    → 显示交还时跳一大截（用户看到的"松手抽搐 / 乱跳"就是这个）。
     *    诊断证据：`{"k":"release-abort","why":"levelCount=0"}` 出现 4 次。
     */
    var inject = ["slots", "sessions", "modelDirectories", "remote", "remote.session"];

    // The model.options slot only exists in the root pane. It is independent
    // of the effort row, which is absent on some GPT models.
    var SPEED_SLOT = "conversation.input.model.options";
    var SPEEDS = ["standard", "fast", "ultrafast"];
    var preferenceTasks = new Map();

    function speedIcon(mode) {
      var bolt = "M12 2.85 4 12.25h5.4L8.1 17.2l7.95-9.4h-5.3Z";
      if (mode !== "ultrafast") return [{ d: bolt }];
      // Only the exposed rim of the upper bolt is visible behind the solid one.
      return [
        { d: "M12.4 3.1 13.9 1.95 12.65 7.85h5.55l-7.7 9.05", fill: "none" },
        { d: bolt, transform: "translate(-2.25 .25)" },
      ];
    }

    function speedLabel(mode) {
      return mode[0].toUpperCase() + mode.slice(1);
    }

    function nextSpeed(mode) {
      return SPEEDS[(SPEEDS.indexOf(mode) + 1) % SPEEDS.length];
    }

    async function exchangePreference(kind, route, update) {
      var url = new URL("api/dsh-codex-model-selector/" + kind, document.baseURI);
      var send = window.__DSH_TRANSPORT__?.fetch || window.fetch;
      var response = await send(url.href, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...route, ...update }),
      });
      var text = await response.text();
      var data;
      try { data = JSON.parse(text); } catch { throw new Error(text || response.statusText); }
      var valid = kind === "speed" ? SPEEDS.includes(data?.mode) :
        typeof data?.canPersist === "boolean" && typeof data.persistent === "boolean";
      if (!response.ok || !valid) {
        throw new Error(data?.error?.message || data?.error || data?.message || text || response.statusText);
      }
      return kind === "speed" ? data.mode : data;
    }

    // Order rapid clicks and a subsequent reopen on the same route. A different
    // conversation or model never waits for this one. No automatic retries.
    function queueSpeed(route, mode) {
      return queuePreference("speed", route, { mode });
    }

    function queuePreference(kind, route, update) {
      var key = kind + JSON.stringify(route);
      var previous = preferenceTasks.get(key) || Promise.resolve();
      var task = previous.then(function () { return exchangePreference(kind, route, update); });
      function done() {
        if (preferenceTasks.get(key) === tail) preferenceTasks.delete(key);
      }
      var tail = task.then(done, done);
      preferenceTasks.set(key, tail);
      return task;
    }

    function SpeedButton(props) {
      var current = React.useSyncExternalStore(props.directory.subscribe, props.directory.current);
      return React.createElement(SpeedControl, { ...props, provider: current?.provider, model: current?.model });
    }

    function SpeedControl(props) {
      var provider = props.provider;
      var model = props.model;
      var selection = React.useMemo(function () {
        if (!props.sessionId || !provider || !model || !/gpt/i.test(model)) return null;
        return {
          route: { sessionId: props.sessionId, provider: provider, model: model },
          confirmed: null, displayed: null, revision: 0,
        };
      }, [props.sessionId, provider, model]);
      var redraw = React.useState(0)[1];

      function update(mode) {
        var revision = ++selection.revision;
        if (mode) {
          selection.displayed = mode;
          redraw(n => n + 1);
        }
        queueSpeed(selection.route, mode).then(function (saved) {
          selection.confirmed = saved;
        }, function (error) {
          if (selection.active || mode) props.reportFailure(error.message);
        }).then(function () {
          if (!selection.active || selection.revision !== revision) return;
          selection.displayed = selection.confirmed;
          redraw(n => n + 1);
        });
      }

      React.useEffect(function () {
        if (!selection) return;
        selection.active = true;
        update();
        return function () { selection.active = false; };
      }, [selection]);

      if (!selection) return null;
      var mode = selection.displayed || "standard";
      var label = speedLabel(mode) + " → " + speedLabel(nextSpeed(mode));
      return React.createElement("button", {
        type: "button", role: props.panel ? undefined : "menuitem", className: "cms-speed",
        title: label, "aria-label": label, "data-speed": mode,
        "data-ces-part": "speed", disabled: props.locked || !selection.displayed,
        onClick: function (event) {
          event.stopPropagation();
          if (!props.locked && selection.displayed) update(nextSpeed(selection.displayed));
        },
      }, React.createElement("svg", {
        width: 18, height: 18, viewBox: "0 0 20 20", "aria-hidden": true,
        stroke: "currentColor", strokeWidth: 1.35, strokeLinejoin: "round", strokeLinecap: "round",
        fill: mode === "standard" ? "none" : "currentColor",
      }, speedIcon(mode).map(function (path, i) {
        return React.createElement("path", { key: i, ...path });
      })));
    }

    // DS Bot replaces conversation.input.model. Its overlay owns the selected
    // details panel (which can differ from the chat visible behind it).
    var OVERLAY_SLOT = "shell.overlay";
    function botSelection(bot, includeOtherModels) {
      if (!bot || (bot.engine && bot.engine !== "dsh")) return null;
      var sessionId = bot.sessionId ?? bot.id;
      var ref = bot.model ?? bot.appliedModel;
      var slash = typeof ref === "string" ? ref.indexOf("/") : -1;
      if (!sessionId || slash <= 0) return null;
      // Only the first slash separates the provider. Gateway paths are model IDs.
      var model = ref.slice(slash + 1);
      return model && (includeOtherModels || /gpt/i.test(model)) ? { sessionId: sessionId, provider: ref.slice(0, slash), model: model } : null;
    }

    // A Bot's roster can point at a different session from the chat behind
    // the drawer. Translate its public model/effort actions to the same small
    // directory interface used by the Agent slider. Never retarget a late drag.
    function botDirectory(face, id, route, reasoning) {
      var roster = face.hooks.roster;
      var last, previous;
      var levels = reasoning.efforts;
      var hasDefault = levels.some(level => level.id === reasoning.defaultEffort);
      if (!hasDefault) reasoning = { ...reasoning, defaultEffort: PROVIDER_DEFAULT,
        efforts: [{ id: PROVIDER_DEFAULT, name: "Default" }].concat(levels) };
      var groups = [{ id: route.provider, models: [{ id: route.model, reasoning }] }];
      function current() {
        var state = roster.getSnapshot();
        var bot = state.byId?.[id];
        var live = botSelection(bot, true);
        if (!live || live.sessionId !== route.sessionId || live.provider !== route.provider ||
          live.model !== route.model) return null;
        return bot;
      }
      var directory = {
        async select(selection) {
          if (!current() || roster.getSnapshot().readOnly) throw new Error("Bot or model changed");
          var effort = selection.reasoningEffort === PROVIDER_DEFAULT ? null : selection.reasoningEffort;
          if (effort !== null && !levels.some(level => level.id === effort)) throw new Error("Unknown Bot effort");
          var result = await face.actions.updateBot(id, { effort });
          if (result === false) throw new Error("Bot effort was not saved");
          return result;
        },
      };
      return {
        getSnapshot() {
          var bot = current();
          if (!bot) return EMPTY_SNAPSHOT;
          if (last && previous === bot.effort) return last;
          previous = bot.effort;
          var selected = levels.some(level => level.id === bot.effort) ? bot.effort : undefined;
          last = { groups, current: { provider: route.provider, model: route.model, reasoningEffort: selected } };
          return last;
        },
        subscribe: listener => roster.subscribe(listener),
        directory: () => directory,
        dispose() {},
      };
    }

    function watchBotPanel(doc, onChange, unified) {
      var panel = null, mount = null, host = null, trigger = null, disabled;
      function removeHost() {
        if (!host) return;
        host.container.remove();
        clearEffortPreview(host.value);
        host.value.style.color = host.previous.valueColor;
        host.row.style.boxShadow = host.previous.boxShadow;
        cssVariable(host.menu, "--cms-effort-color", host.previous.accent);
        host = null;
      }
      function detach() {
        removeHost();
        mount?.remove();
        trigger?.removeAttribute("data-cms-heading");
        mount = trigger = null;
      }
      function scan() {
        panel = doc.querySelector('aside.bt-panel[data-view="details"]:not([aria-hidden="true"]):not([data-leaving])');
        var inline = panel?.querySelector(".bt-drawer-body .bt-drawer-model > .bt-model-inline");
        var button = inline?.querySelector(".bt-model-trigger");
        var title = inline?.parentNode.querySelector(".bt-section-title");
        var target = button && (unified ? inline : inline.querySelector(".bt-model-effort .bt-effort-label") || title);
        if (!target) {
          if (mount) { detach(); onChange(null); }
          return;
        }
        var changed = !mount || button !== trigger;
        if (changed) {
          detach();
          trigger = button;
          mount = doc.createElement("span");
          mount.className = unified ? "cms-bot-slot" : "cms-bot-speed";
        }
        if (mount.parentNode !== target) target.appendChild(mount);
        if (unified) {
          button.setAttribute("data-cms-heading", title?.textContent || "模型");
          var row = inline.querySelector(".bt-model-effort .bt-effort-bar");
          var value = row?.querySelector(".bt-effort-val");
          var track = row?.querySelector(".bt-effort-track");
          if (host && (host.row !== row || host.value !== value || !track || !row.contains(host.container))) {
            removeHost();
            changed = true;
          }
          if (value && track && !host) {
            var container = doc.createElement("div");
            container.className = "cms-bot-slider";
            row.appendChild(container);
            host = { row, menu: inline, value, container, previous: {
              accent: inline.style.getPropertyValue("--cms-effort-color"),
              valueColor: value.style.color, boxShadow: row.style.boxShadow,
            } };
            changed = true;
          }
        }
        if (changed || disabled !== button.disabled) {
          disabled = button.disabled;
          onChange({ mount, host, disabled, trigger });
        }
      }
      var observer = new window.MutationObserver(function (records) {
        if (panel?.isConnected && !records.some(r => panel.contains(r.target))) return;
        if (!panel && !records.some(r => r.target.matches?.("aside.bt-panel") ||
          Array.from(r.addedNodes || []).some(node => node.matches?.("aside.bt-panel") || node.querySelector?.("aside.bt-panel")))) return;
        scan();
      });
      scan();
      observer.observe(doc.body, { childList: true, subtree: true, attributes: true,
        attributeFilter: ["data-view", "aria-hidden", "data-leaving", "disabled"] });
      return function () {
        observer.disconnect();
        detach();
      };
    }

    function BotPanel({ face, id }) {
      var roster = face.hooks.roster;
      var snapshot = React.useSyncExternalStore(roster.subscribe, roster.getSnapshot);
      var bot = snapshot.byId?.[id];
      var unified = typeof face.actions.updateBot === "function";
      var selection = botSelection(bot, unified);
      var ref = selection && (bot.model ?? bot.appliedModel);
      var served = ref && snapshot.models?.find(model => model.ref === ref)?.reasoning;
      var [fetched, setFetched] = React.useState(null);
      React.useEffect(function () {
        if (!ref || !unified || served || typeof face.actions.efforts !== "function") return;
        var live = true;
        Promise.resolve().then(() => face.actions.efforts(ref)).then(function (value) {
          if (live) setFetched({ ref, value });
        }, function () { /* Keep the native slider if its catalog cannot be read. */ });
        return function () { live = false; };
      }, [face, ref, unified, !!served]);
      var reasoning = served || (fetched?.ref === ref ? fetched?.value : null);
      var source = React.useMemo(function () {
        if (selection && unified && reasoning?.efforts?.length) return botDirectory(face, id, selection, reasoning);
      }, [face, id, ref, selection?.sessionId, reasoning, unified]);
      var [panel, setPanel] = React.useState(null);
      var layout = React.useLayoutEffect || React.useEffect;
      layout(function () {
        if (!selection) { setPanel(null); return; }
        return watchBotPanel(document, setPanel, unified);
      }, [id, !!selection, unified]);
      // The compact heading only shows the model name. Keep the full
      // provider/route available on hover, including for duplicate names.
      layout(function () {
        var trigger = panel?.trigger;
        if (!unified || !ref || !trigger || trigger.hasAttribute("title")) return;
        trigger.setAttribute("title", ref);
        return function () {
          if (trigger.getAttribute("title") === ref) trigger.removeAttribute("title");
        };
      }, [panel?.trigger, ref, unified]);
      if (!panel || !selection) return null;
      var locked = !!snapshot.readOnly || !!panel.disabled;
      var speed = ReactDOM.createPortal(React.createElement(SpeedControl, {
        ...selection, panel: true, locked,
        reportFailure: function (message) { face.actions.notice(message); },
      }), panel.mount);
      if (!source || !panel.host) return speed;
      return React.createElement(React.Fragment, null, speed, React.createElement(CodexEffortSlider, {
        key: JSON.stringify(selection), sessionId: selection.sessionId, locked,
        panelHost: panel.host, botDirectory: source,
      }));
    }

    function BotOverlay({ face }) {
      var ui = face.hooks.ui;
      var id = React.useSyncExternalStore(ui.subscribe, function () {
        var state = ui.getSnapshot();
        return !state.view || state.view === "details" ? state.details : null;
      });
      return id ? React.createElement(BotPanel, { key: id, face: face, id: id }) : null;
    }

    function registerBotOverlay(slots) {
      if (!slots.entries || !slots.subscribe) return;
      var subscribe = listener => slots.subscribe(OVERLAY_SLOT, listener);
      var current = () => slots.entries(OVERLAY_SLOT).find(function (entry) {
        if (entry.options?.id !== "bot") return false;
        // Older renderers omit module. Their registrant is a minified loader class.
        return !entry.module || entry.module === "ds-bot" || entry.module === "ds-bot/client";
      });
      slots.inject(OVERLAY_SLOT, function () {
        return slots.register({ name: OVERLAY_SLOT, id: ENTRY_ID + "-bot", order: 51 }, function BotEntry() {
          var entry = React.useSyncExternalStore(subscribe, current);
          var face = React.useMemo(function () {
            // These are optional DS Bot sources. Do not interfere with a
            // different overlay or an unsupported version of the plugin.
            try {
              var props = entry?.inject?.();
              if (typeof props?.actions?.notice === "function" && [props.hooks?.roster, props.hooks?.ui]
                .every(s => typeof s?.getSnapshot === "function" && typeof s?.subscribe === "function")) return props;
            } catch {}
            return null;
          }, [entry]);
          return face ? React.createElement(BotOverlay, { face: face }) : null;
        });
      });
    }

    // Staged AgentTeams members have no child session yet. The captain and
    // team scope their names until the host sees a continuable descriptor.
    function teamMemberRoute(sessionId, teamId, memberName, ref) {
      var slash = typeof ref === "string" ? ref.indexOf("/") : -1;
      if (!sessionId || !teamId || !memberName || slash <= 0) return null;
      var model = ref.slice(slash + 1);
      return /gpt/i.test(model) ? { sessionId, teamId, memberName, provider: ref.slice(0, slash), model } : null;
    }

    function teamCaptain(editor, teamId, current) {
      var workspace = editor.closest("[data-agent-teams-workspace]");
      if (workspace) return workspace.getAttribute("data-session-id") || null;
      var consolePanel = editor.closest("[data-agent-teams-console]");
      if (consolePanel) {
        // A console can show a team from another workspace or conversation.
        var selected = consolePanel.querySelector('[data-console-team-key][aria-pressed="true"]');
        try {
          var key = JSON.parse(selected?.getAttribute("data-console-team-key"));
          if (Array.isArray(key) && key.length === 3 && key[2] === teamId &&
              typeof key[0] === "string" && typeof key[1] === "string" && key[1].trim()) return key[1];
        } catch {}
        return null;
      }
      return editor.closest("[data-agent-teams-activity]") ? current || null : null;
    }

    // All views of a member share one read and one confirmed value. Changing
    // a role, ticking boxes or receiving another plan snapshot never saves a tier.
    function createTeamSpeeds(send, refresh) {
      var records = new Map();
      // Collapsing the entire members section unmounts every card. A pending
      // write still belongs to its plan even with no visible controls.
      var writes = new Set();
      function saving(plan) {
        for (var route of writes) {
          if (route.sessionId === plan.sessionId && route.teamId === plan.teamId) return true;
        }
        return false;
      }
      function get(route) { return records.get(JSON.stringify(route)); }
      async function update(route, record, mode) {
        record.busy = true;
        record.saving = mode !== undefined;
        if (record.saving) writes.add(route);
        record.error = null;
        try {
          record.mode = await send(route, mode);
        } catch (error) {
          record.error = error.message;
        } finally {
          if (record.saving) writes.delete(route);
          record.busy = false;
          record.saving = false;
          if (record === get(route)) refresh();
        }
      }
      function sync(routes) {
        var active = new Set();
        for (var route of routes) {
          var key = JSON.stringify(route);
          active.add(key);
          if (records.has(key)) continue;
          var record = { mode: null, busy: false };
          records.set(key, record);
          update(route, record);
        }
        for (var old of records.keys()) if (!active.has(old)) records.delete(old);
      }
      function choose(routes, mode) {
        if (!SPEEDS.includes(mode)) return;
        for (var route of routes) {
          var record = get(route);
          if (record && !record.busy && (record.mode !== mode || record.error)) update(route, record, mode);
        }
        refresh();
      }
      return { sync, get, choose, saving };
    }

    function planTargets(editor, current) {
      var teamId = editor.closest("[data-team-id]")?.getAttribute("data-team-id");
      var captain = teamCaptain(editor, teamId, current);
      var targets = [], checked = [], members = [];
      function add(scope, routes, batch) {
        var picker = scope?.querySelector("[data-model-directory-status]");
        var button = picker?.querySelector("button[data-plan-model-trigger]");
        if (button && routes.length) targets.push({ picker, button, routes, batch });
      }
      if (captain && teamId) {
        for (var card of editor.querySelectorAll("[data-plan-member]")) {
          // The picker caption is a display name. The card header keeps the
          // exact provider/model in its title, even for collapsed members.
          var ref = card.querySelector("button[aria-controls] span[title]")?.getAttribute("title");
          var route = teamMemberRoute(captain, teamId, card.getAttribute("data-plan-member"), ref);
          if (!route) continue;
          members.push(route);
          add(card, [route], false);
          if (card.querySelector("[data-plan-member-select]")?.checked) checked.push(route);
        }
        add(editor.querySelector("[data-staged-batch-models]"), checked, true);
      }
      return { targets, members, sessionId: captain, teamId };
    }

    function TeamSpeedMenu({ target, store, Menu }) {
      var { button, routes, batch } = target;
      var [open, setOpen] = React.useState(false);
      var records = routes.map(store.get);
      var loading = records.some(r => r.busy && r.mode === null);
      var disabled = button.disabled || records.some(r => r.busy);
      var selected = records.every(r => r.mode === records[0].mode) ? records[0].mode : "mixed";
      var zh = /[\u4e00-\u9fff]/.test(button.getAttribute("aria-label") || "") ||
        /^zh/i.test(document.documentElement.lang);
      var label = batch ? (zh ? "已选 GPT 成员速度" : "Selected GPT speed") : (zh ? "速度" : "Speed");
      var caption = loading || !selected ? "…" : selected === "mixed" ? (zh ? "不同档位" : "Mixed") : speedLabel(selected);
      var hint = batch ? (zh ? "立即应用到勾选成员当前的 GPT 模型" : "Apply to the checked members’ current GPT models") :
        (zh ? "请求速度" : "Service tier");
      var errors = records.map((r, i) => r.error && (batch ? routes[i].memberName + " · " : "") + r.error).filter(Boolean);
      var h = React.createElement;
      var anchor = h("button", {
        type: "button", className: button.className, disabled, title: hint,
        "aria-busy": records.some(r => r.saving),
        "data-cms-team-speed": batch ? "batch" : "member", "data-speed": selected,
        "aria-haspopup": "menu", "aria-expanded": open, "aria-label": label + " · " + caption,
        onClick: () => setOpen(value => !value),
      }, h("span", { className: button.querySelector("span")?.className },
        h("span", null, label), h("strong", null, caption)),
        h("svg", { width: 12, height: 12, viewBox: "0 0 12 12", fill: "none", stroke: "currentColor",
          "aria-hidden": true, strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" },
          h("path", { d: open ? "M2.5 7.5 6 4l3.5 3.5" : "M2.5 4.5 6 8l3.5-3.5" })));
      return h(React.Fragment, null, h(Menu, {
        anchor, open: open && !disabled, portal: true, align: "end", compact: true,
        className: "cms-team-anchor", selectedId: selected,
        items: SPEEDS.map(id => ({ id, label: speedLabel(id) })),
        onSelect: id => { setOpen(false); if (!disabled) store.choose(routes, id); },
        onClose: () => setOpen(false),
      }), errors.length > 0 && h("span", { role: "alert", className: "cms-team-error" }, errors.join("\n")));
    }

    function watchTeamPlans(doc, sessions, store, render) {
      var mounts = new Map(), plans = new Map();
      var selector = "[data-staging-editor]";
      function currentSession() {
        var list = sessions?.getSnapshot();
        if (list && "current" in list) return list.current;
        return Object.values(list?.byId || {}).find(s => s.retainedBy?.mainView > 0)?.id;
      }
      var current = currentSession();
      function scan() {
        var next = new Map(), visible = [], members = [];
        plans.clear();
        for (var editor of doc.querySelectorAll(selector)) {
          var plan = planTargets(editor, current);
          plans.set(editor, plan);
          members.push(...plan.members);
          for (var target of plan.targets) {
            var mount = mounts.get(target.picker) || doc.createElement("div");
            mount.className = target.batch ? "cms-team-speed cms-team-batch" : "cms-team-speed";
            if (mount.parentNode !== target.picker) target.picker.appendChild(mount);
            next.set(target.picker, mount);
            visible.push({ ...target, mount });
          }
        }
        for (var [picker, node] of mounts) if (!next.has(picker)) node.remove();
        mounts = next;
        store.sync(members);
        render(visible);
      }
      function changed(event) {
        if (event.target.closest?.(selector)) scan();
      }
      // The native approve handler can immediately spawn a member. Never
      // replay a click or approve on the user's behalf while a write is pending.
      function guard(event) {
        var button = event.target.closest?.("[data-plan-approve]");
        if (!button) return;
        var plan = plans.get(button.closest(selector));
        if (plan && store.saving(plan)) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }
      var observer = new window.MutationObserver(records => {
        if (Array.from(plans.keys()).some(editor => !editor.isConnected) || records.some(r => {
          if (r.target.closest?.(".cms-team-speed")) return false;
          if (r.target.closest?.(selector)) return true;
          if (r.type === "attributes") return plans.size > 0 &&
            r.target.matches?.("[data-console-team-key],[data-team-id],[data-agent-teams-workspace]");
          return Array.from(r.addedNodes).some(n => n.matches?.(selector) || n.querySelector?.(selector));
        })) scan();
      });
      observer.observe(doc.body, { childList: true, subtree: true, attributes: true,
        attributeFilter: ["title", "data-team-id", "data-session-id", "aria-pressed", "checked", "disabled"] });
      doc.addEventListener("change", changed);
      doc.addEventListener("click", guard, true);
      var unsubscribe = sessions?.subscribe(() => {
        var next = currentSession();
        if (next === current) return;
        current = next;
        if (plans.size) scan();
      });
      scan();
      return function () {
        observer.disconnect();
        unsubscribe?.();
        doc.removeEventListener("change", changed);
        doc.removeEventListener("click", guard, true);
        for (var mount of mounts.values()) mount.remove();
        store.sync([]);
      };
    }

    function TeamOverlay({ sessions, Menu }) {
      var [targets, render] = React.useState([]);
      var redraw = React.useState(0)[1];
      var store = React.useMemo(() => createTeamSpeeds(queueSpeed, () => redraw(n => n + 1)), []);
      React.useEffect(() => watchTeamPlans(document, sessions, store, render), [sessions, store]);
      return React.createElement(React.Fragment, null, targets.map(target => ReactDOM.createPortal(
        React.createElement(TeamSpeedMenu, { key: JSON.stringify(target.routes), target, store, Menu }), target.mount)));
    }

    function registerTeamOverlay(ctx) {
      var slots = ctx.slots;
      if (!slots.entries || !slots.subscribe) return;
      var subscribe = fn => slots.subscribe(OVERLAY_SLOT, fn);
      var present = () => slots.entries(OVERLAY_SLOT).some(entry => entry.options?.id === "agent-teams-activity" &&
        (!entry.module || entry.module === "@nanmicoder/dsh-agent-teams" || entry.module === "@nanmicoder/dsh-agent-teams/client"));
      slots.inject(OVERLAY_SLOT, () => slots.register({ name: OVERLAY_SLOT, id: ENTRY_ID + "-teams", order: 81 }, function TeamEntry() {
        if (!React.useSyncExternalStore(subscribe, present)) return null;
        var Menu;
        try { Menu = require("@deepseek-ai/dsh-client-ui-primitives").Menu; } catch { return null; }
        return Menu ? React.createElement(TeamOverlay, { sessions: ctx.sessions?.list, Menu }) : null;
      }));
    }

    function apply(ctx) {
      installStyles();
      try {
        ctx.slots.inject(SLOT_NAME, function () {
          return ctx.slots.register(
            {
              name: SLOT_NAME,
              id: ENTRY_ID,
              order: ENTRY_ORDER,
              label: function () { return "Reasoning effort"; },
              // 会话 id 的第二条来路（标准 props 一般已经带了；两条都走 props.sessionId）。
              inject: function (sessionId) { return { sessionId: sessionId }; },
            },
            function SlotComponent(props) {
              return React.createElement(CodexEffortSlider, Object.assign({}, props, { __ctx: ctx }));
            },
          );
        });
        ctx.slots.inject(SPEED_SLOT, function () {
          return ctx.slots.register({
            name: SPEED_SLOT, id: ENTRY_ID + "-speed", order: 0,
            label: function () { return "Speed"; },
            inject: function (sessionId) {
              var store = ctx.modelDirectories.directoryFor(sessionId).store;
              return {
                directory: {
                  subscribe: listener => store.subscribe(listener),
                  current: () => store.getSnapshot().current,
                },
              };
            },
          }, SpeedButton);
        });
        registerBotOverlay(ctx.slots);
        registerTeamOverlay(ctx);
      } catch (error) {
        // 注册失败只意味着这块控件不出现，绝不能连累宿主输入区。
        try { console.error("[codex-model-selector] 插槽注册失败，控件不会出现：", error); } catch (e) { /* 忽略 */ }
      }
    }

    installStyles();

    exports.apply = apply;
    exports.inject = inject;
    // 离线测试用的接缝（纯函数 + 桥 + 组件本身）。运行时无副作用。
    exports.__internals = {
      CSS: CSS,
      SLOT_NAME: SLOT_NAME,
      ENTRY_ID: ENTRY_ID,
      PARTICLES: PARTICLES,
      ROW_PADDING_BLOCK: ROW_PADDING_BLOCK,
      EFFORT_ROW_LABELS: EFFORT_ROW_LABELS,
      CodexEffortSlider: CodexEffortSlider,
      botSelection: botSelection, botDirectory: botDirectory,
      teamMemberRoute, teamCaptain, createTeamSpeeds, planTargets, watchTeamPlans,
      createMenuBridge: createMenuBridge,
      findEffortRow: findEffortRow,
      firstSpanText: firstSpanText,
      levelsOf: levelsOf,
      manualLevels: manualLevels,
      sliderParts: sliderParts,
      syncParticleEffects: syncParticleEffects,
      paintPosition: paintPosition,
      resolveLevels: resolveLevels,
      modelOf: modelOf,
      effectiveEffortId: effectiveEffortId,
      indexOfLevel: indexOfLevel,
      indexFromPct: indexFromPct,
      pctFromIndex: pctFromIndex,
      detentTargetIndex: detentTargetIndex,
      DETENT_THIRD: DETENT_THIRD,
      energyFor: energyFor,
      speedFor: speedFor,
      particleCountFor: particleCountFor,
      starCountFor: starCountFor,
      starLayerOpacityFor: starLayerOpacityFor,
      starBrightnessFor: starBrightnessFor,
      starDurationFor: starDurationFor,
      starDelayFor: starDelayFor,
      starHash01: starHash01,
      STARFIELD_DURATION_MEAN: STARFIELD_DURATION_MEAN,
      STARFIELD_DURATION_FIXED: STARFIELD_DURATION_FIXED,
      STARFIELD_DURATION_SPREAD: STARFIELD_DURATION_SPREAD,
      STARFIELD_MIN: STARFIELD_MIN,
      GOLDEN_RATIO: GOLDEN_RATIO,
      MAX_SPEED_FACTOR: MAX_SPEED_FACTOR,
      readSettings: readSettings,
      writeSettings: writeSettings,
      normalizeSettings: normalizeSettings,
      atPersistentStop: atPersistentStop,
      studioColor: studioColor,
      mountStudio: mountStudio,
      carriedLevelIndex: carriedLevelIndex,
      schemaDefaults: schemaDefaults,
      motionMode: motionMode,
      motionParamsForMode: motionParamsForMode,
      tracePush: tracePush,
      dumpTrace: dumpTrace,
      traceClear: traceClear,
      installSettingsUi: installSettingsUi,
      openSettingsPanel: openSettingsPanel,
      SETTINGS_SCHEMA: SETTINGS_SCHEMA,
      SETTINGS_VERSION: SETTINGS_VERSION,
      SETTINGS_KEY: SETTINGS_KEY,
      SETTINGS_EVENT: SETTINGS_EVENT,
      MIN_HEIGHT_SLOTS: MIN_HEIGHT_SLOTS,
      fillColorFor: fillColorFor,
      fillBackgroundFor: fillBackgroundFor,
      valueColorFor: valueColorFor,
      isOffLevel: isOffLevel,
      findValueElement: findValueElement,
      findSeatEffort: findSeatEffort,
      knobOffsetOf: knobOffsetOf,
      KNOB_RADIUS: KNOB_RADIUS,
      KNOB_SIZE: KNOB_SIZE,
      TRACK_HEIGHT: TRACK_HEIGHT,
      BASE_SPEEDUP: BASE_SPEEDUP,
      ENERGY_START: ENERGY_START,
      ENERGY_END: ENERGY_END,
      clamp01: clamp01,
      installStyles: installStyles,
      // ── 连续运动引擎（导出是为了让测试能注入固定 dt 精确断言）──
      MOTION: MOTION,
      MOTION_REDUCED: MOTION_REDUCED,
      MOTION_FAST: MOTION_FAST,
      RELEASE_PROJECT_S: RELEASE_PROJECT_S,
      POINTER_SPEED_EMA: POINTER_SPEED_EMA,
      POINTER_STALE_S: POINTER_STALE_S,
      POINTER_SPEED_TAU: POINTER_SPEED_TAU,
      motionStep: motionStep,
      motionSettled: motionSettled,
      decayPointerSpeed: decayPointerSpeed,
      releaseIndexFor: releaseIndexFor,
      clampAbs: clampAbs,
    };

    return module.exports;
  },
});
