# DSH Codex Model Selector

在 DeepSeek Harness 的经典 Agent 和 DS Bot 里使用同一套 Codex 风格的模型选择器。左上角的闪电切换 GPT 请求速度，滑条选择推理等级，最右侧的 **Ultra** 用于复杂任务。点滑条旁的 **∞** 开启 Persistent，再点一次恢复之前的等级。

![经典 Agent 实机界面。左侧浅色、右侧深色，依次展示 Medium、High、Ultra 和 Persistent。](preview/screenshots/model-selector.png)

截图里的速度与推理等级可以自由组合。下载 [交互预览](preview/panel.html) 后用浏览器打开，可离线切换两种界面和深浅色主题，试用不同模型的刻度。预览不会连接模型或产生费用。

[安装](#安装) · [DS Bot](#ds-bot-详情面板) · [Agent Teams](#agent-teams-计划审查) · [开发与验证](#开发与验证) · [MIT 许可证](LICENSE)

## 使用

### 推理滑条与两种模式

经典 Agent 在输入框下方打开模型菜单，DS Bot 在右侧打开「详情」。**Ultra 和 Persistent 默认关闭**，选择跟随会话、供应商和完整模型 ID，速度单独记忆。

| 操作 | 效果 |
| --- | --- |
| 拖到普通刻度 | 松手后通过 DSH 或 DS Bot 自己的接口保存这个等级。中断手势会撤销预览。 |
| 拖到 Ultra | 使用模型目录中的多智能体推荐等级。如未指定，优先用 Max，其次用最高的可用手动等级。再选普通刻度即可退出。 |
| 点 ∞ 开启 Persistent | 深紫色轨道延伸到 ∞ 下方，∞ 成为最右端的白色圆钮。滑条锁定，闪电依然可用。原地再点一次，恢复之前的普通档或 Ultra。 |

**Ultra** 会在本次模型请求的系统指令中提示模型按需拆分复杂任务，使用 DSH 已开放的子智能体工具。DS Bot 开放 `delegate_work` 时，提示模型把合适的工作交给同组 Bot，并让结果回到当前 Bot。是否委派由模型和宿主权限决定。没有可用工具时，仍使用该模型对应的高推理等级。插件不会自行创建团队或开启权限，也不会把虚拟的 `ultra` 写入普通模型目录。

**Persistent** 使用 OpenAI Responses API 的实验性持续推理协议。当前公开文档以 GPT-6.3 Astra 为例。插件在有手动推理档的 GPT Responses 路由旁提供 ∞，Chat Completions 路由保留 Ultra 和速度控制。插件只读 DSH 的本地模型目录，不向网关发送试探请求。即使看到 ∞，网关或模型也可能拒绝这项功能。

开启后请求包含 `reasoning.experimental.persistent.deadline = "24h"` 和托管的 `clock` 工具，同时省略固定的推理强度。**24 小时是协议规定的时间窗口，任务可以提前结束。** DSH 的权限、取消、空闲超时和上游限制仍然有效。插件不建立后台任务，不循环补发消息。两种模式都可能显著增加 token 用量和费用。

<details>
<summary>Ultra 和 Persistent 分别会给网关发送什么？</summary>

以支持 `max`、未指定多智能体推荐档的 GPT Responses 路由为例。以下只展示与模式有关的字段，省略原有输入和其他工具。

**Ultra** 的档位映射参考 [Codex 的 resolve_reasoning_effort](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/openai_models/reasoning_effort.rs#L10-L35)。除下方字段外，宿主提供委派工具时，插件还会在本次请求中加入按需并行工作的提示。插件使用 DSH 的工具和权限，未启用 OpenAI 托管的 `multi_agent`。

```json
{
  "reasoning": { "effort": "max" }
}
```

**Persistent** 遵循 [OpenAI 公开的持续推理 API](https://developers.openai.com/api/docs/guides/persistent-reasoning)。`deadline` 目前只接受 `"24h"`。每次请求只需一个托管时钟，同一轮工具调用之间需要保留模型返回的计时记录。插件省略 `effort`，这与 [Codex 内部的 `"disabled"` 映射](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/openai_models/reasoning_effort.rs#L36-L37) 有区别。

```json
{
  "reasoning": { "experimental": { "persistent": { "deadline": "24h" } } },
  "tools": [{ "type": "clock" }]
}
```

两种模式下都可以独立设置速度。实现见 [档位解析与计时记录](lib/reasoning.js) 和 [单次请求处理](lib/bridge.js)。

</details>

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

点击模型名仍会打开 Bot 自己的分组和搜索菜单，悬停可查看完整路由。原有的默认标记和重置按钮会按 Bot 的规则显示。点重置时也会退出当前的 Ultra 或 Persistent，保留速度选择。

![DS Bot 详情实机界面。左右分别为浅色和深色主题，依次展示 Medium、High、Ultra 和 Persistent。](preview/screenshots/ds-bot.png)

- 设置跟随详情面板中的 Bot，按其当前会话分段、供应商和完整模型 ID 保存。切换到新分段时默认使用 Standard，回到旧分段会恢复原设置。
- 只在运行时挂载界面。无需替换或修改 DS Bot 的安装文件和配置，停用本插件并重启即可恢复原界面。旧版 Bot 未提供可用的写回接口时保留原生滑条。
- 支持在 DSH 中运行、使用 pi-ai 适配器的 Bot。独立版 DS Bot 和本地 CLI 引擎不在支持范围内。

### Agent Teams 计划审查

同时启用 [`@nanmicoder/dsh-agent-teams`](https://github.com/NanmiCoder/dsh-agent-teams) 和本插件。在「执行前计划审查 → 成员与模型路由」中，模型和推理等级仍用 Agent Teams 原来的菜单调整。

- **单个成员**　展开使用 GPT 的成员，在模型旁的「速度」下拉框选择 Standard、Fast 或 Ultrafast。窄面板中下拉框会移到模型下方。
- **批量设置**　勾选成员后，用「已选 GPT 成员速度」统一调整。选中成员的档位不一致时显示「不同档位」。非 GPT 成员自动跳过。

速度选好即保存，作用于各成员**当前的模型**。若要同时批量更换模型，请先用原生「批量应用到已选」应用新模型，再选速度。速度保存完成后即可批准计划，成员从第一条请求开始使用所选档位。

![Agent Teams 计划审查。左侧展开单个成员的速度菜单，右侧展开已勾选成员的批量速度菜单。](preview/screenshots/agent-teams.png)

速度按队长会话、团队 ID、成员名、供应商和完整模型 ID 分别记忆。切换模型后再切回来会恢复原档位。队长和其他成员的档位不受影响。停用本插件即可恢复原界面，无需更改 Agent Teams 的文件或配置。

### 档位、键盘与外观

- 滑条从当前模型的 `reasoning.efforts` 读取档位，保留顺序、名称和原始 ID。经典 Agent 遵循 DSH 0.4 的 Default 与官方账户 Off 显示规则。GPT 模型有手动推理档时，末端增加 Ultra。目录已有 Ultra 时不重复添加。没有推理档位时隐藏滑条。
- 聚焦经典 Agent 的「推理等级」后按 → 进入滑条，用方向键、Home 和 End 调档。按 Tab 移到 ∞，用回车或空格开关。Persistent 锁定期间按 → 会直接聚焦 ∞。
- 如果模型提供 Auto，在「推理等级」原生列表中选中它后，滑条只改变装饰效果。选回手动档即可恢复调节。
- 右键滑条、触屏长按或按 Shift + F10 打开外观设置。可以修改动画、刻度、彩环、三段配色和星尘。外观设置保存在当前客户端，首次使用会沿用同一客户端中旧滑条的兼容设置。

## 安装

`1.3.0` 新增 Ultra、Persistent、统一的 DS Bot 详情卡片和 DSH 0.4 适配。升级只需更新本插件，原有速度偏好和外观设置沿用。要试用还未同步到 npm 的版本，可直接使用本地安装包。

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
dsh plugin --profile web add /path/to/dsh-codex-model-selector-1.3.0.tgz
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
| `npm test` | 运行客户端、宿主存储和请求回归测试，不访问供应商 |
| `npm run test:dsh -- /path/to/host` | 加载指定项目安装的 DSH 适配器和 pi-ai，验证两种协议的实际序列化和错误传递。需要 Node.js 22.14 或更新版本。 |
| `npm run preview` | 生成可直接用浏览器打开的 `preview/panel.html`，模拟速度参数和模型切换 |
| `pwsh -NoProfile -File test/install-upgrade.ps1` | 在临时 profile 验证安装、跨目录升级和卸载 |
| `npm run pack` | 在 Windows PowerShell 中生成 `dist/` 下的安装包 |
| `pwsh -NoProfile -File pack-dist.ps1` | 使用 PowerShell 7 打包 |
| `npm pack` | 生成 npm 压缩包 |

[客户端](lib/client.js)使用 DSH 的 `conversation.input.model.options` 插槽呈现闪电，通过 `conversation.input.right` 定位当前会话的推理行。两者通过菜单上的 CSS 变量共享当前帧颜色。设置通过 DSH 已认证的连接传给[宿主](lib/index.js)。原有的 `codex_model_selector` 域保存速度，独立的 `codex_model_selector_reasoning` 域保存两个模式开关。

[请求适配](lib/bridge.js)依赖 DSH 的 pi-ai 适配器内部方法 `streamWithSnapshot`，在单次对话请求的 `onPayload` 中写入顶层参数。标题等标记了其他用途的请求不受影响。若没有可用的 pi-ai 适配器，保存加速设置会显示错误。DSH 更新内部接口后可能需要适配。

[推理适配](lib/reasoning.js)用当前请求的模型快照解析 Ultra，让 pi-ai 完成实际的档位映射。Persistent 走公开的 Responses 协议。在 `store: false` 下请求加密推理记录，并借助 `onProviderStreamEvent` 补回同一轮工具调用间的计时事件。只在内存中按本轮 `AbortSignal` 和路由关联这些事件，不写入本地偏好表。重启、历史压缩或网关丢弃原始事件都可能影响续接。如果同名路由改了协议或不再提供推理档，插件会暂停不兼容的选择。

DS Bot 通过 DSH 的 `shell.overlay` 提供当前 Bot 与模型目录。本插件复用同一个滑条组件，普通档位通过 Bot 的 `updateBot` 保存。DS Bot 会将请求中的会话 ID 改写为缓存键。插件通过本次请求的 `AbortSignal` 找回原会话 ID，使共享缓存的会话仍能分别记住速度与模式。原始 ID 不会被本插件写入上游请求。

Agent Teams 在批准计划时才创建成员会话。本插件在计划审查页挂载 DSH 原生 `Menu`，单独保存速度。派发任务时，宿主从 DSH 的子会话记录读取队长和 `agent-teams:<团队 ID>:<成员名>`，按实际模型匹配速度。若 Agent Teams 更改界面结构或成员标识格式，可能需要更新适配。

本版在 DSH Web `0.2.2-rc.5`、`0.3.0-rc.5`、[`0.4.0-rc.2`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.2)、[`0.4.1-alpha.1`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.1-alpha.1) 上验证，并检查了 `ds-bot@0.4.15` 和 `ds-bot@0.5.0-alpha.2` 的详情面板。截图来自真实组件和示例数据。请求测试使用本地模拟网关，覆盖 Chat Completions、Responses 及持续推理工具续接。实际供应商支持情况以服务端返回为准。

### 协议与交互参考

- [Codex 模型与推理等级](https://learn.chatgpt.com/docs/models) 和 [Persistent 模式交互](https://learn.chatgpt.com/docs/long-running-work)
- [Codex 的 Ultra 档位映射](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/openai_models/reasoning_effort.rs) 和 [多智能体协作](https://github.com/openai/codex/blob/main/codex-rs/core/src/context/world_state/multi_agent_mode.rs)
- [Responses 持续推理及截止时间续接](https://developers.openai.com/api/docs/guides/persistent-reasoning) 和 [托管多智能体协议](https://developers.openai.com/api/docs/guides/responses-multi-agent)。本插件的 Ultra 使用宿主工具，未启用托管多智能体 API。

## 来源与许可证

- 基于 [Microqian2th/dsh-codex-effort-slider](https://github.com/Microqian2th/dsh-codex-effort-slider) 2.0.4 的推理滑条、设置、安装和测试工具开发。
- 请求适配与宿主通信参考并改编自 [tlsneo/dsh-gpt-fastmode](https://github.com/tlsneo/dsh-gpt-fastmode) 0.3.0。这里的 Fast 直接发送 `fast`，不映射为 `priority`。
- 闪电外观参考 [ChatGPT Learn 的速度选择器](https://learn.chatgpt.com/docs/agent-configuration/speed)。本项目是独立社区插件。

两个上游项目均采用 MIT 许可证。版权声明与许可全文见 [LICENSE](LICENSE)，原滑条贡献记录见 [CONTRIBUTORS.md](CONTRIBUTORS.md)。
