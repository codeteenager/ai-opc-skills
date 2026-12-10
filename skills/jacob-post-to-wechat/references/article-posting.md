# Browser Article Drafts

Use supplied literal text or existing HTML directly. No Markdown rendering, theme selection or citation conversion.
Set `SKILL_DIR` to the actual installed skill directory in each Bash call, as described in SKILL.md.

```bash
bun "$SKILL_DIR/scripts/wechat-article.ts" --title "标题" --content "原文内容" --author "作者" --summary "摘要"
bun "$SKILL_DIR/scripts/wechat-article.ts" --title "标题" --content "原文内容" --image /path/image.png
bun "$SKILL_DIR/scripts/wechat-article.ts" --html article.html --title "标题" --cover /path/cover.png
```

- `--content` and `--html` are mutually exclusive. Text input requires `--title`.
- `--image` is repeatable with text input; images precede the literal body.
- `--cover <path>` uploads a local image (jpg/jpeg/png/gif/webp/bmp) as the article cover through the editor's image library; the crop dialog is confirmed automatically before the draft is saved.
- Cover success requires the thumbnail to match the single image asset observed during this upload, with image/crop dialogs closed. WeChat CDN size/crop URL variants are matched by asset identity; same-asset re-upload is allowed. Missing/ambiguous upload image evidence or an unrelated cropped asset identity stops the flow rather than claiming success. Do not manually change image selection during this flow.
- Existing HTML may provide `<title>` and author/description meta tags. Chrome renders the supplied HTML in a temporary tab; CDP copies the selected rich text and pastes it into the checked body editor. No Markdown conversion is performed.
- HTML images carrying `data-local-path` are replaced at their existing position through image clipboard paste. Explicit `--image` files are also copied and pasted. Text never interprets Markdown image syntax.
- This flow overwrites the system clipboard. Keep Chrome interactive and do not change the clipboard while it runs. Clipboard tools depend on the platform; see `scripts/copy-to-clipboard.ts`. Do not use global keystrokes as a fallback if editor focus cannot be verified.
- `--profile <dir>`, `--account <alias>` and `--cdp-port <port>` control the Chrome session.
- Article mode always saves a draft. `--submit` is a compatibility flag, not a preview switch.
- The script verifies editor focus, checks that the title was not overwritten, and waits for a saved `appmsgid` before reporting success.
- Image paste must increase the body image count before continuing; a failure stops the flow without saving.
