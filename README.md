# jacob-skills

## Skills

| Skill | 功能 |
| --- | --- |
| [jacob-post-to-wechat](skills/jacob-post-to-wechat/SKILL.md) | 微信公众号草稿上传 |
| [jacob-post-to-jike](skills/jacob-post-to-jike/SKILL.md) | 即刻文字动态发布 |
| [jacob-post-to-juejin](skills/jacob-post-to-juejin/SKILL.md) | 掘金 Markdown 草稿保存、图片上传与登录态管理（不正式发布） |
| [jacob-post-to-csdn](skills/jacob-post-to-csdn/SKILL.md) | CSDN Markdown 草稿保存、图片上传与登录态管理（不正式发布） |
| [jacob-image-gen](skills/jacob-image-gen/SKILL.md) | 多服务商 AI 图片生成与参考图编辑 |

`jacob-image-gen` 由 Jiang Shuaijie（Jacob，GitHub：`codeteenager`）维护。
使用 Bun 执行，无需安装 npm 依赖；按 skill 说明配置服务商密钥与偏好。

```bash
bun skills/jacob-image-gen/scripts/main.ts --help
node --experimental-strip-types --test skills/jacob-image-gen/scripts/*.test.ts skills/jacob-image-gen/scripts/providers/*.test.ts
```

测试使用 Node.js 22.6+ 的内置 TypeScript 类型剥离与测试运行器。

本地配置和密钥存放在 `.jacob-skills/` 中，该目录不提交到 Git。

## 掘金 / CSDN 独立草稿 skills

两个发布 skill 分别安装自己的 npm 依赖，使用 Node.js 22+ 和 Playwright；不依赖图片生成 skill，不包含运营数据分析或批量编排。首次使用按各自 skill 的 `references/setup.md` 配置浏览器与登录态。

```bash
for platform in juejin csdn; do
  (cd "skills/jacob-post-to-$platform/scripts" && npm ci && npm run typecheck && npm test)
done
```
