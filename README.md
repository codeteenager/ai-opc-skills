# jacob-skills

## Skills

| Skill | 功能 |
| --- | --- |
| [jacob-post-to-wechat](skills/jacob-post-to-wechat/SKILL.md) | 微信公众号草稿上传 |
| [jacob-post-to-jike](skills/jacob-post-to-jike/SKILL.md) | 即刻文字动态发布 |
| [jacob-post-to-juejin](skills/jacob-post-to-juejin/SKILL.md) | 使用 agent-browser 保存掘金 Markdown 草稿与上传图片（不正式发布） |
| [jacob-post-to-csdn](skills/jacob-post-to-csdn/SKILL.md) | 使用 agent-browser 保存 CSDN Markdown 草稿与上传图片（不正式发布） |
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

两个 skill 使用脚本和 `agent-browser` CLI 完成草稿流程：加载文章与登录态，按 placeholder/CSS 和平台规则定位编辑器，上传图片、填写正文并核验结果。掘金等待自动保存或最多点击一次明确的保存草稿按钮，再独立读回核对；CSDN 保留平台标题/Markdown 编辑器与图片上传适配，也在独立无头会话核对草稿。不是让 Agent 手动串联 snapshot/ref，也不需要浏览器扩展或 Playwright。

`post-article.ts` 及 `--state/--cookie/--headful/--timeout/--draft/--dry-run/--output` 参数保留；`--output` 仍表示执行结果，不是准备清单。登录态导出与检查入口也保留。每次运行独立命名 session，结束时关闭自己的浏览器，不自动接管日常 Chrome。只保存草稿，不正式发布、不包含批量编排。

```bash
agent-browser --version
# 缺少 CLI 时：npm install -g agent-browser
# 缺少受控浏览器时：agent-browser install
npm ci --prefix "$SKILL_DIR/scripts"
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/post-article.ts" --file /absolute/path/article.md --dry-run
# 已获用户授权且登录态有效后保存草稿
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/post-article.ts" --file /absolute/path/article.md --state /absolute/path/storageState.json --draft
```

两个 skill 统一使用 `post-article.ts --dry-run` 离线预览，不再生成独立准备清单；编辑前建立保存响应基线，完成后在新无头 session 读回同一草稿，标题和正文一致才返回成功。暂不猜测标签、分类/专栏、摘要、原创声明和封面设置，兼容旧输入并提示手动补充。图片处理保留 AST 检查和顺序去重，不覆盖原 Markdown；上传未确认时停止队列，不自动切换方式重试。

两个 skill 包含无头登录前置流程：`scripts/ensure-login.ts` 检查当前账号，未登录时向 stderr 输出 `qr-ready` 事件；宿主立即展示最新 `qrPath`，掘金用稀土掘金 APP、CSDN 用微信扫一扫并确认。CSDN 在同一 session 使用官方独立登录页，避免创作者中心的登录 iframe。成功后在新无头 session 验证导出状态的同一账号，再安全保存；已有状态有效时直接复用。文章入口内置检查，无需串行运行多个登录命令。每版二维码使用新路径，确认身份变化后才展示刷新图；默认等待 180 秒，不要求 TTY，不自动切有头浏览器。
```bash
for platform in juejin csdn; do
  (cd "skills/jacob-post-to-$platform/scripts" && npm ci && npm run typecheck && npm test)
done
```
