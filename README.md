# DSH Codex Model Selector

在 DeepSeek Harness 的经典 Agent 和 DS Bot 里使用同一套 Codex 风格的模型选择器。左上角的闪电切换 GPT 请求速度，滑条选择模型原有的推理等级。点滑条旁的 **∞** 开启本地 Persistent 模式，再点一次恢复之前的等级。

![经典 Agent 实机界面。左侧浅色、右侧深色，依次展示 Medium、High、Max 和 Persistent。](preview/screenshots/model-selector.png)

截图里的速度与推理等级可以自由组合。下载 [交互预览](preview/panel.html) 后用浏览器打开，可离线切换两种界面和深浅色主题，试用不同模型的刻度。预览不会连接模型或产生费用。

[安装](#安装) · [DS Bot](#ds-bot-详情面板) · [Agent Teams](#agent-teams-计划审查) · [同类插件与兼容性](docs/persistent-compatibility.md) · [开发与验证](#开发与验证) · [来源与许可证](#来源与许可证)

## 使用

### 推理滑条与 Persistent

经典 Agent 在输入框下方打开模型菜单，DS Bot 在右侧打开「详情」。拖动滑条，松手后通过 DSH 或 DS Bot 的原生接口保存推理等级。最右侧是当前模型的最高档。团队分工由 DSH 自己的「智能体团队协作」控制，插件不调整这个开关，也不添加委派指令。

点 **∞** 开启 Persistent，深紫色轨道会延伸至最右端，∞ 成为圆形滑块。此时滑条锁定，闪电仍可调速。在原位置再点一次即可恢复之前的推理等级。**Persistent 默认关闭**，按会话、供应商和完整模型 ID 记忆，与速度分开保存。

### Persistent 如何推进任务

**∞ 适合需要多步完成、反复验证的任务。** 插件在请求中加入[本轮工作指令](lib/persistent-instructions.js)，其中的 Persistence 和 Follow-through 两节保留了 [Codex 公开模型目录中 GPT-6.3 Astra 的原文](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/models-manager/models.json#L87)。模型在交付前要对照目标验证结果，并设想用户此时只说一句「继续」时还能做什么。如果还有实质改进，就在本轮继续执行并复查。

例如，让 Agent 修复一次升级引入的回归，它应先复现问题，再定位原因、修复、补测试，最后检查相关功能是否仍然正常。让它比较几种技术方案，它应核实依据、查找反例，再根据实际约束调整建议。只有在依赖外部结果且手头没有其他可推进的工作时，才需要等待。

模型沿用 DSH 的权限、工具范围和 Bot 人格。自查由当前模型完成，效果取决于模型。插件不会补发「继续」或调用第二个模型验收。模型和网关按实际请求计费，较长的指令和持续执行可能增加用量。

**∞ 可以独立使用。** 在普通 DS Bot 会话中，无需 Goal 就能开启 Persistent。若需要跨轮推进，可以手动切到经典 Agent。经典模式提供原生 Goal 工具时，模型可按 DSH 的规则判断是否创建目标。点 ∞ 本身不会建立目标或切换会话。

**经典 Agent 已有 Goal 时**，滑条显示 **Resting** 代表本轮仍在等待，原生 Goal 不会因会话空闲而提前续轮。等待到期后由 DSH 正常接续，插件不改写 Goal 的状态或轮数。中途手动暂停的 Goal 会保持暂停。

这项保护只在实际调用 `codex_sleep` 期间生效。如果模型只回复「稍后再看」就结束本轮，仍处于激活状态的 Goal 可能立即续轮。关闭 ∞ 只结束本插件的等待。要暂停 Goal，可使用 `/goal pause`。

### ∞ 如何选择推理档位

需要 DSH 的 pi-ai 适配器和可用的手动推理档。使用 Magpie、ZenMux 或直连供应商时，插件都按本地模型目录和协议选择参数。

| DSH 路由 | 开启 ∞ 后的推理设置 |
| --- | --- |
| Responses 或 Azure Responses，模型 ID 最后一段完整匹配 `gpt-6.3-astra`，忽略大小写 | 采用开源 Codex 的 `reasoning.effort = "disabled"` 映射。上游需要能识别该值。 |
| 其他 Responses 或 Azure Responses，包括 GPT-6.2 Astra、GPT-5.5 | 选择 DSH 目录中该模型的最高有效手动档。 |
| 所有 Chat Completions，包括 GPT-6.3 Astra | 选择 DSH 目录中该模型的最高有效手动档。 |
| 其他协议或没有手动推理档 | 隐藏 ∞，原有模型和推理控件照常工作。 |

`gpt-6.3-astra`、`auto/auto/gpt-6.3-astra` 和 `codex/GPT-6.3-ASTRA` 都能匹配。`gpt-6.3-astra-mini`、自定义别名或仅在路由组名称里含 Astra 的 ID 使用目录最高档。闪电仍按 `/gpt/i` 匹配完整 ID，与 ∞ 分开判断。

DSH 和 pi-ai 负责把手动档转换成供应商参数。只支持开关的模型可能只收到 `thinking.type = "enabled"` 或 `enable_thinking = true`。插件不探测上游能力，无法识别网关在同一 ID 下实际分配的模型。上游报错由 DSH 原样处理，插件不自动重试或降档。

<details>
<summary>时间预算与可中断的等待</summary>

**时间预算** 从这轮首次启用 Persistent 的请求算起。DSH 未提供模型时间配置时，本插件参照 [Codex 的长任务测试](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/tests/suite/snapshots/all__suite__scenarios__persistent_deadline_refreshes_during_an_unattended_turn.snap) 给出 24 小时预算。仍在运行的任务满 12 小时后，下次模型请求会从当时起刷新一次预算。中间跨过几个周期也只刷新一次。模型可以提前完成。刷新不会发起请求、唤醒空闲会话或重启 DSH，24 小时也不构成总时长或费用上限。

模型可在当前轮内等待构建、部署或实验结束。计时本身不请求模型，恢复工作时仍会消耗用量。

- **读时间**　DSH 的 `codex_curr_time({})` 返回本机 UTC 时间。Responses 会在请求中随消息附上时间提醒，Chat Completions 会标注当前预算窗口起点和截止时间。需要准确的当前时间时调用本地时钟。
- **等任务**　DSH 已有 `wait_agent`（10 秒至 1 小时）和 `job_output`，分别适合等收件箱消息和已有后台任务。DS Bot 可能隐藏 `wait_agent`。插件保持宿主的工具权限。
- **定时暂停**　参考 Codex 的 `clock.sleep`，插件只给开启 Persistent 的会话注册本地工具 `codex_sleep`。单次 `duration_ms` 为 1 至 43,200,000 毫秒，最长 12 小时。到时返回实际等待时长和结束原因，由 DSH 接续当前轮。暂停本身不调用模型，恢复检查会消耗用量。
- **等待限制**　等待占用本轮预算，预计无法在当前截止时间前结束的等待会返回工具错误。用户另设的更短期限、按时收尾和检查结果由模型负责。插件不会强行终止其他工具或正在生成的回答。
- **提前结束**　插入当前轮的新输入会唤醒等待，排队到下一轮的消息保留在队列中。关掉 ∞ 会结束当前等待，点「停止生成」会取消本轮。关闭进程或卸载插件后，计时器不会在后台继续运行。

只有本插件的 `codex_sleep` 正在等待时，滑条才显示月牙和 **Resting** 倒计时。这里显示的是本次等待的剩余时间。可在[离线预览](preview/panel.html)里打开 ∞，点「模拟等待 15 秒」和「模拟唤醒」体验。

| 经典 Agent | DS Bot |
| --- | --- |
| ![经典 Agent 等待中，14 秒后唤醒](preview/screenshots/rest-agent.png) | ![DS Bot 等待中，4 秒后唤醒](preview/screenshots/rest-bot.png) |

在 DSH 的程序化工具模式或 DS Bot 的 Code Mode 下，模型可能要通过 `run_code` 调用 `tools.codex_curr_time` 或 `tools.codex_sleep`。实际等待时间仍受宿主的工具策略、脚本时限和会话生命周期约束。DS Bot 可能在插话时先返回脚本运行状态，再发送脚本完成通知，产生额外模型调用。插件会在相应工具可见时提示模型用 `wait_for_script` 跟进同一脚本。

</details>

<details>
<summary>Persistent 会给网关发送什么？</summary>

开启 ∞ 后，**GPT-6.3 Astra 的 Responses** 请求采用以下兼容映射。其他推理字段、已有工具和独立的速度设置会保留。

```json
{
  "reasoning": { "effort": "disabled" }
}
```

`disabled` 是开源 Codex 对 Persistent 的[请求映射](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/protocol/src/openai_models/reasoning_effort.rs#L36-L37)。本插件不依赖托管的 `reasoning.experimental.persistent` 和 `clock`。仅当模型元数据明确启用 Responses Lite 时，才另外写入 `reasoning.context = "all_turns"` 和 `parallel_tool_calls = false`。[OpenAI 公开 API 的托管持续推理](https://developers.openai.com/api/docs/guides/persistent-reasoning)要求省略固定 effort 并提供托管时钟。这里采用 Codex 客户端的映射，直连服务和网关对 `disabled` 的处理可能不同。

对于其他 Responses 和所有 Chat Completions 路由，插件在 DSH 校验前为单次调用选定最高档，不把 `disabled` 写入请求，不改动供应商的思考开关、工具声明和推理历史。Chat Completions 保留原有首条 system 或 developer 消息，将工作指令和时间预算附在末尾。没有这类消息时加入一条 system 消息。

DSH 常用的无状态 Responses 请求会在 `input` 中附加本轮工作指令、UTC 截止时间和当前时间提醒。使用会话或已存储响应续接时，指令附在本次 `instructions` 中。插件不改写 DSH 会话记录，关闭 ∞ 后下一次请求不再附加。详见[请求适配](lib/bridge.js)、[时间与工作指令](lib/persistent-mode.js)、[参数映射](lib/reasoning.js)和[本地时钟与等待](lib/sleep.js)。

</details>

**同类插件**　原滑条 2.0.8 的 ∞ 保留已有推理档位，可选插入 `/goal`。本插件的 ∞ 采用本地时钟和请求指令，功能与 `dsh-responses-persistent` 有重叠。建议同一路由只开一种持续模式。检测到该插件 0.4.4 的两个已知时钟声明同时生效时，选择器会在发送前提示冲突。详见[源码对照、适配边界和组合建议](docs/persistent-compatibility.md)。

### GPT 速度

每次点击闪电都会切到下一档，菜单保持打开。悬停可查看当前档和下一档。也可以用方向键聚焦闪电，按 Enter 或空格切换。

| 档位 | 图标 | 发往网关的请求体 |
| --- | --- | --- |
| Standard（默认） | 灰色空心闪电 | 插件不添加或覆盖 `service_tier` |
| Fast | 实心单闪电 | `"service_tier": "fast"` |
| Ultrafast | 两枚上下错开的叠放闪电 | `"service_tier": "ultrafast"` |

Ultrafast 再点一次回到 Standard，清除当前组合的速度设置。DSH 在本地按**会话 ID、供应商 ID、完整模型 ID** 保存速度，重启后仍可恢复。例如同一会话中的 `auto/gpt-5` 和 `codex/gpt-5` 各自记忆，切换推理强度不影响它们。

插件只用 `/gpt/i` 匹配完整 Model ID。任意位置含有 `gpt` 就显示速度控件，忽略大小写、供应商名称和模型显示名。没有推理等级的 GPT 模型也可以选择速度。其他模型沿用原有的推理强度控件。

**加速可能额外计费。** 插件不探测档位能力、不查询订阅，也不修改供应商或网关配置。控件显示请求的档位，是否接受、实际速度与计费由网关和上游决定。成功时没有提示。上游报错由 DSH 原样处理，插件不重试、不降档，也不改写错误。可以手动切回 Standard 后再发送。DSH、Agent Teams 和网关自身的错误处理与重试策略仍然生效。

### DS Bot 详情面板

在 DSH 中同时启用 [DS Bot](https://github.com/Fei-Craft/DS-Bot) 和本插件，打开右侧「详情」。模型和思考强度合在一张卡片里，布局、闪电、滑条、配色和 ∞ 与经典 Agent 一致。**Standard 固定灰色，Fast 和 Ultrafast 随滑条实时变色。**

点击模型名仍会打开 Bot 自己的分组和搜索菜单，悬停可查看完整路由。原有的默认标记和重置按钮会按 Bot 的规则显示。点重置时也会退出 Persistent，保留速度选择。

![DS Bot 详情实机界面。左右分别为浅色和深色主题，依次展示 Medium、High、Max 和 Persistent。](preview/screenshots/ds-bot.png)

- 设置跟随详情面板中的 Bot，按其当前会话分段、供应商和完整模型 ID 保存。切换到新分段时默认使用 Standard，回到旧分段会恢复原设置。
- 只在运行时挂载界面。无需替换或修改 DS Bot 的安装文件和配置，停用本插件并重启即可恢复原界面。旧版 Bot 未提供可用的写回接口时保留原生滑条。
- 支持在 DSH 中运行、使用 pi-ai 适配器的 Bot。独立版 DS Bot 和本地 CLI 引擎不在支持范围内。
- 普通 Bot 隐藏原生 Goal 工具，不影响 ∞ 的本轮执行和自查。DS Bot 0.4.15 和 0.5.0-alpha.2 的默认配置都能调用本地时钟和 Sleep。若在 0.4.15 手动选择了 `script`，这两个工具会被过滤，可切回 `off` 或 `hybrid`。详见[不同 Code Mode 下的工具可用性](docs/persistent-compatibility.md#ds-bot-中的-persistent)。

### Agent Teams 计划审查

同时启用 [`@nanmicoder/dsh-agent-teams`](https://github.com/NanmiCoder/dsh-agent-teams) 和本插件。在「执行前计划审查 → 成员与模型路由」中，模型和推理等级仍用 Agent Teams 原来的菜单调整。

- **单个成员**　展开使用 GPT 的成员，在模型旁的「速度」下拉框选择 Standard、Fast 或 Ultrafast。窄面板中下拉框会移到模型下方。
- **批量设置**　勾选成员后，用「已选 GPT 成员速度」统一调整。选中成员的档位不一致时显示「不同档位」。非 GPT 成员自动跳过。

速度选好即保存，作用于各成员**当前的模型**。若要同时批量更换模型，请先用原生「批量应用到已选」应用新模型，再选速度。速度保存完成后即可批准计划，成员从第一条请求开始使用所选档位。

![Agent Teams 计划审查。左侧展开单个成员的速度菜单，右侧展开已勾选成员的批量速度菜单。](preview/screenshots/agent-teams.png)

速度按队长会话、团队 ID、成员名、供应商和完整模型 ID 分别记忆。切换模型后再切回来会恢复原档位。队长和其他成员的档位不受影响。停用本插件即可恢复原界面，无需更改 Agent Teams 的文件或配置。

### 档位、键盘与外观

- 滑条从当前模型的 `reasoning.efforts` 读取档位，保留顺序、名称和原始 ID。经典 Agent 遵循 DSH 0.4 的 Default 与官方账户 Off 显示规则。没有推理档位时隐藏滑条。
- 聚焦经典 Agent 的「推理等级」后按 → 进入滑条，用方向键、Home 和 End 调档。按 Tab 移到 ∞，用回车或空格开关。Persistent 锁定期间按 → 会直接聚焦 ∞。
- 如果模型提供 Auto，在「推理等级」原生列表中选中它后，滑条只改变装饰效果。选回手动档即可恢复调节。
- 右键滑条、触屏长按或按 Shift + F10 打开外观设置。可以修改动画、刻度、彩环、三段配色和星尘。外观设置保存在当前客户端，首次使用会沿用同一客户端中旧滑条的兼容设置。

## 安装

`1.5.3` 移除了与经典 Agent 原生 Goal 规则冲突的提示，保留 `1.5.2` 的本轮自查和 Sleep 等待保护。升级会保留已有的 ∞ 开关、原始推理档、速度偏好和外观设置。尚未发布到 npm 的版本请用本地安装包试用。

已通过 npm 安装的用户，在「已安装插件 → Codex 模型选择器 → 版本」点击「重新检查」，选择新版本并点击「更新」，按提示重启 DSH。从 Git 分支切换到 npm 时，先卸载分支版选择器，再用下方包名安装。

适用于带 Web 界面的 DSH Desktop 和 DSH Web。安装前建议停用旧版 `dsh-codex-effort-slider` 和 `@tlsneo/dsh-gpt-fastmode`，避免重复挂载滑条或重复写入速度参数。本插件独立运行，无需安装上述两个插件。

### 用 npm 包名安装

打开 DSH「插件 → 添加插件」，在「包名或地址」中输入以下包名，点击「安装」并启用。无需安装 DSH Market。

```text
dsh-codex-model-selector
```

包名安装会获取所选源已发布的版本。若镜像尚未同步，请在安装窗口切换到 npm 官方源。要使用指定版本，在包名后加上 `@版本号`。

使用 DSH Web 时也可以安装 pnpm 后运行

```sh
dsh plugin --profile web add dsh-codex-model-selector
```

安装后启用插件并重启 DSH。通过插件管理器安装的版本可以在同一面板卸载。

### 从本地安装包或开发分支试用

在桌面版中解压 ZIP，在「添加插件」中填入包含 `package.json` 的插件目录绝对路径。DSH Web 可以直接安装本地 npm 压缩包。将下面的路径换成实际下载位置。

```sh
dsh plugin --profile web add /path/to/dsh-codex-model-selector-1.5.3.tgz
```

要试用独立分支上的代码，在「添加插件」中粘贴以下完整地址，保留 `#` 后的分支名。

```text
github:Alcatraz-Zhang/dsh-codex-model-selector#feature/codex-model-selector
```

### Windows 桌面版

1. 先启动一次 DSH Desktop 以创建配置，然后完全退出。
2. 解压插件 ZIP 到准备长期保留的目录，双击其中的 `install.cmd`。安装器会备份桌面配置并链接到该目录。
3. 重新打开 DSH，进入会话并打开模型菜单。升级时从新目录再次运行安装器。卸载时在插件目录运行 `.\install.cmd -Uninstall`，再重启 DSH。

## 开发与验证

纯 JavaScript，无需构建，也没有额外运行时依赖。使用 Node.js 22 或更新版本。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行客户端、宿主存储、请求、等待与取消测试，不访问供应商 |
| `npm run test:dsh -- /path/to/host` | 使用已安装的 DSH 适配器、pi-ai、Cordis 和 Goal 调度器，离线检查两种协议、工具续接、错误传递、等待到期和手动暂停。需要 Node.js 22.14 或更新版本。可再传入解包后的 `ds-bot` 目录，检查 Code Mode 工具绑定和后台脚本管理器。 |
| `npm run preview` | 生成可直接用浏览器打开的 `preview/panel.html`，模拟速度参数和模型切换 |
| `pwsh -NoProfile -File test/install-upgrade.ps1` | 在临时 profile 验证安装、跨目录升级和卸载 |
| `npm run pack` | 在 Windows PowerShell 中生成 `dist/` 下的安装包 |
| `pwsh -NoProfile -File pack-dist.ps1` | 使用 PowerShell 7 打包 |
| `npm pack` | 生成 npm 压缩包 |

[客户端](lib/client.js)使用 DSH 的 `conversation.input.model.options` 插槽呈现闪电，通过 `conversation.input.right` 定位当前会话的推理行。两者通过菜单上的 CSS 变量共享当前帧颜色。设置通过 DSH 已认证的连接传给[宿主](lib/index.js)。原有的 `codex_model_selector` 域保存速度，独立的 `codex_model_selector_reasoning` 域保存 Persistent 开关。

[请求适配](lib/bridge.js)依赖 DSH 的 pi-ai 适配器内部方法 `streamWithSnapshot`，在单次对话请求的 `onPayload` 中写入顶层参数。标题等标记了其他用途的请求不受影响。若没有可用的 pi-ai 适配器，保存加速设置会显示错误。DSH 更新内部接口后可能需要适配。

[推理适配](lib/reasoning.js)从请求使用的模型快照读取 `api` 和按强度排序的 `reasoning.efforts`。通用模式取最后一个有效的手动档位 ID。无状态 Responses 请求保留加密推理记录，按本轮 `AbortSignal` 与路由关联本地预算。通过输入前缀摘要确定先前的指令和时间提醒应放回哪里，避免插话时移动原有消息。历史压缩后沿用当前预算，按新上下文重建提示。插件不保存第二份聊天记录。路由切到不支持的协议或不再提供手动推理档时，插件会暂停不兼容的选择。

等待状态通过 DSH 已认证的本地连接按会话和路由推送，只包含剩余毫秒数。前台控件在 ∞ 生效时订阅，倒计时由客户端绘制，无需轮询模型。连接不支持流式响应时，倒计时可能不显示，不影响工具执行。

DS Bot 通过 DSH 的 `shell.overlay` 提供当前 Bot 与模型目录。本插件复用同一个滑条组件，普通档位通过 Bot 的 `updateBot` 保存。DS Bot 会将请求中的会话 ID 改写为缓存键。插件通过本次请求的 `AbortSignal` 找回原会话 ID，使共享缓存的会话仍能分别记住速度与模式。原始 ID 不会被本插件写入上游请求。

Agent Teams 在批准计划时才创建成员会话。本插件在计划审查页挂载 DSH 原生 `Menu`，单独保存速度。派发任务时，宿主从 DSH 的子会话记录读取队长和 `agent-teams:<团队 ID>:<成员名>`，按实际模型匹配速度。若 Agent Teams 更改界面结构或成员标识格式，可能需要更新适配。

本版在 DSH Web `0.2.2-rc.5`、`0.3.0-rc.5`、[`0.4.0-rc.2`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.2)、[`0.4.1-alpha.1`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.1-alpha.1) 上验证，并检查了 `ds-bot@0.4.15` 和 `ds-bot@0.5.0-alpha.2` 的详情面板。截图来自真实组件和示例数据。请求测试使用本地模拟网关，覆盖 Chat Completions、Responses 及持续推理工具续接。实际供应商支持情况以服务端返回为准。

### 协议与交互参考

- [Codex 模型与推理等级](https://learn.chatgpt.com/docs/models) 和 [Persistent 模式交互](https://learn.chatgpt.com/docs/long-running-work)
- [Codex 的请求参数](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/client.rs#L1361-L1380)、[时间预算更新](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/session/time_reminder.rs#L424-L448)、[本地时钟](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/current_time.rs)和[等待工具](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tools/handlers/sleep.rs)
- [Codex 持续模式指令的启停](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/context/world_state/persistent_mode.rs) 和 [DSH 中的适配说明](docs/persistent-compatibility.md)。
- [DSH 原生等待工具](https://github.com/deepseek-ai/deepseek-harness/blob/main/packages/subagent/tool-subagent-control/src/wait-agent.ts) 和 [智能体团队协作](https://github.com/deepseek-ai/deepseek-harness/blob/main/packages/team/tool-agent-team/src/index.ts)

## 来源与许可证

- 基于 [Microqian2th/dsh-codex-effort-slider](https://github.com/Microqian2th/dsh-codex-effort-slider) 2.0.4 的推理滑条、设置、安装和测试工具开发。
- 请求适配与宿主通信参考并改编自 [tlsneo/dsh-gpt-fastmode](https://github.com/tlsneo/dsh-gpt-fastmode) 0.3.0。这里的 Fast 直接发送 `fast`，不映射为 `priority`。
- 闪电外观参考 [ChatGPT Learn 的速度选择器](https://learn.chatgpt.com/docs/agent-configuration/speed)。本项目是独立社区插件。

两个上游插件与本项目的插件代码沿用 [MIT 许可证](LICENSE)，原滑条贡献记录见 [CONTRIBUTORS.md](CONTRIBUTORS.md)。[持续模式指令文件](lib/persistent-instructions.js)改编自 OpenAI Codex 的公开模型目录，遵循 [Apache-2.0](LICENSES/Apache-2.0.txt)，版权与修改说明见 [NOTICE](NOTICE)。
