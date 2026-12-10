---
name: jacob-image-gen
display_name: "Jacob 图片生成"
display_name_en: "Jacob Image Generation"
description: 通过图片 API 生成或编辑图片，支持文字提示词、参考图、模型选择、比例、尺寸和质量设置。用户要求“生成图片”“画图”“根据参考图修改图片”时使用；不处理文章大纲、任务编排或内容发布。
description_zh: "通过图片 API 生成或编辑单张图片，支持多服务商、参考图及尺寸设置。"
description_en: "Generate or edit one image through image APIs, with multiple providers, reference images, and size controls."
version: "1.0.0"
author: "Jiang Shuaijie (Jacob)"
examples_zh:
  - "生成一张 16:9 的极简咖啡海报，保存到当前项目。"
  - "根据这张参考图保留人物，只将背景换成图书馆。"
  - "使用我配置的图片服务商生成一张产品场景图。"
examples_en:
  - "Generate a minimal 16:9 coffee poster and save it in this project."
  - "Keep the person in this reference image and change the background to a library."
  - "Generate a product scene using my configured image provider."
metadata:
  author: Jiang Shuaijie (Jacob)
  maintainer: codeteenager
  homepage: https://github.com/codeteenager/jacob-skills
  openclaw:
    homepage: https://github.com/codeteenager/jacob-skills
    requires:
      anyBins:
        - bun
        - npx
---

# Jacob Image Generation

接收图片需求，确定提示词和参数，调用服务商 API，保存并展示生成结果。
每次脚本调用只请求一张图片。服务商适配器独立内置，无需安装 npm SDK。
由 Jiang Shuaijie（Jacob，GitHub：`codeteenager`）维护。

## 运行入口

通过宿主的 Bash/终端工具执行脚本。根据宿主实际加载的 `SKILL.md` 路径，将其所在绝对目录赋给 `SKILL_DIR`；不假设安装在当前工程的 `skills/` 下，也不依赖宿主替换路径占位符。每次独立 Bash 调用都应重新设置该变量。工作目录保持用户项目根目录，以读取项目配置和保存输出。

需要 Bun；未安装时，在允许下载运行时的环境中可将下面的 `bun` 替换为 `npx -y bun`。安装依赖或运行时前检查是否已有可用版本；无执行权限或网络条件时说明缺少条件，不把安装成功当图片生成成功。

```bash
SKILL_DIR="/absolute/path/to/jacob-image-gen" # 替换为实际安装目录
bun "$SKILL_DIR/scripts/main.ts" --prompt "一张极简咖啡海报" --image output/poster.png --provider dashscope --ar 16:9 --json
bun "$SKILL_DIR/scripts/main.ts" --prompt "保留同一个人物，只将背景换成图书馆" --ref person.png --image output/library.png --provider google --json
```

## 生成流程

1. 使用用户提供的提示词；用户只描述需求时据此组织提示词，不擅自改变主体或用途。仅询问影响生成的缺失信息。
2. 加载偏好与密钥，确定服务商和模型。用户指定的选项优先；多个服务商可用且没有明确选择时询问用户，不擅自改用其他后端。
3. 确定输出路径及用户指定的比例、尺寸、质量，未指定的参数使用配置或脚本默认值。需要参考图时检查该服务商和模型是否支持，不支持则说明限制。
4. 执行入口脚本；使用 `--json` 获取输出路径、服务商、模型和实际尝试次数。不能用准备完成或接口开始执行代替生成成功。
5. 仅在脚本确认保存成功后报告结果，优先用宿主的图片展示能力；支持本地 Markdown 图片时使用绝对路径，例如 `![生成图片](/absolute/path/output.png)`。若不能内嵌，提供可访问的本地文件或附件并说明，不声称图片已经展示。URL 文本输出模式只提供返回的地址，不把文本文件当图片展示。

## 偏好与密钥

偏好使用第一个存在且可解析的 `EXTEND.md`，不合并：

