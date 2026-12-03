# Browser Image-Text Posts

Pass the title and body explicitly; both are used unchanged.

```bash
${BUN_X} {baseDir}/scripts/wechat-browser.ts --title "标题" --content "原文内容" --images /path/images
${BUN_X} {baseDir}/scripts/wechat-browser.ts --title "标题" --content "原文内容" --image /path/1.png --image /path/2.png --submit
```

| Option | Behavior |
|--------|----------|
| `--title` | Required, up to 20 characters; oversized input is rejected |
| `--content` | Required, up to 1000 characters; oversized input is rejected |
| `--images` | Image directory, sorted alphabetically by filename |
| `--image` | Explicit image path; repeatable |
| `--submit` | Save as draft; otherwise compose only |
| `--profile` | Chrome profile directory |
| `--account` | Account alias |

Requires 1–9 images. No Markdown/frontmatter extraction or automatic text compression. Ask the user to approve shorter text if input exceeds the script limits.
