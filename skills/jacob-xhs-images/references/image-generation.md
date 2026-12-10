# 图片生成集成

本 skill 负责卡片内容和提示词，默认由独立 `jacob-image-gen` 执行单图请求。
通过宿主技能列表/安装信息定位其实际 `SKILL.md`，先读说明，再将所在绝对目录设为 `IMAGE_GEN_DIR`。
不要使用本 skill 目录下不存在的 `scripts/main.ts`，也不假设相邻安装目录。
没有终端执行权限、Bun 或可用后端时停止并说明条件；安装额外依赖须符合用户授权及宿主权限。

## 参数与调用

服务商和模型按图片生成 skill 的配置与选择规则确定，并在整组图片中保持一致。
用户明确指定其他可用后端时读其真实接口说明，而不是强制使用下面命令。
下面的示例仅展示参数映射，须将路径和服务商/模型替换为已确定值后才能执行：

```bash
# 每次独立终端调用都重新设置目录和已确定参数。
IMAGE_GEN_DIR="/absolute/path/to/installed/jacob-image-gen"
PROVIDER="confirmed-provider"
MODEL="confirmed-model"
bun "$IMAGE_GEN_DIR/scripts/main.ts" \
  --promptfiles "/absolute/path/image-cards/topic/prompts/01-cover-topic.md" \
  --image "/absolute/path/image-cards/topic/01-cover-topic.png" \
  --provider "$PROVIDER" --model "$MODEL" \
  --ar 3:4 --quality 2k --response-format file --json
```

首张有用户直接参考图时增加 `--ref "/absolute/path/refs/01-ref-topic.png"`。
后续图使用其自己的完整提示词、独立输出路径和封面参考：

```bash
IMAGE_GEN_DIR="/absolute/path/to/installed/jacob-image-gen"
PROVIDER="confirmed-provider"
MODEL="confirmed-model"
bun "$IMAGE_GEN_DIR/scripts/main.ts" \
  --promptfiles "/absolute/path/image-cards/topic/prompts/02-content-topic.md" \
  --image "/absolute/path/image-cards/topic/02-content-topic.png" \
  --ref "/absolute/path/image-cards/topic/01-cover-topic.png" \
  --provider "$PROVIDER" --model "$MODEL" \
  --ar 3:4 --quality 2k --response-format file --json
```

- 工作目录保持用户项目根目录，以读取该项目 `.jacob-skills/` 中的偏好和密钥。
- 比例默认 `3:4`，质量默认 `2k`；用户明确指定值覆盖这些默认值。模型不支持的尺寸或参数不能宣称已生效。
- `--promptfiles` 将文件拼接成**一个**提示词；一张图一个调用，不用多文件参数模拟批量生成。
- `--style`、`--layout`、`--palette`、`--preset`、`--batch-size`、`--yes` 仅由本 skill 理解；不能传给生成器。风格、配色及布局须写入完整提示词。
- 本地生成器不接受 `--sessionId`。用明确提示词和真实 `--ref` 维持系列风格。
- 提示词文件的 `references` frontmatter 是记录，不会被 CLI 自动解析为参考图；调用方须将 `direct` 和锚点映射到真实 `--ref` 参数。
- 不使用 URL 文本输出模式制作卡片；仅在保存真实图片后报告生成成功。

## 参考图能力检查

执行前读 `jacob-image-gen` 的当前说明及相关服务商指南；支持情况随模型而变化。
当前项目实现中：

| 服务商 | 注意事项 |
| --- | --- |
| Google / OpenAI GPT Image / Azure / Agnes | 按各自模型及接口限制传参考图 |
| OpenRouter | 需支持图片输入与输出的模型 |
| DashScope | 参考图仅支持 `wan2.7-image*`，须明确模型 |
| MiniMax | 主体参考模式，不等同于任意风格参考 |
| Replicate / Seedream | 仅部分模型家族支持 |
| Z.AI / 即梦 | 当前实现不支持参考图 |

不能丢弃用户直接参考图或静默换模型。系列锚点无法传入时，在出图前提供选择：
使用兼容模型，或由用户明确接受仅依赖文字描述维持风格。接受后在每页写入同一套主体、颜色、线条、字体、背景规范，不传不支持的 `--ref`，并明确一致性限制。
仅一张图且没有直接参考需求时，允许使用文生图后端。
`style` / `palette` 用途只提取文字特征，不强制图片输入能力；无视觉读取能力时请用户描述，不编造分析。

## 并行、结果及错误

先完成封面，再按上限发起后续独立请求。没有宿主并行能力时串行，不要求新脚本、任务队列或子代理。
每页成功结果包含 `savedImage`、`provider`、`model`、`attempts`；以成功退出和实际保存文件核对结果。错误为非零退出和标准错误，不把失败当空白成功结果。

`jacob-image-gen` 最多 3 次总尝试；缺少密钥、无效参数、参考图不支持和鉴权错误不重试，本地保存失败不再次请求生成。
本层不叠加自动重试；报告失败页、错误及仍待执行的页码。用户同意重试时才重新调用失败页；视觉不满意属于修改请求，不自动付费重画。
