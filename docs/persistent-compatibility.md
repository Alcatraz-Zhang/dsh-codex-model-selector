# DSH 里的 Persistent 与同类插件

模型目录与本插件于 2026 年 12 月 31 日核对，同类插件沿用 12 月 30 日的版本。这里关注三个问题。谁在控制模型请求？当前轮结束后，谁会再开一轮？两个插件能否共用同一个模型菜单？

## 先看结论

有明显的功能重叠。星空滑条、∞ 档位、持续任务提示和本地等待都已有同类实现。这个项目适合希望在 **经典 Agent 和 DS Bot 用同一套控件，在 Responses 和 Chat Completions 路由上引导模型持续推进任务、改进方案并验证交付结果** 的用户。若需求是设定独立的验收人、跑满指定轮数，或用任意模型在会话空闲时继续工作，DSH Goal 或专门的任务管理插件更合适。

| 执行过程 | 本插件的行为 |
| --- | --- |
| 选中 ∞ | 按会话、供应商和模型分别保存选择。保留 DSH 的原始推理档位。 |
| 本轮的每次实际模型请求 | GPT-6.3 Astra 的 Responses 路由沿用 Codex 的 `disabled` 映射，其他受支持路由使用 DSH 目录里的最高档。按本轮状态加入工作指令和时间预算。速度独立。 |
| 工具执行与续接 | 根据工具结果检查假设、解决障碍和复验。依赖外部结果且暂无其他可做的工作时，可用本地时钟和等待工具。 |
| 到达停止条件 | 模型可随时完成。插件不发起第二次验收请求，不创建或续订 Goal，不改变文件权限，不在宿主外定时唤醒。 |
| 关闭 ∞ | 唤醒本地等待。下一次请求撤掉持续模式指令和覆盖，轻点 ∞ 恢复原档，向左拖动则使用新选中的档位。停止当前生成请用 DSH 的停止按钮。 |

## 与开源 Codex 的对应关系

