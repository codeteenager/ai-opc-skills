# CSDN Markdown 草稿适配

## 输入

```bash
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/post-article.ts" \
  --file /absolute/path/article.md --draft \
  --login-timeout 180000 --output /absolute/path/new-result.json
```

通用参数：`--file` 必需，`--title/--tags/--state/--cookie/--headful/--timeout/--draft/--dry-run/--output/--login-timeout/--qr-output`。默认无头、操作超时 45000 毫秒；超时参数须为正整数。登录始终使用扫码交互，不自动切换有头。`--publish` 拒绝，未知参数报错。输出不覆盖已有文件，离线 `--dry-run` 不读状态、不写文件。

`--output` 在浏览器操作前检查文件及输出目录，拒绝已有文件（含悬空符号链接）。操作完成后的文件写入错误不会吞掉结果：stdout 仍输出原草稿状态、ID、链接、核验信息及输出警告，退出码为 `1`，不再次保存草稿。

兼容 `--summary/--category/--original/--repost/--cover` 及相应 frontmatter；原创/转载互斥。这些元数据**不自动设置**，请求到的字段会提示人工补充，`appliedTags` 为空，不将请求值当作已落库结果。不自动生成摘要或推定版权声明。

```markdown
---
title: 示例文章
tags: [技术, 前端]
summary: 简短摘要
category: 技术笔记
original: true
cover: ./cover.png
---
# 示例文章

正文。

![示例图](./images/example.png "图片标题")
```

标题 CLI > frontmatter > 首个 H1/H2；缺标题或正文拒绝。仅移除匹配最终标题的正文开头 H1，保留内文标题。解析前去 BOM；frontmatter 仅 YAML/JSON。正文去首尾空白，内容不改写，源文件不覆盖。

图片路径相对文章目录。Markdown AST 识别行内/引用式图片，忽略代码和注释示例；HTTP(S)/data 链接保留，不下载。缺失、非图片文件和不支持协议产生警告。上传按序去重，只替换实际图片节点的地址，保留 alt/title 和代码示例。

扩展名允许 PNG、JPEG、GIF、WebP、AVIF、BMP、SVG；拖放文件按扩展名设置对应 MIME，不将其他格式伪装成 PNG。扩展名检查不验证文件字节或保证平台支持，上传响应不明确时仍停止队列。`success:true` 只表示草稿读回一致，不代表图片全部可用；必须同时检查图片警告和 `verification.localImageCount`。

## 原有平台定位与操作

- 标题优先 CSDN `.article-bar__title` / `.article-bar__title--input` / `#txtTitle` / `.input__title` 及标题 placeholder；隐藏输入仅点击 `.article-bar__title-display` 正常激活，不改样式或强制点击。填后核对值并 blur。
- 正文限定 `pre.editor__inner[contenteditable=true]`，通过 agent-browser 的固定页面适配调用 CSDN 编辑器自身 `content/patchCurrent` 内容模型（与 CLEdit 输入事件使用同一 action），然后核对完整 Markdown 原文：优先读编辑器模型，不把高亮图片失败提示或视觉分节空白当原文；DOM 检查中 `.lf/.hd-lf` 换行只计一次；不退回模拟键盘（会丢换行）、CKEditor iframe、富文本或任意 textarea。
- 正文图片只选唯一的 `div.uploadPicture input[type=file]`；没有打开的图片弹窗时使用原编辑器的 File/DataTransfer 拖放处理。动作前选定一个方式，不遍历工具栏、不上传封面、不在结果不明后再次拖放。
- 每张图片动作前建立响应基线，仅接受新 POST、HTTP 成功、合法上传端点与唯一合法 CSDN 图片 URL。禁止随机响应文本中抓 URL。上传不明停止队列，避免迟到结果对应下一张图片；未上传部分留原链接并警告。
- 不操作猜测性元数据或封面裁剪。优先明确的“保存草稿/保存为草稿”按钮；无按钮时可点击固定 `.article-bar__publish button` 打开设置，但**不确认正式发布**，仅点击精确草稿保存标签一次。
- 不覆盖已有 ID 的草稿或新编辑器内未知正文；空编辑器和精确哈希匹配、未命名的官方欢迎示例可初始化清空；遇未知遮罩/定位失败停止，不 force 绕过。

## 保存核验

在第一次标题/图片/正文变更前建立保存响应基线。合法 `bizapi.csdn.net/blog-console-api/v1/postedit/saveArticle` 或 `v3/mdeditor/saveArticle` 的 HTTP 成功、`code:200`、有效 `article_id/articleId/id` 是辅助证据，也可用于取得草稿 ID；不重放这些请求。

确定单一 ID 后，使用当前状态新建独立无头 session，打开 `https://editor.csdn.net/md/?articleId=ID`，先访问创作者中心，以本次导航的当前用户响应验证同一账号，再打开草稿读回标题及完整正文。CLEdit 会为没有末尾 LF 的正文补一个 EOF 换行（空正文为一个 LF），写后及读回均明确以该序列化值核对，不改源文件；其余仅容忍 CRLF 换行差异，不 trim 忽略丢字、图片、多个末尾换行或空白。只有内容完全一致才能 `success:true`。保存响应成功而旧/部分内容不一致仍未确认；原编辑页仍为新建地址不影响已确认 ID 的读回，冲突 ID 则停止。

有界重复**只读同一草稿**以等待平台保存完成，不再次填写、点击保存或创建。未知 ID、不同账号、重定向或核验超时返回未确认。草稿编辑链接不是公开文章链接。返回 `verification`（独立会话、标题/正文、辅助响应、图片/本地图片数）和警告；本地链接仍存在或元数据未应用须明确告知。

浏览器命令排队、导航后的 URL 查询及多条响应详情查询均消耗同一操作预算，不逐条重置超时。独立草稿核验的状态导出、浏览器启动、账号检查与正文读回共享核验 deadline；耗尽后不再发起操作，也不接受超时后才返回的匹配正文。关闭本次 session 是独立的清理操作，不计入核验预算。