1. `<cwd>/.jacob-skills/jacob-image-gen/EXTEND.md`
2. `${XDG_CONFIG_HOME:-$HOME/.config}/jacob-skills/jacob-image-gen/EXTEND.md`
3. `$HOME/.jacob-skills/jacob-image-gen/EXTEND.md`

没有偏好文件也可以使用明确的 CLI 参数和环境变量运行；需要保存默认设置时读取 @references/config/first-time-setup.md，不要求重复设置。

密钥来源：进程环境变量 > `<cwd>/.jacob-skills/.env` > `$HOME/.jacob-skills/.env`。
标准 API 密钥和接口变量不改名，不自动搬移上游配置，不输出密钥。
配置格式及各服务商凭证：@references/config/preferences-schema.md。

模型优先级：`--model` > `default_model.[provider]` > 服务商模型环境变量 > 适配器内置默认值。Azure 的模型值使用实际部署名。

## 主要参数

| 参数 | 用途 |
|---|---|
| `--prompt` / `-p` | 提示词；也接受位置参数或标准输入 |
| `--promptfiles` | 读取并拼接提示词文件，不拆分为多个生成任务 |
| `--image` | 必填输出路径；没有扩展名时补适配器默认扩展名 |
| `--provider` | 指定服务商，未指定时脚本按配置和密钥检测 |
| `--model` / `-m` | 模型 ID，Azure 使用部署名 |
| `--ref` | 一个或多个参考图；能力和数量限制由模型决定 |
| `--ar` / `--size` | 宽高比 / 明确像素尺寸 |
| `--quality` | `normal` 或 `2k`，默认 `2k`；实际尺寸映射由适配器决定 |
| `--imageSize` | Google / OpenRouter 的 `1K`、`2K`、`4K` 设置 |
| `--imageApiDialect` | `openai-native` 或 `ratio-metadata`；后者用于要求比例与分辨率元数据的网关，只支持文生图 |
| `--response-format` | 默认 `file`；Agnes 可用 `url` 将返回地址写入文本文件 |
| `--json` | 结构化成功结果 |

## 服务商与参考图

支持 `google`、`openai`、`azure`、`openrouter`、`dashscope`、`zai`、`minimax`、`jimeng`、`seedream`、`replicate`、`agnes`。

- Google、OpenAI GPT Image、Azure、支持图片的 OpenRouter 模型、Agnes 支持相应参考图流程。
- MiniMax 使用主体参考；Replicate 和 Seedream 仅部分模型家族支持参考图。
- DashScope 参考图仅支持 `wan2.7-image*` 家族，需明确指定服务商和模型。
- 当前 Z.AI 和即梦实现不支持参考图。
- Z.AI 请求默认显式设置 `watermark_enabled: false`；BigModel 账号须先签署去水印免责声明，详见专项指南。
- DashScope 和 Agnes 可接受 HTTP(S) 参考图地址；其他参考图使用本地文件。

专项指南按需读取：

| 服务商 | 指南 |
|---|---|
| DashScope | @references/providers/dashscope.md |
| Z.AI | @references/providers/zai.md |
| MiniMax | @references/providers/minimax.md |
| OpenRouter | @references/providers/openrouter.md |
| Replicate | @references/providers/replicate.md |
| Agnes | @references/providers/agnes.md |

更多单图命令：@references/usage-examples.md。

需要保持人物或物品身份时，提示词明确要求“使用参考图中的同一个主体，不重新设计，只改变场景、姿势、服装或渲染方式”。优先使用精选原始参考图，不未经用户要求将生成结果继续作为参考。

## 失败处理

生成或下载返回错误时，按错误消息判断是否重试，最多 3 次总尝试；缺少密钥、参数无效、参考图不支持及匹配到的鉴权错误不重试。重试目前不含退避等待，也不自动切换模型或服务商。

本地保存失败直接报告错误，不再次调用生成接口。图片不好看或不符合需求不会自动重画；根据用户反馈另行调整。失败时 CLI 退出码为 1，错误写入标准错误；成功时输出路径或 JSON。不包含额外图片质量评分或发布流程。