核对的是 [openai/codex 的 cfbdbdc 提交](https://github.com/openai/codex/commit/cfbdbdcc4a6308425c91e70d30fca332f1bdd530)。本项目用 JavaScript 实现对应的 DSH 行为，保留 DSH 自己的传输、权限、会话、工具执行和错误处理。

[Codex 的选择器](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/tui/src/model_catalog.rs#L111-L117)检查每个模型声明的推理档。该提交[内置目录](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/models-manager/models.json#L4-L76)里有 15 个模型，只有 `gpt-6.3-astra` 列出了 `persistent`。[官方操作说明](https://learn.chatgpt.com/docs/long-running-work)也指定 GPT-6.3 Astra。其他模型即使包含持续执行提示文本，也不能据此判断支持这个协议。

DSH 目录通常只告诉插件有哪些手动档位。为避免把 `disabled` 发给普通 GPT，从 `1.5.1` 起，Responses 和 Azure Responses 路由只匹配完整 ID 或最后一个 `/` 后的 `gpt-6.3-astra`，忽略大小写。其他符合条件的路由使用本地持续执行指令和 DSH 最高档。这个规则只控制请求参数，不限制其他模型的 ∞，也不改变闪电的 `/gpt/i` 规则。

从 `1.5.2` 起，[随包提供的指令](../lib/persistent-instructions.js)来自上述提交的 [GPT-6.3 Astra 模型配置](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/models-manager/models.json#L87)。取 `model_messages.persistent_instructions` 中的 Persistence 与 Follow-through 两节，保留原文并清理行尾空格。更新时应按模型 ID 重新核对这两节及其前后的运行环境要求。来源与许可见 [NOTICE](../NOTICE)。

插件按当前轮注入指令，保留原有 Bot 人格、语言、工具权限和审批规则。时间预算由宿主配置决定，工具提示按请求中可见的声明生成。插件不要求调用 Codex 专有的进度工具，也不执行网关提供的指令文本。模型自查时假设用户说了「继续」，不会真的向会话写入这条消息。

| Codex 的公开实现 | 本插件的适配 |
| --- | --- |
| [Persistent 请求映射](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/protocol/src/openai_models/reasoning_effort.rs#L36-L37) | 仅 GPT-6.3 Astra 的 Responses 路由使用这项映射。请求使用 `reasoning.effort = "disabled"`，不发托管 `clock`、实验性 `reasoning.experimental.persistent` 或与之冲突的固定档位。 |
| [推理上下文](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/client.rs#L1375-L1380)和[并行工具设置](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/client.rs#L1557) | 本地模型明确声明 `use_responses_lite: true` 或 `useResponsesLite: true` 时，才额外写入 `context: "all_turns"` 并关闭并行工具调用。插件不启用 Lite 传输，不模拟 Codex 客户端请求头。 |
| [本轮指令与截止时间更新](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/context/world_state/persistent_mode.rs) | Chat Completions 将指令附在首条系统或开发者消息中。无状态 Responses 使用开发者消息，存储型 Responses 使用当次 `instructions`。同一请求中只注入一份。 |
| [时钟](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/current_time.rs)和[睡眠](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/sleep.rs) | 将 `clock.curr_time` 和 `clock.sleep` 适配为 DSH 函数 `codex_curr_time`、`codex_sleep`。时钟用 `YYYY-MM-DD HH:MM:SS UTC` 格式。等待返回 `elapsed_ms` 与 `reason`。插话唤醒，关闭 ∞ 结束等待，停止或卸载清理计时器。 |
| [时间提醒](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/context/current_time_reminder.rs)与[续期逻辑](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/session/time_reminder.rs#L416-L474) | 无状态请求在初次及后续有新输入的模型步骤附加本地时间，两次提醒至少相隔一秒。用上一段输入的摘要定位旧提示。压缩或工具可见性变化时重建提示，沿用本轮预算。提醒和续期均不单独发起请求。 |
| [模型时间配置](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/protocol/src/openai_models.rs#L703-L721) | 读取 `model_messages.persistent_turn_budget` 下的正整数 `budget_seconds`。给定预算后，`refresh_interval_seconds` 缺省、为空或为零会固定截止时间。仅使用数值，忽略网关提供的提示文本与截止时间模板。 |

DSH 通常不提供 Codex 的模型目录信息。本插件在缺少有效预算时采用[开源测试里的时间示例](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/tests/suite/snapshots/all__suite__scenarios__persistent_deadline_refreshes_during_an_unattended_turn.snap)，从本轮首次启用起给出 24 小时预算。仍在运行的任务满 12 小时后，在下一次模型请求时刷新。错过多个周期只按当前时间刷新一次。这个默认值由本插件选择，实际用量由网关和模型决定。插件没有模拟 Codex 专属的价格单位或费用预算，也不保证模型会一直工作到截止时间。等待工具会拒绝会超出当前预算的等待，其他工作由模型和 DSH 自身管理。

[OpenAI 的托管持续推理协议](https://developers.openai.com/api/docs/guides/persistent-reasoning)要求省略固定 effort，设置 `reasoning.experimental.persistent.deadline` 并提供托管 `clock`。本插件 `1.3.0` 采用过这一协议。从 `1.4.0` 起，插件不依赖服务端的 `reasoning_deadline` 或时钟事件。模型请求仍需通过网关，第三方适配器可能拒绝 `disabled`。插件不探测、不重试、不切换到其他协议。

## Codex 什么时候会继续，什么时候会停

[开源终端的命令分派](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/tui/src/chatwidget/slash_dispatch.rs#L528-L542)在 Persistent 可用时，会把单独输入的 `/goal` 交给 [Persistent 的模型选择逻辑](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/tui/src/chatwidget/model_command.rs#L187-L219)。这个入口只开启模式。带参数的 [`/goal <目标>`](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/tui/src/chatwidget/slash_dispatch.rs#L1162-L1186)另走目标管理逻辑。官方测试既断言切换模式时[没有提交任务](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/tui/src/chatwidget/tests/slash_commands.rs#L1068-L1084)，也在[关闭 Goals 的条件下验证了工作和睡眠状态](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/tui/src/chatwidget/tests/slash_commands.rs#L1128-L1146)。

| 场景 | 开源 Codex 的处理 |
| --- | --- |
| 有工作可做 | 根据模型设置加入[持续执行指令](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/session/world_state.rs#L462-L469)和时间预算。工具结果或待处理输入可触发[同一轮中的下一步](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/session/turn.rs#L887-L927)。[Sleep](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/sleep.rs#L101-L131) 保持当前工具调用，等计时结束或用户输入。 |
| 模型提前给出最终回答 | 没有后续工作时进入[停止检查](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/session/turn.rs#L1059-L1113)。配置的 Stop hook 可提供继续工作的提示。单独开启 Persistent 没有内置的逐项验收保证，时间预算也不强制跑满。 |
| 连接中断、服务端明确截断 | 通用的[传输恢复策略](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/responses_retry.rs#L143-L196)根据错误和配置决定是否重试。服务端明确返回的 [`ResponseIncomplete`](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/responses_retry.rs#L68-L80) 会[直接作为终止错误返回](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/session/turn.rs#L2408-L2420)。断流、明确的未完成响应和正常结束是不同情况。 |
| 另有活跃的线程 Goal | [独立的 Goal 扩展](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/ext/goal/src/extension.rs#L186-L207)在空闲时检查目标，满足[续轮条件](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/ext/goal/src/runtime.rs#L443-L507)才会开新一轮。不可重试或重试耗尽时，它会[阻止目标反复续轮](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/ext/goal/src/extension.rs#L429-L449)，避免重复消耗。 |

这些结论限于上述开源客户端版本。可以从中确认本地控制流程，无法据此推断 OpenAI 托管服务的内部调度，也无法保证某个模型会正确判断任务完成。

## DSH 的档位选择

DSH 的 [pi-ai 适配器](https://unpkg.com/@deepseek-ai/dsh-llm-pi-ai@0.4.0-rc.2/src/adapter.ts)在发请求前校验档位。无条件传 `max` 可能在本地触发 `UNSUPPORTED_REASONING_EFFORT`。自 `1.5.1` 起，所有 Chat Completions 和除 GPT-6.3 Astra 之外的 Responses 路由都从[模型目录](https://unpkg.com/@deepseek-ai/dsh-llm-pi-ai@0.4.0-rc.2/src/models.ts)选择最高有效手动档，只替换这次调用的 `reasoningEffort`，由 pi-ai 处理供应商映射。Chat 的工作指令随首条系统消息发送，时间预算续期时才更新窗口时间，避免每次工具返回都改动开头的时间戳。

合入原滑条 2.0.8 后，开发分支的滑条与请求适配都按强度排列已知档位。即使目录按 `high, low, medium` 返回，∞ 也会选 `high`。供应商自定义档位保留原位置，例如 `high, low, expert` 排序后为 `low, high, expert`，∞ 会使用最右侧的 `expert`。这不会改动 DSH 的模型目录或已保存的手动档位。

以下结果来自 DSH `0.4.0-rc.2` 和 pi-ai `1.12.0` 内置模型的离线请求截取。每一项都与同一模型手选最高档的请求做了比较。没有访问付费服务。

| 模型样本 | 最高档 | 请求中的推理控制 |
| --- | --- | --- |
| GPT-6.3 Astra | Max | `reasoning.effort = "disabled"`（Codex 兼容映射） |
| GPT-6.2 Astra、GPT-6.2 Sol | Max | `reasoning.effort = "max"` |
| GPT-5.5 | XHigh | `reasoning.effort = "xhigh"` |
| Kimi K2.6 | High | `thinking.type = "enabled"` |
| Qwen3.7 Plus（qwen-token-plan） | High | `enable_thinking = true` |
| DeepSeek V4 Pro | Max | `thinking.type = "enabled"` 和 `reasoning_effort = "max"` |
| Grok 4.3 | XHigh | `reasoning.effort = "xhigh"` |

最高档只代表当前路由向 DSH 声明的上限。网关可能把同一 ID 分配给不同模型。尤其是 `auto/auto/gpt-6.3-astra` 的 Responses 路由仍会走 `disabled` 分支，插件看不到下一跳，无法保证第三方模型的实际思考行为。

## DS Bot 中的 Persistent

普通 Bot 会话可独立使用 ∞。[DS Bot 0.4.15](https://unpkg.com/ds-bot@0.4.15/src/host/tools.js) 和 [0.5.0-alpha.2](https://unpkg.com/ds-bot@0.5.0-alpha.2/src/host/tools.js) 隐藏 `create_goal`、`get_goal`、`update_goal` 并阻止普通会话运行原生 Goal。选择器保留 Bot 人格和工具权限，不恢复这些工具，不接管群组目标，也不自动切换到经典 Agent。模型可以在本轮推进任务、检查成果和等待。提交最终回答后，∞ 本身不会再唤醒模型。

下表适用于通过 DSH 的 pi-ai 适配器使用 ∞、允许这两个插件工具的普通 Bot。安装默认值取自各版 `cordis.patch.yml`，调用方式按各版的工具列表和脚本绑定核对。

| DS Bot 版本 | 安装默认设置 | 如何调用 `codex_curr_time` 和 `codex_sleep` |
| --- | --- | --- |
| [0.4.15](https://unpkg.com/ds-bot@0.4.15/cordis.patch.yml) | 关闭 Code Mode | `off`、`hybrid` 可直接调用，`code-only` 通过 `run_code` 调用。旧版 [`script` 的过滤规则](https://unpkg.com/ds-bot@0.4.15/src/host/code-mode/sdk-gen.js)会同时略过这两个工具，需等待时建议使用 `off` 或 `hybrid`。 |
| [0.5.0-alpha.2](https://unpkg.com/ds-bot@0.5.0-alpha.2/cordis.patch.yml) | `layered` | `off`、`hybrid` 可直接调用，`layered`、`script`、`code-only` 都能通过 [`run_code`](https://unpkg.com/ds-bot@0.5.0-alpha.2/src/host/code-mode.js) 调用。 |

工具不可用时，持续执行与自查指令仍生效。只有实际执行 `codex_sleep` 才会显示 **Resting**。脚本超时、手动停止、插话或关闭 ∞ 都可能提前结束等待。Bot 的后台完成通知和定时任务仍由 Bot 管理，可能另外触发模型请求。

## 经典 Agent 与 Goal

开启 ∞ 不会自动创建目标。从 `1.5.3` 起，插件也不再用提示词禁止模型创建或管理 Goal。经典 Agent 提供[原生 Goal 工具](https://unpkg.com/@deepseek-ai/dsh-tool-goal@0.4.0-rc.2/src/index.ts)时，模型可以根据用户直接提出的长期任务决定是否调用 `create_goal`。需要明确跨轮执行时，可在经典 Agent 直接使用 `/goal <目标>`。

### 已有 Goal 时如何等待

DSH 的 [Goal Round Driver](https://unpkg.com/@deepseek-ai/dsh-goal-round-driver@0.4.0-rc.2/src/index.ts)在会话空闲、目标仍为 `active` 且 `armed`、没有竞争输入、子任务和轮数等条件允许时安排下一轮。直接调用 `codex_sleep` 会让会话保持运行。DS Bot 的 `run_code` 可能先返回脚本运行状态，脚本内的等待还在进行。此时[选择器](../lib/sleep.js)使用 [DSH 工具事件](https://unpkg.com/@deepseek-ai/dsh-tools@0.4.0-rc.2/src/events.ts)和 [Agent 生命周期](https://unpkg.com/@deepseek-ai/dsh-agent-loop@0.4.0-rc.2/src/agent.ts)处理以下情况。

| 时机 | 行为 |
| --- | --- |
| `tools/post-execute` | 只等待发起该次 Sleep 的外层 `run_code`，使等待期间的插话能被下一步直接读取。 |
| `agent/pre-step` | 若仍在等待，推迟空输入的工具续接和纯自动 Goal 消息。用户输入仍交给 DSH 处理。 |
| `agent/turn-stopping` | 只要该 Agent 的本地计时器还在运行，就暂缓本轮正常收尾，避免进入空闲状态。 |
| 到期、插话、关闭 ∞ 或取消 | 释放等待。用户暂停 Goal 后，插件不会把它重新激活。异常退出、实际结束或卸载时清理计时器。 |

插件不修改 Goal 的目标、轮数、版本或激活状态，也不丢弃队列中的消息。没有正在执行的 `codex_sleep` 时，模型提交最终回答后，仍生效的 Goal 可以马上续轮。**关闭 ∞ 不会暂停独立的 Goal。** 本地等待无法控制其他插件的轮询、外部定时器或脚本结束通知。

[离线回归测试](../test/goal.integration.mjs)加载实际的 Cordis、Goal Round Driver 和可选的 DS Bot 脚本管理器。用模拟的会话、目标和时钟检查 30 分钟等待期间没有排入下一轮，到期后仍激活的目标可正常续轮，手动暂停的目标保持暂停。

### 其他插件能否避免反复检查实验

| 插件 | 等待机制 | 如果模型只报告「还在运行」就结束本轮 |
| --- | --- | --- |
| [dsh-responses-persistent 0.4.4](https://unpkg.com/dsh-responses-persistent@0.4.4/clock.js) | `clock__sleep` 本地等待 1 毫秒到 12 小时，输入可唤醒。 | 自身不创建 Goal。未调用等待时，单靠此插件不会再次检查。 |
| [@supaaa/dsh-persistent-mode 0.6.0](https://unpkg.com/@supaaa/dsh-persistent-mode@0.6.0/src/wait.js) | 可选 `persistent_wait`，1 到 3600 秒，检查剩余预算。 | 结合 Goal 和验收规则。目标仍生效时可续轮，未调用等待时没有固定的实验轮询间隔。 |
| [dsh-codex-persistent 1.3.0](https://unpkg.com/dsh-codex-persistent@1.3.0/host.js) 和 [dsh-codex-continuity 2.1.3](https://github.com/guishen101/dsh-codex-continuity/blob/main/lib/index.js) | 分别设置时间、轮数或用量预算。 | 预算可限制消耗，未保证相邻两次检查之间的最短间隔。 |
| [ZeZhizhan/dsh-persistent-mode 0.2.0](https://github.com/ZeZhizhan/dsh-persistent-mode/blob/main/src/host.js#L210-L245) | 看下一步标记、复核结果及限制，使用 Goal 或追加输入。 | 可在无进展等条件下停止。没有实验状态变化才唤醒的保证。 |

核对的版本里没有发现通用的「本地监听实验文件或进程，状态变化后才请求模型」机制。本插件优先提示使用任务自身的等待工具，其次在同一轮里调用 `codex_sleep`。只开 ∞ 时，即使模型过早交卷也不会自动补发一条消息。若必须保证跨进程或跨重启监控，可由实验程序发出明确的完成事件，或使用独立的定时检查任务。

## 和两个上游的差异

- [Microqian2th/dsh-codex-effort-slider 2.0.8](https://github.com/Microqian2th/dsh-codex-effort-slider/tree/v2.0.8) 已有可选的 Persistent 滑条和 ∞。在 High 打开 ∞，模型仍用 High。可选联动的 [beginGoal](https://github.com/Microqian2th/dsh-codex-effort-slider/blob/v2.0.8/lib/client.js#L2565-L2594) 只在输入框插入原生 `/goal` 标记，用户填写并发送后目标才启动。本插件使用本地时间预算，按协议选择推理参数，不操作输入框。
- [tlsneo/dsh-gpt-fastmode 0.3.0](https://github.com/tlsneo/dsh-gpt-fastmode/blob/main/index.js) 负责请求速度，Fast 映射为 `priority`。本插件按网关约定发送 `fast` 或 `ultrafast`。速度和持续推理可以分别调整，普通模型菜单、DS Bot 和 Agent Teams 沿用各自的速度设置。

## 名称带 Persistent 的市场项目

核对了 [dshmarket 1.89.3](https://www.npmjs.com/package/dshmarket/v/1.89.3) 使用的 [公开目录仓库](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 和 [dsh-plugin-catalog 2026.1230.43594](https://www.npmjs.com/package/dsh-plugin-catalog/v/2026.1230.43594)。该快照含 18,281 项，目录标注更新日为 12 月 29 日。按名称不区分大小写查到 5 项。在线目录会变动，第三方源与手动安装的项目也可能不同。

| 项目与核对版本 | 实现 | 与本插件同时启用时 |
| --- | --- | --- |
| [NekogamiJam/dsh-responses-persistent](https://github.com/NekogamiJam/dsh-responses-persistent) 0.4.4 | 在 [传输层](https://unpkg.com/dsh-responses-persistent@0.4.4/transport.js) 处理 Responses 请求。[请求改写](https://unpkg.com/dsh-responses-persistent@0.4.4/codex.js) 会移除托管 clock，改用 effort=disabled、context=all_turns、开发者提示和本地时钟。工作满 12 小时后可刷新 24 小时窗口。 | **功能高度重叠**。同时开启会重复注入指令和时钟，可能覆盖推理参数。本插件使用 DSH 适配器，普通路由不强制写入 `all_turns`。同一路由只开一个持续模式。 |
| [gaiyinxiarui/dsh-codex-persistent](https://github.com/gaiyinxiarui/dsh-codex-persistent) 1.3.0 | [宿主代码](https://unpkg.com/dsh-codex-persistent@1.3.0/host.js) 注册提示段，可启用自动 Goal、轮数及实际时间预算，并有自己的权限预设。 | 会叠加任务要求，单轮结束后 Goal 也可能再开一轮。单独核对授权和用量上限。 |
| [ZeZhizhan/dsh-persistent-mode](https://github.com/ZeZhizhan/dsh-persistent-mode/blob/main/src/host.js) 0.2.0 | 从下一步标记判断是否继续，借助原生 Goal 或 steer 续接，还能调用模型做独立复核和有限次返工。 | 复核和续跑可能产生额外调用。只想使用单轮持续模式时，关掉自动续跑。市场安装目标是这个 GitHub 仓库，作者另以 `dsh-zezhizhan-persistent-mode` 作为 npm 发行名。 |
| [gusu45/dsh-wechat-persistent](https://github.com/gusu45/dsh-wechat-persistent) | 微信用户与长期会话的映射。 | 名称相近，主要功能不重叠。 |
| [sanjusss/ssh-persistent](https://github.com/sanjusss/ssh-persistent) | SSH 会话复用与主机管理。 | 名称相近，主要功能不重叠。 |

**冲突检查的边界**　仅在 ∞ 生效时，若当前会话的可见工具或请求里同时存在上述 0.4.4 版两个[本地时钟工具](https://unpkg.com/dsh-responses-persistent@0.4.4/clock.js)的名称和完整描述，插件会在请求发出前提示选择一个持续模式。单个同名工具不会触发。其他版本、更改过的描述、隐藏的工具或其他请求改写器可能无法识别。检查不扫描插件目录、不改其他插件配置，也不切换档位或重试。

## 还会遇到哪些相似的界面和包名

| 项目 | 关键差异 |
| --- | --- |
| [guishen101/dsh-codex-continuity](https://github.com/guishen101/dsh-codex-continuity) 2.1.3 | 星空滑条和 ∞ 很相近。宿主在收到用户消息后用 DSH Goal 续轮，可设时间或 Token 预算。 |
| [SunkDiagram1865/dsh-plugin-codex-slider](https://github.com/SunkDiagram1865/dsh-plugin-codex-slider/blob/main/client.js) 1.2.19 | ∞ 锁定模型最高档，换模型后仍选该模型的最高档。闪电和滑条外观也相似。 |
| [lizilong1993/dsh-unlimited-effort](https://github.com/lizilong1993/dsh-unlimited-effort) 0.5.0 | 最高档出现 ∞，开启后追加可配置的提示文本。 |
| [@delthin/dsh-codex-bridge](https://github.com/Delthin/dsh-plugins/tree/main/packages/codex-bridge) 0.2.2 | 读取模型目录里的 persistent_turn_budget 和 persistent_instructions，使用本地 codex_clock。其加速请求可写入 priority，可能与本插件的 fast 或 ultrafast 相互覆盖。 |

还查阅了目录外的同类项目。[wdj-ffv/dsh-persistent-slider](https://github.com/wdj-ffv/dsh-persistent-slider/blob/main/lib/client.js) 3.0.0 也基于原滑条开发，通过 `remote.goals` 设置目标、验收条件和轮数。[npm 的 dsh-persistent-mode 0.1.1](https://www.npmjs.com/package/dsh-persistent-mode/v/0.1.1) 来自另一项目，以 `persistent_start` 管理后续轮次，与上表的 ZeZhizhan 仓库不同。[@supaaa/dsh-persistent-mode 0.6.0](https://www.npmjs.com/package/@supaaa/dsh-persistent-mode/v/0.6.0) 结合 Goal、预算和工具证据。另有 [dsh-persistent-memory](https://www.npmjs.com/package/dsh-persistent-memory) 做跨会话记忆。

## 组合使用建议

1. 同一份 DSH 配置中，只启用一个接管模型菜单或推理滑条的插件，以免重复挂载。尤其注意原版滑条与其他同源 Fork。
2. 同一条路由只让一个插件改写持续推理和时钟。速度也尽量只交给一个插件写入，避免 fast、ultrafast、priority 相互覆盖。
3. 需要跨轮执行时，可在经典 Agent 查看当前 Goal 并设置轮数上限。DS Bot 的脚本完成通知、已有 Goal、其他插件的独立复核都可能增加请求次数。关闭本插件的 ∞ 不会取消它们。

以上是基于目录、公开源码和指定版本发布包的静态比较。冲突保护使用对应工具声明和真实 DSH 适配器验证。没有把所有第三方插件逐对混装，无法据此保证兼容性、市场收录或功能唯一性。
