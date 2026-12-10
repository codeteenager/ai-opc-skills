---
name: jacob-xhs-images
display_name: "Jacob 小红书图文卡片"
display_name_en: "Jacob Image Card Series"
description: 将文章、笔记或产品介绍拆分成 1–10 张小红书风格的图片卡片，支持多种视觉风格、布局、配色、参考图和逐页修改。用户要求“小红书图片”“种草图文”“知识卡片”“微信贴图”或社交媒体信息图系列时使用；仅生成图片，不登录或发布内容。
description_zh: "将内容转为小红书图文卡片系列，提供 12 种风格、8 种布局、3 种配色及方案确认。"
description_en: "Turn content into social infographic cards with 12 styles, 8 layouts, 3 palettes, and plan confirmation."
version: "1.0.0"
author: "Jiang Shuaijie (Jacob)"
examples_zh:
  - "将这篇文章做成 5 张小红书知识卡片，使用 notion 风格。"
  - "为这款咖啡制作一组种草图片，先给我看方案。"
  - "使用参考图中的配色，把这份教程改成手绘流程图卡片。"
examples_en:
  - "Turn this article into five notion-style social image cards."
  - "Create a product image series for this coffee and show me the plan first."
  - "Use the reference palette to make hand-drawn workflow cards from this tutorial."
metadata:
  maintainer: codeteenager
  homepage: https://github.com/codeteenager/jacob-skills
  openclaw:
    homepage: https://github.com/codeteenager/jacob-skills
---

# Jacob 小红书图文卡片

分析内容 → 确认方案 → 保存逐页提示词 → 调用图片生成能力 → 展示结果。
默认对接独立的 `jacob-image-gen` skill；本 skill 不包含生成 API 适配器或发布功能。
由 Jiang Shuaijie（Jacob）维护。

## 宿主与图片后端

- 使用当前宿主实际可用的提问工具；不支持时以编号问题在对话中询问。按工具允许的数量分组，不要求特定工具名。
- 使用用户语言交流；技术标识、路径及风格名称保留英文。
- 后端选择：当前请求指定 > `EXTEND.md` 中明确指定 > 默认 `jacob-image-gen`。`preferred_image_backend: ask` 表示每次询问。指定后端不可用时说明并等待用户选择，不静默切换。
- 通过宿主技能列表或实际安装路径定位并读取 `jacob-image-gen/SKILL.md`。独立 ZIP 安装不保证两个 skill 在同一父目录；缺少该依赖时说明需要安装，不能假装已生成。
- 服务商、模型及密钥按所选生成 skill 的规则确定；`--yes` 不能解决缺少密钥、多个未确定服务商或参考图不兼容的问题。
- 具体调用、参考图能力和失败处理：@references/image-generation.md。

## 必要约束

1. **生成前确认**：显式调用 skill、文件路径、预设和偏好仅用于推荐，不等于同意出图。只有当前请求明确 `--yes`、“直接生成”“不用确认”等才跳过确认；出图前仍需说明采用的策略、风格、布局、配色、张数和后端。
2. **逐页提示词先保存**：调用生成器前，每张图的完整最终提示词必须存在于 `prompts/NN-{type}-{slug}.md`，不能仅保存占位符或引用其他文件的路径。
3. **真实位图生成**：不能用 HTML、SVG、Canvas 或代码绘图代替图片生成。不得用代码覆盖、擦除或重写成图中的文字；修正提示词后重新生成。
4. **保护已有文件**：覆盖源文、分析、大纲、提示词或图片前，将已有文件改名为 `{stem}-backup-YYYYMMDD-HHMMSS.{ext}`，发生同秒冲突时再加序号；不覆盖备份。
5. **按实际结果报告**：接口开始执行、大纲就绪或 URL 文本文件不等于图片生成成功；不自动发布到任何平台。

## 请求选项

以下是交给智能体理解的参数，**不是本 skill 的 CLI**；不要直接传给图片生成脚本。

| 选项 | 含义 |
| --- | --- |
| `--style <name>` | 视觉风格 |
| `--layout <name>` | 信息布局 |
| `--palette <name>` | 仅覆盖颜色：`macaron` / `warm` / `neon` |
| `--preset <name>` | 风格、布局及可选配色组合 |
| `--ref <files...>` | 用户参考图；区分直接参考、风格参考、配色参考 |
| `--batch-size <n>` | 后续页面并行上限，默认 4，限制为 1–8；宿主不支持并行则串行 |
| `--yes` | 跳过方案确认和首次偏好设置，使用当前明确选项及默认推荐 |

