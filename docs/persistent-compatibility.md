# DSH 里的 Persistent 与同类插件

核对日期为 2026 年 12 月 30 日。这里关注三个问题。谁在控制模型请求？当前轮结束后，谁会再开一轮？两个插件能否共用同一个模型菜单？

## 先看结论

有明显的功能重叠。星空滑条、∞ 开关、持续任务提示和本地等待都已有同类实现。这个项目适合希望在 **经典 Agent 和 DS Bot 用同一套控件，在 GPT Responses 路由上用本地工具管理当前任务的等待与时间预算** 的用户。若需求是设定独立的验收人、跑满指定轮数，或用任意模型在会话空闲时继续工作，DSH Goal 或专门的任务管理插件更合适。

| 执行过程 | 本插件的行为 |
| --- | --- |
| 选中 ∞ | 分会话、供应商和模型保存开关。保留 DSH 的原始推理档位。 |
| 本轮的每次实际模型请求 | 沿用 Codex 的 `reasoning.effort = "disabled"` 映射，按本轮状态加入开发者指令、截止时间和 UTC 提醒。速度独立。 |
| 工具执行与续接 | 优先使用对应任务本身的等待机制。在 DSH 内通过 `codex_curr_time` 查看 UTC 时间，用 `codex_sleep` 定时等待或响应插话。 |
| 到达停止条件 | 模型可随时完成。插件不发起第二次验收请求，不创建或续订 Goal，不改变文件权限，不在宿主外定时唤醒。 |
| 关闭 ∞ | 唤醒本地等待。下一次请求撤掉持续模式指令和覆盖，继续使用原档位。停止当前生成请用 DSH 的停止按钮。 |

## 与开源 Codex 的对应关系

核对的是 [openai/codex 的 cfbdbdc 提交](https://github.com/openai/codex/commit/cfbdbdcc4a6308425c91e70d30fca332f1bdd530)。本项目用 JavaScript 实现对应的 DSH 行为，保留 DSH 自己的传输、权限、会话、工具执行和错误处理。

| Codex 的公开实现 | 本插件的适配 |
| --- | --- |
| [Persistent 请求映射](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/protocol/src/openai_models/reasoning_effort.rs#L36-L37) | UI 仍显示 Persistent。请求使用 `reasoning.effort = "disabled"`，不发托管 `clock`、实验性 `reasoning.experimental.persistent` 或与之冲突的固定档位。 |
| [推理上下文](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/client.rs#L1375-L1380)和[并行工具设置](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/client.rs#L1557) | 本地模型明确声明 `use_responses_lite: true` 或 `useResponsesLite: true` 时，才额外写入 `context: "all_turns"` 并关闭并行工具调用。插件不启用 Lite 传输，不模拟 Codex 客户端请求头。 |
| [本轮指令与截止时间更新](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/context/world_state/persistent_mode.rs) | 本轮首次请求使用自行编写的 DSH 指令，保留 Bot 人格和权限。只提示当前可用的工具。新预算生效时只追加替换截止时间的说明。 |
| [时钟](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/current_time.rs)和[睡眠](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/sleep.rs) | 将 `clock.curr_time` 和 `clock.sleep` 适配为 DSH 函数 `codex_curr_time`、`codex_sleep`。时钟用 `YYYY-MM-DD HH:MM:SS UTC` 格式。等待返回 `elapsed_ms` 与 `reason`。插话唤醒，关闭 ∞ 结束等待，停止或卸载清理计时器。 |
| [时间提醒](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/context/current_time_reminder.rs)与[续期逻辑](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/session/time_reminder.rs#L416-L474) | 无状态请求在初次及后续有新输入的模型步骤附加本地时间，两次提醒至少相隔一秒。用上一段输入的摘要定位旧提示。压缩或工具可见性变化时重建提示，沿用本轮预算。提醒和续期均不单独发起请求。 |
| [模型时间配置](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/protocol/src/openai_models.rs#L703-L721) | 读取 `model_messages.persistent_turn_budget` 下的正整数 `budget_seconds`。给定预算后，`refresh_interval_seconds` 缺省、为空或为零会固定截止时间。仅使用数值，忽略网关提供的提示文本与截止时间模板。 |

DSH 通常不提供 Codex 的模型目录信息。本插件在缺少有效预算时采用[开源测试里的时间示例](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/tests/suite/snapshots/all__suite__scenarios__persistent_deadline_refreshes_during_an_unattended_turn.snap)，从本轮首次启用起给出 24 小时预算。仍在运行的任务满 12 小时后，在下一次模型请求时刷新。错过多个周期只按当前时间刷新一次。这个默认值由本插件选择，实际用量由网关和模型决定。插件没有模拟 Codex 专属的价格单位或费用预算，也不保证模型会一直工作到截止时间。等待工具会拒绝会超出当前预算的等待，其他工作由模型和 DSH 自身管理。

[OpenAI 的托管持续推理协议](https://developers.openai.com/api/docs/guides/persistent-reasoning)是本插件 `1.3.0` 的旧实现。`1.4.0` 不依赖服务端的 `reasoning_deadline` 或时钟事件。模型请求仍需通过网关，第三方适配器可能拒绝 `disabled`。插件不探测、不重试、不切换到其他协议。

[Codex 的长任务说明](https://learn.chatgpt.com/docs/long-running-work)介绍了 Persistent 和 `/goal`。DSH 有独立的 Goal 服务与 [Goal Round Driver](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/goal/goal-round-driver)。即使本插件的 ∞ 已关闭，用户之前创建的 DSH Goal 仍可能继续工作。

## 和两个上游的差异

- [Microqian2th/dsh-codex-effort-slider 2.0.8](https://github.com/Microqian2th/dsh-codex-effort-slider/tree/v2.0.8) 已有可选的 Persistent 滑条和 ∞。在 High 打开 ∞，模型仍用 High。可选联动的 [beginGoal](https://github.com/Microqian2th/dsh-codex-effort-slider/blob/v2.0.8/lib/client.js#L2565-L2594) 只在输入框插入原生 `/goal` 标记，用户填写并发送后目标才启动。本插件使用本地时间预算，在支持的 Responses 请求中映射 Persistent，不操作输入框。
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
3. 如需跨轮执行，另行明确启动 Goal 并设置上限。DS Bot 的脚本完成通知、已有 Goal、其他插件的独立复核都可能增加请求次数。关闭本插件的 ∞ 不会取消它们。

以上是基于目录、公开源码和指定版本发布包的静态比较。冲突保护使用对应工具声明和真实 DSH 适配器验证。没有把所有第三方插件逐对混装，无法据此保证兼容性、市场收录或功能唯一性。
