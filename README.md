# ai-opc-skills

项目仓库：[codeteenager/ai-opc-skills](https://github.com/codeteenager/ai-opc-skills)。

## Skills

| Skill | 功能 |
| --- | --- |
| [jacob-post-to-wechat](skills/jacob-post-to-wechat/SKILL.md) | 微信公众号草稿上传 |
| [jacob-post-to-jike](skills/jacob-post-to-jike/SKILL.md) | 使用无头 agent-browser 发布即刻文字动态，支持 App 扫码、账号核对与新会话读回 |
| [jacob-post-to-juejin](skills/jacob-post-to-juejin/SKILL.md) | 使用 agent-browser 保存掘金 Markdown 草稿与上传图片（不正式发布） |
| [jacob-post-to-csdn](skills/jacob-post-to-csdn/SKILL.md) | 使用 agent-browser 保存 CSDN Markdown 草稿与上传图片（不正式发布） |
| [jacob-image-gen](skills/jacob-image-gen/SKILL.md) | 多服务商 AI 图片生成与参考图编辑 |
| [jacob-xhs-images](skills/jacob-xhs-images/SKILL.md) | 小红书图文卡片系列：12 种风格、8 种布局、3 种配色，默认调用 jacob-image-gen（不发布） |
| [jacob-xhs-writer](skills/jacob-xhs-writer/SKILL.md) | 小红书笔记正文撰写与改写：7 种类型、开头、标签、配图意图及发布前自检（不发布） |
| [jacob-xhs-title](skills/jacob-xhs-title/SKILL.md) | 小红书标题生成与优化：15 种方法、候选评分、风险标注、用途推荐及 A/B 测试建议 |

`jacob-image-gen` 使用 Bun 执行，无需安装 npm 依赖；按 skill 说明配置服务商密钥与偏好。

```bash
bun skills/jacob-image-gen/scripts/main.ts --help
node --experimental-strip-types --test skills/jacob-image-gen/scripts/*.test.ts skills/jacob-image-gen/scripts/providers/*.test.ts
```

测试使用 Node.js 22.6+ 的内置 TypeScript 类型剥离与测试运行器。

本地配置和密钥存放在 `.jacob-skills/` 中，该目录不提交到 Git。

`jacob-xhs-images` 负责内容分析、方案确认与逐页提示词，图片由独立的 `jacob-image-gen` 生成；安装时需同时提供生成 skill 和相应服务商配置。默认输出到项目的 `image-cards/`。

`jacob-xhs-writer` 和 `jacob-xhs-title` 可独立使用，也可按用户请求衔接正文 → 标题 → `jacob-xhs-images`；不自动生成图片或发布笔记。

## WorkBuddy

项目中的 skill 已补齐 WorkBuddy 市场元数据、`@references` 引用和宿主执行说明。每个 skill 单独打包，不上传整个仓库或本地登录态。

```bash
python3 -m pip install -r scripts/requirements-dev.txt
python3 scripts/workbuddy_skills.py --validate-only
python3 scripts/workbuddy_skills.py
```

ZIP 输出到 `dist/workbuddy/`。安装技能后仍需按各 skill 配置运行时、凭证与浏览器能力；打包不等于通过市场审核。详细步骤见 [WorkBuddy 适配说明](docs/workbuddy.md)。