显式风格、布局和配色覆盖预设对应维度；预设优先于保存的偏好，再使用内容推荐。
没有配色覆盖时使用风格内置颜色或其 `default_palette`。未知标识应说明支持项，不猜测映射。

## 风格、布局与配色

### 12 种风格

| 标识 | 视觉特点 | 按需读取 |
| --- | --- | --- |
| `cute` | 甜美、可爱；无匹配时的默认风格 | @references/presets/cute.md |
| `fresh` | 自然、清爽 | @references/presets/fresh.md |
| `warm` | 温暖、亲切 | @references/presets/warm.md |
| `bold` | 强对比、醒目 | @references/presets/bold.md |
| `minimal` | 极简、专业 | @references/presets/minimal.md |
| `retro` | 复古、怀旧 | @references/presets/retro.md |
| `pop` | 活泼、鲜艳 | @references/presets/pop.md |
| `notion` | 简洁手绘线条、知识感 | @references/presets/notion.md |
| `chalkboard` | 黑板彩色粉笔、教学感 | @references/presets/chalkboard.md |
| `study-notes` | 真实手写笔记照片感、三色标注 | @references/presets/study-notes.md |
| `screen-print` | 丝网印刷海报、半色调纹理 | @references/presets/screen-print.md |
| `sketch-notes` | 手绘信息图、马卡龙色块 | @references/presets/sketch-notes.md |

风格规范优先于通用提示词模板：`study-notes` 允许照片感；`screen-print` 使用粗体海报字，不强制全部手写。

### 8 种布局

| 标识 | 结构 |
| --- | --- |
| `sparse` | 1–2 个要点，大留白，默认封面布局 |
| `balanced` | 3–4 个要点，标准信息量 |
| `dense` | 5–8 个要点，知识卡片 |
| `list` | 4–7 项清单或排行 |
| `comparison` | 双栏对比 |
| `flow` | 3–6 步流程或时间线 |
| `mindmap` | 4–8 分支中心发散 |
| `quadrant` | 四象限或四分区 |

画布、布局和安全区：@references/elements/canvas.md。默认竖版 `3:4`，用户指定比例优先；像素尺寸由实际模型决定。
非默认组合查 @references/style-layout-matrix.md，提示不适合的组合，不擅自更改用户选择。

### 3 种可选配色

| 标识 | 特点 | 按需读取 |
| --- | --- | --- |
| `macaron` | 奶油背景、柔和粉彩 | @references/palettes/macaron.md |
| `warm` | 桃色、橙色与大地色 | @references/palettes/warm.md |
| `neon` | 深色背景、霓虹高对比 | @references/palettes/neon.md |

26 个快捷组合及内容场景推荐：@references/style-presets.md。美妆可推荐 `cute-share`，自然健康 `nature-flow`，生活故事 `cozy-story`，警示对比 `warning` / `versus`，商务 `pro-summary`，怀旧 `throwback`，趣味 `pop-facts`，知识 `knowledge-card`，教学 `tutorial`，笔记 `study-guide`，海报 `poster`，手绘流程 `hand-drawn-edu`。没有明显匹配时用 `cute-share`；这些只是推荐，不是确认授权。

## 偏好

按顺序读取第一个存在且可解析的 `EXTEND.md`，不合并、不自动搬移旧配置：

1. `<cwd>/.jacob-skills/jacob-xhs-images/EXTEND.md`
2. `${XDG_CONFIG_HOME:-$HOME/.config}/jacob-skills/jacob-xhs-images/EXTEND.md`
3. `$HOME/.jacob-skills/jacob-xhs-images/EXTEND.md`

发现格式错误应指出路径并请求修复，不无声忽略。
交互模式没有偏好时先按 @references/config/first-time-setup.md 完成设置，然后分析内容；当前用户明确跳过确认时，不提问、不创建偏好，采用内置默认值。
配置格式：@references/config/preferences-schema.md。水印默认关闭；开启时按 @references/config/watermark-guide.md 将内容和位置写入提示词。这是用户品牌水印，不改变服务商 API 的水印规则。
修改偏好时更新实际命中的文件；重新设置时先备份旧文件，不删除未获授权的用户配置。

## 工作流程

### 1. 分析内容

