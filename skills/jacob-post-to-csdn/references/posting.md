# CSDN文章草稿

## CLI

```bash
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/post-article.ts" \
  --file /absolute/path/article.md --title "文章标题" \
  --tags "技术,前端" --state /absolute/path/storageState.json --draft
```

通用参数：`--file`（必需）、`--title`、`--tags`（逗号分隔）、`--cover`（本地文件）、`--state` 或 `--cookie`、`--headful`、`--timeout`（正整数毫秒，默认 45000）、`--draft`、`--dry-run`、`--output`（结果 JSON 文件路径）。未知参数报错。`--output` 不覆盖已有文件；`--dry-run` 只向 stdout 输出预览，不写结果文件。超时为单次浏览器操作/响应等待上限，不是整个流程的总时限。

CSDN：`--summary`、`--category`、`--original` 或 `--repost`。元数据通过编辑器的发布设置弹窗填写，但最终仅点击“保存为草稿”，不点击正式发布确认。若弹窗不可用，回退到明确的保存草稿按钮，元数据可能需要人工补充。不自动选择用户未指定的分类。

未指定摘要时不自动生成摘要；未指定原创/转载时保留平台默认，不替用户作版权声明。`original` 等返回字段描述请求值，不保证各字段已落库。

## Markdown 输入

```markdown
---
title: 示例文章
tags: [技术, 前端]
cover: ./cover.png
summary: 简短摘要
category: 技术笔记
original: true
---
# 示例文章

正文内容。

![示例图](./images/example.png)
```

标题优先级：CLI > frontmatter > 首个 H1/H2。缺少标题或正文则报错。
仅移除与最终标题相同的**正文开头 H1**；保留内文同名标题。去除 frontmatter 和首尾空白，不改写正文内容。

封面支持 frontmatter 的 `cover/coverImage/featureImage/image`；也兼容 `<!-- cover_path: ./cover.png -->`。CLI 封面路径相对当前工作目录，文章中封面和正文图片路径相对文章所在目录。封面只接受本地文件，网络 URL 不当作文件下载。

正文图片只处理普通 `![说明](./image.png)` 语法；HTTP(S)/data 图片链接保留，不主动下载。带标题、空格、嵌套括号或引用式图片不保证自动处理，建议先使用简单路径。上传后的远程 URL 只用于送入平台的正文，原 Markdown 文件不会被覆盖。文件不存在/上传失败将产生警告，草稿可能仍保留无法访问的本地链接；必须在结果中提示。

## 成功判定与限制

保存需要匹配目标平台草稿保存接口的 HTTP 成功响应和业务成功字段。页面改版或接口变化会返回未确认/错误，不自动扩大为正式发布。
CSDN 匹配 `blog-console-api/v1/postedit/saveArticle` 或 `v3/mdeditor/saveArticle`、`code: 200` 和有效文章 ID。

草稿流程仍需线上实测。发生超时先查草稿箱，再决定是否重新保存；不要自动批量重试。
