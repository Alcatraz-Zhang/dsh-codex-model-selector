# DSH Codex Model Selector

在 DeepSeek Harness 的经典 Agent 和 DS Bot 里，用同一套滑条调节推理强度、开启本地 Persistent，也能单独切换 GPT 速度。

## 安装

在 DSH「插件 → 添加插件」里输入 `dsh-codex-model-selector`，安装并启用。无需修改网关配置。已安装原版滑条或 GPT Fast Mode 的用户，请先停用它们。

**想试双向拖动 ∞？** npm 版 `1.5.3` 仍需点击切换。在同一安装框填入下面的地址即可安装开发版。

```text
github:Alcatraz-Zhang/dsh-codex-model-selector#feature/codex-model-selector
```

## 怎么用

- **推理强度**　拖动滑条，松手保存。可选档位随模型变化，右键滑条可设置滚轮换档、配色和粒子动效。
- **∞ Persistent**　从最高档继续向右拖到 ∞，让模型在本轮持续推进并验证结果，必要时可以等待。往左拖回任意档即可退出。轻点 ∞ 也能开启，再点一次恢复原档。无需创建 Goal。
- **GPT 速度**　点闪电循环切换 Standard、Fast 和 Ultrafast。速度与 Persistent 分开记忆，切换会话、供应商或模型后各自保留。
- **Agent Teams**　在计划审查中用速度下拉框给 GPT 成员单独或批量调速。[查看示例](preview/screenshots/agent-teams.png)

加速和持续执行可能增加用量。支持情况与计费由服务商决定，插件不自动降档或重试。

| 经典 Agent | DS Bot 详情 |
| --- | --- |
| <img src="preview/screenshots/model-selector.png" width="280" alt="经典 Agent 深浅色主题与四种推理状态"> | <img src="preview/screenshots/ds-bot.png" width="340" alt="DS Bot 深浅色主题与四种推理状态"> |

[下载离线预览](https://github.com/Alcatraz-Zhang/dsh-codex-model-selector/raw/refs/heads/feature/codex-model-selector/preview/panel.html) · [使用与安装指南](docs/usage.md) · [Persistent 兼容性](docs/persistent-compatibility.md) · [开发与测试](docs/development.md)

## 来源与许可证

基于 [dsh-codex-effort-slider](https://github.com/Microqian2th/dsh-codex-effort-slider) 开发，整合 [dsh-gpt-fastmode](https://github.com/tlsneo/dsh-gpt-fastmode) 的速度控制。插件代码采用 [MIT](LICENSE)，改编自 [OpenAI Codex](https://github.com/openai/codex) 的持续模式指令遵循 [Apache-2.0](LICENSES/Apache-2.0.txt)。详见 [NOTICE](NOTICE) 和 [贡献记录](CONTRIBUTORS.md)。