- 接受文章文件、粘贴文本或主题描述；用户给文件时先读取，不凭标题编造内容。对主题可以组织新文案，不伪造用户亲身体验、产品数据或引用。
- 新建 `image-cards/{topic-slug}/`，slug 为 2–4 个英文单词的 kebab-case；同名目录已存在时添加本地时间戳及必要序号。
- 保存源文 `source-{slug}.{ext}`。按 @references/workflows/analysis-framework.md 分析内容类型、受众、要点、视觉机会和翻页节奏，写入 `analysis.md`。
- 推荐 2–10 张图；用户明确要单张时允许 1 张，封面同时承担总结，不额外添加结尾页。
- 推荐策略、风格、逐页布局、配色和张数，保留用户明确指定项。

### 2. 确认方案并保存大纲

先展示主题、要点、受众及推荐参数；确认问法见 @references/confirmation.md。

**策略**与**确认路径**是两组独立概念：

| 大纲策略 | 内容结构 | 适用内容 |
| --- | --- | --- |
| A：故事驱动 | 钩子 → 问题 → 发现 → 体验 → 总结 | 分享、测评、变化过程 |
| B：信息密集 | 核心结论 → 信息卡 → 优缺点 → 建议 | 教程、清单、对比 |
| C：视觉优先 | 主视觉 → 细节 → 场景 → 行动提示 | 产品、美感、生活方式 |

- **路径 A：快速确认**：接受推荐，生成一个完整 `outline.md`。
- **路径 B：自定义**：询问策略/风格、布局、配色、张数、补充要求，按调整后的参数生成一个大纲。
- **路径 C：详细模式**：先确认内容理解，再保存三个结构不同、推荐风格不同的大纲 `outline-strategy-{a,b,c}.md`；用户选择或组合后保存最终 `outline.md`。若用户已固定风格，三份方案都遵守该风格，仅结构不同。
- 当前请求明确跳过确认时，按路径 A 自动采用推荐，但仍保存最终大纲。

大纲格式：@references/workflows/outline-template.md。每页包含序号、类型、核心信息、准确的上图文字、视觉描述、布局。两张图为封面加总结；多张图为封面、中间内容、结尾；单张为综合卡片。

### 3. 保存提示词并生成

1. 按 @references/workflows/prompt-assembly.md 组合完整提示词；仅加载选定风格、布局、配色及需要的元素指南。所有拟生成页面提示词先落盘。
2. 用户提供参考图时，先读 @references/reference-images.md，保存到 `refs/` 并明确用途。`direct` 参考须实际传给模型，不能仅在提示词 YAML 中列路径。
3. 核实后端和参考图支持。先生成第 1 张：有直接参考图时传入，没有时不传。多图且后端不支持参考图时，先说明限制；用户选择兼容模型或明确接受仅提示词维持风格后再出图。
4. 第 1 张确认保存成功后，后续页面使用封面为视觉锚点；主体身份精确保持需求可按用户要求保留原始参考，但检查模型数量限制。参考图有助于一致性，不保证完全相同。
5. 后续页面默认最多并行 4 个独立单图调用，遵守请求或偏好上限；不支持并行时串行。每个调用使用自己的提示词和输出路径，不添加批量任务框架，不为并行渲染创建子代理。
6. 按成功/失败逐项记录进度。`jacob-image-gen` 已负责接口错误重试，本层不叠加自动重试、不重画成功页；封面失败时不能启动依赖它的后续页，报告已完成、失败和未执行页面。

### 4. 展示结果

说明主题、模式、策略、风格、布局、配色、输出目录和实际成功张数。链接分析、大纲及逐页提示词；展示已保存的图片，列出失败或未执行页面及原因。
使用宿主实际支持的图片/附件展示能力；支持 Markdown 图片时使用绝对路径，不能展示时明确提供文件，不声称已经展示。

## 修改已有卡片

用户要求编辑、增删页面或修正文案时先读 @references/image-modification.md。修改提示词和大纲后，仅生成受影响页面；候选和原图均保留。新增/删除后的重编号同步更新文件、提示词中的页码及引用路径。
封面重生成会使旧锚点失效；说明后续页可能不一致，由用户决定是否再生成相关页面，不自动触发整组付费重画。

## 元素指南（按需）

- 强调符号、背景、边框：@references/elements/decorations.md。
- 文字层级、标签、方向：@references/elements/typography.md。
- 模型绘制的描边、滤镜、剪贴效果：@references/elements/image-effects.md；这些是提示词描述，不是事后修改图片文字的脚本。
