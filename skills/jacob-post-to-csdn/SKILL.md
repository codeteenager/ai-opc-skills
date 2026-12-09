---
name: jacob-post-to-csdn
description: 将本地 Markdown 文章保存到CSDN草稿箱，支持图片上传、登录态导出与检查。用于发布到CSDN或准备CSDN文章草稿的请求；当前只保存草稿，不执行正式发布，也不采集运营数据。
---

# Jacob Post to CSDN

将 Markdown 文章送入CSDN草稿箱。由 Jiang Shuaijie（Jacob，GitHub：`codeteenager`）维护。

## 能力与边界

- 填写标题与 Markdown 正文，尝试上传正文中的本地图片。
- 尝试设置摘要、分类专栏、标签、原创/转载标记和封面；控件缺失或上传失败时返回警告，不保证所有元数据已落库。
- 复用用户导出的 Playwright `storageState.json` 或 Cookie JSON；提供手动登录态导出和登录检查。
- **仅保存草稿**。用户说“发布”时先说明这个限制，不把草稿称为已公开发布。`--publish` 会被拒绝。
- 不包含批量任务、运营数据分析、任务编排，也不依赖其他 skill。

## 执行

以本 `SKILL.md` 所在目录作为 `SKILL_DIR`。脚本使用 Node.js 22+ 与本地 npm 依赖。首次使用或缺少浏览器时，先读 [references/setup.md](references/setup.md)。

先确定文章路径和标题；不擅自改写正文。上传本地图片也是对外写入，执行前确保用户已授权将该文章和相关图片保存到目标平台。

```bash
# 安装依赖（只需首次执行）
npm ci --prefix "$SKILL_DIR/scripts"

# 安全预览：不联网、不读取登录态、不创建草稿
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/post-article.ts" --file /absolute/path/article.md --dry-run

# 保存草稿：必须已经获得用户授权
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/post-article.ts" --file /absolute/path/article.md --draft
```

参数、frontmatter 和图片行为见 [references/posting.md](references/posting.md)。保持工作目录为用户项目根目录，以便发现该项目的 `.jacob-skills/` 配置。

## 结果处理

- stdout 为 JSON；日志和错误在 stderr。可用 `--output /absolute/path/result.json` 额外保存结果。
- 退出码 `0` 表示预览完成或草稿接口已确认成功；`1` 表示输入/环境/运行错误；`2` 表示返回结果但保存未确认。不能仅凭进程正常结束、标签可见、按钮被点击或编辑器 URL 判定成功。
- 总结时标明“草稿已保存（未正式发布）”、返回链接/ID（如有）以及警告。编辑器/草稿链接不要标成公开文章链接。
- 保存未确认或超时时停止，不自动重新提交；先让用户检查草稿箱，得到确认后才重试，以免重复创建。
- 登录失效时请用户自行重新登录；不索取密码，不绕过验证码，不在回复中展示 Cookie 或登录态内容。
