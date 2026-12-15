# DSH Codex Model Selector

在 DeepSeek Harness 普通会话的模型菜单里，点击左上角的闪电切换 GPT 请求速度，拖动 Thinking Effort 滑条调整推理强度。**Standard 的空心闪电保持灰色，Fast 和 Ultrafast 的闪电随滑条变色。** 两项设置互不改变。

![浅色和深色主题各三行，从上到下为 Medium、High、Ultra，从左到右为 Standard、Fast、Ultrafast。](preview/screenshots/model-selector.png)

图中的 Medium、High、Ultra 为演示用的推理等级。在交互预览的「档位示例」里可以试用一至六档的滑条。

[离线交互预览](preview/panel.html) · [安装](#安装) · [开发与验证](#开发与验证) · [MIT 许可证](LICENSE)

## 使用

打开输入框的模型菜单。每次点击闪电都会切到下一档，菜单保持打开。悬停可查看当前档和下一档。也可以用方向键聚焦闪电，按 Enter 或空格切换。

| 档位 | 图标 | 发往网关的请求体 |
| --- | --- | --- |
| Standard（默认） | 灰色空心闪电 | 插件不添加或覆盖 `service_tier` |
| Fast | 实心单闪电 | `"service_tier": "fast"` |
| Ultrafast | 两枚上下错开的叠放闪电 | `"service_tier": "ultrafast"` |

Ultrafast 再点一次回到 Standard，清除当前组合的速度设置。DSH 在本地按**会话 ID、供应商 ID、完整模型 ID** 保存速度，重启后仍可恢复。例如同一会话中的 `auto/gpt-5` 和 `codex/gpt-5` 各自记忆，切换推理强度不影响它们。

插件只用 `/gpt/i` 匹配完整 Model ID。任意位置含有 `gpt` 就显示速度控件，忽略大小写、供应商名称和模型显示名。没有推理等级的 GPT 模型也可以选择速度。其他模型沿用原有的推理强度控件。

**加速可能额外计费。** 插件不探测档位能力、不查询订阅，也不修改供应商或网关配置。控件显示请求的档位，是否接受、实际速度与计费由网关和上游决定。成功时没有提示。上游报错由 DSH 原样处理，插件不重试、不降档，也不改写错误。可以手动切回 Standard 后再发送。DSH、Agent Teams 和网关自身的错误处理与重试策略仍然生效。

### DS Bot 详情面板

在 DSH 中同时启用 [DS Bot](https://github.com/Fei-Craft/DS-Bot) 和本插件，打开右侧「详情 → 模型」。使用 GPT 模型时，点击「思考强度」左侧的闪电即可切换速度。模型没有推理滑条时，闪电显示在「模型」左侧。

**Standard 固定灰色，Fast 和 Ultrafast 使用 DS Bot 滑条的主题色，拖动时不变色。** 模型下拉框、推理滑条、档位和重置按钮都由 DS Bot 原生控制。

![同一个 High 档下的 DS Bot 模型面板。左为浅色，右为深色，从上到下为 Standard、Fast、Ultrafast。](preview/screenshots/ds-bot.png)

- 设置跟随详情面板中的 Bot，按其当前会话分段、供应商和完整模型 ID 保存。切换到新分段时默认使用 Standard，回到旧分段会恢复原设置。
- 只在运行时挂载按钮。无需替换或修改 DS Bot 的安装文件和配置，停用本插件即可恢复原界面。
- 支持在 DSH 中运行、使用 pi-ai 适配器的 Bot。独立版 DS Bot 和本地 CLI 引擎不在支持范围内。

### Agent Teams 计划审查

同时启用 [`@nanmicoder/dsh-agent-teams`](https://github.com/NanmiCoder/dsh-agent-teams) 和本插件。在「执行前计划审查 → 成员与模型路由」中，模型和推理等级仍用 Agent Teams 原来的菜单调整。

- **单个成员**　展开使用 GPT 的成员，在模型旁的「速度」下拉框选择 Standard、Fast 或 Ultrafast。窄面板中下拉框会移到模型下方。
- **批量设置**　勾选成员后，用「已选 GPT 成员速度」统一调整。选中成员的档位不一致时显示「不同档位」。非 GPT 成员自动跳过。

速度选好即保存，作用于各成员**当前的模型**。若要同时批量更换模型，请先用原生「批量应用到已选」应用新模型，再选速度。速度保存完成后即可批准计划，成员从第一条请求开始使用所选档位。

![Agent Teams 计划审查。左侧展开单个成员的速度菜单，右侧展开已勾选成员的批量速度菜单。](preview/screenshots/agent-teams.png)

速度按队长会话、团队 ID、成员名、供应商和完整模型 ID 分别记忆。切换模型后再切回来会恢复原档位。队长和其他成员的档位不受影响。停用本插件即可恢复原界面，无需更改 Agent Teams 的文件或配置。

### 普通会话的推理滑条

- 滑条从 DSH 当前模型的 `reasoning.efforts` 读取档位，保留顺序、名称和原始 ID。切换模型时重新生成刻度，优先显示会话已选档位，其次采用模型默认档位。只有一个手动档时滑块停在最右端。没有推理档位时隐藏滑条。
- 拖动时只有 Fast 和 Ultrafast 的闪电跟随滑条实时变色，包括自定义配色。松手才提交推理等级，中断手势会撤销预览。键盘可用方向键、Home 和 End 调节。
- 如果模型提供 Auto，在「推理等级」原生列表中选中它后，滑条只改变装饰效果。选回手动档即可恢复调节。
- 右键滑条、触屏长按或按 Shift + F10 打开外观设置。可以修改动画、刻度、彩环、三段配色和星尘。外观设置保存在当前客户端，首次使用会沿用同一客户端中旧滑条的兼容设置。

## 安装

`1.2.1` 合入滑条上游的三项修复。升级时更新并去除重复样式，拖动时为模型按钮的档位文字预留宽度，连续模式松手后旋钮平滑归位。详见上游 [2.0.5](https://github.com/Microqian2th/dsh-codex-effort-slider/releases/tag/v2.0.5) 和 [2.0.6](https://github.com/Microqian2th/dsh-codex-effort-slider/releases/tag/v2.0.6)。

`1.2.0` 新增 Agent Teams 计划审查的速度下拉框，保留 DS Bot「思考强度」旁的闪电。只需更新本插件。

已通过 npm 安装的用户，在「已安装插件 → Codex 模型选择器 → 版本」点击「重新检查」，选择新版本并点击「更新」，按提示重启 DSH。从 Git 分支切换到 npm 时，先卸载分支版选择器，再用下方包名安装。

适用于带 Web 界面的 DSH Desktop 和 DSH Web。安装前建议停用旧版 `dsh-codex-effort-slider` 和 `@tlsneo/dsh-gpt-fastmode`，避免重复挂载滑条或重复写入速度参数。本插件独立运行，无需安装上述两个插件。

### 用 npm 包名安装

打开 DSH「插件 → 添加插件」，在「包名或地址」中输入以下包名，点击「安装」并启用。无需安装 DSH Market。

```text
dsh-codex-model-selector
```

如果镜像源尚未同步，请在安装窗口切换到 npm 官方源。新版本可能受 pnpm 最短发布时间限制，可以在输入框指定 `dsh-codex-model-selector@1.2.1`。

使用 DSH Web 时也可以安装 pnpm 后运行

```sh
dsh plugin --profile web add dsh-codex-model-selector@1.2.1
```

安装后启用插件并重启 DSH。通过插件管理器安装的版本可以在同一面板卸载。

### 从开发分支试用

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
| `npm run preview` | 生成可直接用浏览器打开的 `preview/panel.html`，模拟速度参数和模型切换 |
| `pwsh -NoProfile -File test/install-upgrade.ps1` | 在临时 profile 验证安装、跨目录升级和卸载 |
| `npm run pack` | 在 Windows PowerShell 中生成 `dist/` 下的安装包 |
| `pwsh -NoProfile -File pack-dist.ps1` | 使用 PowerShell 7 打包 |
| `npm pack` | 生成 npm 压缩包 |

[客户端](lib/client.js)使用 DSH 的 `conversation.input.model.options` 插槽呈现闪电，通过 `conversation.input.right` 定位当前会话的推理行。两者通过菜单上的 CSS 变量共享当前帧颜色。速度设置通过 DSH 已认证的连接传给[宿主](lib/index.js)，存放于 `storageDomain` 的 `codex_model_selector` 域，不写入聊天消息。

[请求适配](lib/bridge.js)依赖 DSH 的 pi-ai 适配器内部方法 `streamWithSnapshot`，在单次对话请求的 `onPayload` 中写入顶层参数。标题等标记了其他用途的请求不受影响。若没有可用的 pi-ai 适配器，保存加速设置会显示错误。DSH 更新内部接口后可能需要适配。

DS Bot 使用自己的模型菜单。本插件通过 DSH 的 `shell.overlay` 读取当前 Bot 和模型，在详情面板的「思考强度」或「模型」标签旁挂载按钮。DS Bot 会将请求中的会话 ID 改写为缓存键。宿主通过本次请求的 `AbortSignal` 找回原会话 ID，使共享缓存的会话仍能分别记住速度。原始 ID 不会写入上游请求。DS Bot 若调整面板结构或内部接口，按钮可能无法显示。

Agent Teams 在批准计划时才创建成员会话。本插件在计划审查页挂载 DSH 原生 `Menu`，单独保存速度。派发任务时，宿主从 DSH 的子会话记录读取队长和 `agent-teams:<团队 ID>:<成员名>`，按实际模型匹配速度。若 Agent Teams 更改界面结构或成员标识格式，可能需要更新适配。

已在 DSH `0.2.2-rc.5`、`ds-bot@0.4.12` 和 `@nanmicoder/dsh-agent-teams@0.1.33` 上做组件级验证。面板截图使用各插件的原生组件和示例数据。请求测试使用本地模拟网关，覆盖 Chat Completions 和 Responses。实际供应商支持情况需以服务端返回为准。

## 来源与许可证

- 基于 [Microqian2th/dsh-codex-effort-slider](https://github.com/Microqian2th/dsh-codex-effort-slider) 2.0.4 的推理滑条、设置、安装和测试工具开发。
- 请求适配与宿主通信参考并改编自 [tlsneo/dsh-gpt-fastmode](https://github.com/tlsneo/dsh-gpt-fastmode) 0.3.0。这里的 Fast 直接发送 `fast`，不映射为 `priority`。
- 闪电外观参考 [ChatGPT Learn 的速度选择器](https://learn.chatgpt.com/docs/agent-configuration/speed)。本项目是独立社区插件。

两个上游项目均采用 MIT 许可证。版权声明与许可全文见 [LICENSE](LICENSE)，原滑条贡献记录见 [CONTRIBUTORS.md](CONTRIBUTORS.md)。
