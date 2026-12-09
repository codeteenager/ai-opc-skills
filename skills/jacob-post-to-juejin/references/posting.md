# 掘金文章草稿

## 参数

主入口 `scripts/post-article.ts`：

- `--file`：必需，Markdown 文件路径；`--title`：覆盖标题。
- `--state` / `--cookie`：互斥；缺少默认状态可扫码，显式路径损坏直接报错。
- `--draft`：保存草稿；`--publish` 被拒绝。
- `--dry-run`：本地预览，只输出 stdout，不读取登录态、不启动浏览器、不写文件。
- `--output`：结果 JSON 新文件路径，不覆盖已有文件。
- `--timeout`：正整数毫秒，默认 45000，用于单次操作和最终读回等待；不表示整个流程的总时限。
- `--login-timeout`：整体扫码等待，默认 180000 毫秒。
- `--qr-output`：第一版二维码的新文件路径，后续版本增加序号，结束后均清理。
- `--headful`：仅用户明确要求的文章调试，正常流程保持无头。

旧参数 `--tags`、`--column`、`--cover`、`--visibility` 仍可读取，但**不执行自动设置**，仅在结果中提示手动补充；标签参数为逗号分隔。未知参数报错。旧的独立 manifest 准备流程已移除，统一使用 `post-article.ts --dry-run`。

## Markdown 输入

```markdown
---
title: 示例文章
---
# 示例文章

正文内容。

![示例图](./images/example.png)
```

标题优先级：CLI > frontmatter > 首个 H1/H2；缺少标题或正文报错。只移除与最终标题相同的正文开头 H1，保留内文同名标题；去除 frontmatter 和首尾空白，不改写正文。

兼容读取 `tags/column/visibility` 和本地封面 `cover/coverImage/featureImage/image`、`<!-- cover_path: ... -->`，不自动应用。CLI 封面路径相对工作目录，文章内路径相对文章目录；未使用的封面不下载、不上传。

## 正文与图片

正文使用 CodeMirror `setValue/getValue` 或明确的 Markdown textarea，写入后立即核对；不在部分写入失败后继续键盘追加。长 textarea 内容使用显式全选范围，避免依赖宿主系统快捷键。

图片通过 Markdown AST 识别，支持行内/引用式图片，忽略代码与注释。HTTP(S)/data 链接保留，不下载；本地路径相对文章目录。只上传支持扩展名的真实文件，不覆盖原 Markdown。

仅使用唯一可识别的正文文件输入框；不猜测多个上传控件。一次只允许一个上传，依据编辑前/上传前请求基线、目标域名、POST、HTTP 状态和唯一有效 Uri 确认结果。超时/异常停止后续上传，避免迟到响应与下一张图错配；同一文件成功后复用远程链接。

缺失文件、无上传控件或未确认的图片保留原链接并产生警告。即使草稿已读回成功，也可能仍有本地链接，必须人工补充。读回验证图片节点和链接，不等同于远程图片像素/可访问性验证。

## 保存与读回核验

编辑前建立请求基线，包含填写过程中的自动保存；响应仅作为辅助证据。目标保存接口为掘金 `content_api/v*/article_draft/create|update`，要求 HTTP 2xx 和 `err_no: 0`。有明确保存草稿按钮时最多点击一次，没有按钮时等待自动保存，不操作“发布”按钮。

最终在独立无头 session 验证同一账号，只读打开 `https://juejin.cn/editor/drafts/<ID>`，核对标题、完整正文与最终上传链接。加载或保存尚未完成时，可以在时限内重复读取同一草稿，禁止重新创建或填写。正文比较只归一化换行符，不忽略空白、段落或图片差异。

`success` 仅在新 session 读回一致且没有核验错误时为 true。结果中的 `verification` 包含：

- `checkedInFreshSession`、`titleMatches`、`bodyMatches`
- `saveResponseObserved`：是否捕获草稿保存成功响应；没有响应但读回一致仍可成功
- `imageCount`、`localImageCount`：读回正文图片数量和剩余本地链接数量

`articleUrl/editorUrl` 是草稿编辑链接，不是公开文章链接。`appliedTags` 固定为空，元数据未设置时有明确警告。正文未读回一致时退出码 2，先检查草稿箱，获得用户确认后才决定是否再次提交。
