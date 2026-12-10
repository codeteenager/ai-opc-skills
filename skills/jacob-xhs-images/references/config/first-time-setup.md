# 首次偏好设置

仅在交互模式且没有可用 `EXTEND.md` 时执行；先完成偏好设置再进入内容分析。
当前用户明确 `--yes`、“不用确认”“直接生成”等时跳过：不创建文件，采用无水印、内容推荐风格/布局和用户语言。

使用宿主可用的提问能力；没有交互工具时在聊天中编号询问。工具限制问题数量时分组，不要求一次提问或特定工具。

## 询问内容

1. **水印**：默认不加水印；如需要，请用户提供文字（姓名、品牌、`@handle`），不自动用维护者信息。默认位置右下角。
2. **默认风格**：默认按内容推荐；也可选择 `cute`、`notion` 或其他内置/自定义风格。
3. **保存位置**：项目级，或用户级（XDG / home）。

| 位置 | 路径 |
| --- | --- |
| 项目 | `<cwd>/.jacob-skills/jacob-xhs-images/EXTEND.md` |
| 用户（XDG） | `${XDG_CONFIG_HOME:-$HOME/.config}/jacob-skills/jacob-xhs-images/EXTEND.md` |
| 用户（home） | `$HOME/.jacob-skills/jacob-xhs-images/EXTEND.md` |

存在项目偏好时它优先于用户偏好。保存前说明实际路径；不要在 skill 安装目录内保存个人配置。
用户不愿持久化时可明确选择只用于本次，不强制写入偏好；完成选择后继续工作流程。

## 写入模板

下方展示默认值，按用户回答替换；开启水印必须有用户提供的非空内容。

```yaml
---
version: 1
watermark:
  enabled: false
  content: ""
  position: bottom-right
  opacity: 0.7
preferred_style:
  name: null
  description: ""
preferred_layout: null
preferred_palette: null
language: null
preferred_image_backend: auto
generation_batch_size: 4
custom_styles: []
---
```

`preferred_image_backend: auto` 默认使用独立 `jacob-image-gen`；其 API 服务商、模型和密钥按该 skill 的配置确定，不在这里保存凭证。
`generation_batch_size: 4` 仅在宿主支持并行时生效，没有并行能力则串行。
保存成功后报告路径并继续分析。以后修改按 `preferences-schema.md`，重新配置先保留旧文件备份。
