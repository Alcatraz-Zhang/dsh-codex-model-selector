# 开发与验证

[回到首页](../README.md) · [使用指南](usage.md) · [兼容性说明](persistent-compatibility.md)

纯 JavaScript，无需构建，也没有额外运行时依赖。使用 Node.js 22 或更新版本。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行客户端、宿主存储、请求、等待与取消测试，不访问供应商 |
| `npm run test:dsh -- /path/to/host` | 使用已安装的 DSH 适配器、pi-ai、Cordis 和 Goal 调度器，离线检查两种协议、工具续接、错误传递、等待到期和手动暂停。需要 Node.js 22.14 或更新版本。可再传入解包后的 `ds-bot` 目录，检查 Code Mode 工具绑定和后台脚本管理器。 |
| `npm run preview` | 将滑条、设置、示例模型和动效资源打包为可离线打开的单文件 `preview/panel.html` |
| `pwsh -NoProfile -File test/install-upgrade.ps1` | 在临时 profile 验证安装、跨目录升级和卸载 |
| `npm run pack` | 在 Windows PowerShell 中生成 `dist/` 下的安装包 |
| `pwsh -NoProfile -File pack-dist.ps1` | 使用 PowerShell 7 打包 |
| `npm pack` | 生成 npm 压缩包 |

[客户端](../lib/client.js)使用 DSH 的 `conversation.input.model.options` 插槽呈现闪电，通过 `conversation.input.right` 定位当前会话的推理行。两者通过菜单上的 CSS 变量共享当前帧颜色。设置通过 DSH 已认证的连接传给[宿主](../lib/index.js)。原有的 `codex_model_selector` 域保存速度，独立的 `codex_model_selector_reasoning` 域保存 Persistent 开关。

[请求适配](../lib/bridge.js)依赖 DSH 的 pi-ai 适配器内部方法 `streamWithSnapshot`，在单次对话请求的 `onPayload` 中写入顶层参数。标题等标记了其他用途的请求不受影响。若没有可用的 pi-ai 适配器，保存加速设置会显示错误。DSH 更新内部接口后可能需要适配。

[推理适配](../lib/reasoning.js)从请求使用的模型快照读取 `api` 和 `reasoning.efforts`。通用模式按滑条的排序规则取最右侧有效手动档的原始 ID。无状态 Responses 请求保留加密推理记录，按本轮 `AbortSignal` 与路由关联本地预算。通过输入前缀摘要确定先前的指令和时间提醒应放回哪里，避免插话时移动原有消息。历史压缩后沿用当前预算，按新上下文重建提示。插件不保存第二份聊天记录。路由切到不支持的协议或不再提供手动推理档时，插件会暂停不兼容的选择。

等待状态通过 DSH 已认证的本地连接按会话和路由推送，只包含剩余毫秒数。前台控件在 ∞ 生效时订阅，倒计时由客户端绘制，无需轮询模型。连接不支持流式响应时，倒计时可能不显示，不影响工具执行。

DS Bot 通过 DSH 的 `shell.overlay` 提供当前 Bot 与模型目录。本插件复用同一个滑条组件，普通档位通过 Bot 的 `updateBot` 保存。DS Bot 会将请求中的会话 ID 改写为缓存键。插件通过本次请求的 `AbortSignal` 找回原会话 ID，使共享缓存的会话仍能分别记住速度与模式。原始 ID 不会被本插件写入上游请求。

Agent Teams 在批准计划时才创建成员会话。本插件在计划审查页挂载 DSH 原生 `Menu`，单独保存速度。派发任务时，宿主从 DSH 的子会话记录读取队长和 `agent-teams:<团队 ID>:<成员名>`，按实际模型匹配速度。若 Agent Teams 更改界面结构或成员标识格式，可能需要更新适配。

本版在 DSH Web `0.2.2-rc.5`、`0.3.0-rc.5`、[`0.4.0-rc.2`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.2)、[`0.4.1-alpha.1`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.1-alpha.1) 上验证，并检查了 `ds-bot@0.4.15` 和 `ds-bot@0.5.0-alpha.2` 的详情面板。截图来自真实组件和示例数据。请求测试使用本地模拟网关，覆盖 Chat Completions、Responses 及持续推理工具续接。实际供应商支持情况以服务端返回为准。

## 滑条与 Persistent

[开源 Codex 的模型目录](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/models-manager/models.json#L48-L76)将 Persistent 列为 Astra 的最后一个推理选项。[终端的切换逻辑](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/tui/src/chatwidget/model_command.rs#L191-L219)会保留进入前的选择。该提交未提供桌面 App 的滑条组件。这里的拖动、吸附和动效由本插件实现。

UI 在原生档位之后增加一个本地位置，按两个圆心的中点区分最高档和 ∞，拖动中保留少量回差。原生档位的位置保持固定。松手到 ∞ 时只写入本地偏好。从 ∞ 拖回手动档时先关闭本地模式，再向当前会话的目录提交所选档位。操作切换模型或会话后，旧请求不能写入新路由。手动档位和本地模式通过同一队列串行保存。

## 协议与交互参考

- [Codex 模型与推理等级](https://learn.chatgpt.com/docs/models) 和 [Persistent 模式交互](https://learn.chatgpt.com/docs/long-running-work)
- [Codex 的请求参数](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/client.rs#L1361-L1380)、[时间预算更新](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/session/time_reminder.rs#L424-L448)、[本地时钟](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/current_time.rs)和[等待工具](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/sleep.rs)
- [Codex 持续模式指令的启停](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/context/world_state/persistent_mode.rs) 和 [DSH 中的适配说明](persistent-compatibility.md)。
- [DSH 原生等待工具](https://github.com/deepseek-ai/deepseek-harness/blob/main/packages/subagent/tool-subagent-control/src/wait-agent.ts) 和 [智能体团队协作](https://github.com/deepseek-ai/deepseek-harness/blob/main/packages/team/tool-agent-team/src/index.ts)

## 来源与许可证

- 最初基于 [Microqian2th/dsh-codex-effort-slider](https://github.com/Microqian2th/dsh-codex-effort-slider) 2.0.4 开发。本插件 1.6.0 已同步至 [2.0.8](https://github.com/Microqian2th/dsh-codex-effort-slider/tree/5039272693cabb4e9ad666e9029df057ca31f21f)，沿用并适配了滑条、设置、粒子动效、预览素材、安装和测试工具。
- 请求适配与宿主通信参考并改编自 [tlsneo/dsh-gpt-fastmode](https://github.com/tlsneo/dsh-gpt-fastmode) 0.3.0。这里的 Fast 直接发送 `fast`，不映射为 `priority`。
- 闪电外观参考 [ChatGPT Learn 的速度选择器](https://learn.chatgpt.com/docs/agent-configuration/speed)。本项目是独立社区插件。

两个上游插件与本项目的插件代码沿用 [MIT 许可证](../LICENSE)，原滑条贡献记录见 [CONTRIBUTORS.md](../CONTRIBUTORS.md)。[持续模式指令文件](../lib/persistent-instructions.js)改编自 OpenAI Codex 的公开模型目录，遵循 [Apache-2.0](../LICENSES/Apache-2.0.txt)，版权与修改说明见 [NOTICE](../NOTICE)。
