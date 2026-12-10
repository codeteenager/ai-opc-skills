---
name: jacob-post-to-wechat
display_name: "Jacob 公众号草稿助手"
display_name_en: "Jacob WeChat Official Account Draft Assistant"
description: Posts content to WeChat Official Account (微信公众号) via API or Chrome CDP. Uses supplied literal text or existing HTML directly, without Markdown rendering, themes, or citation rewriting. Supports articles (文章) and image-text posts (贴图) with multiple images. Use when user mentions "发布公众号", "post to wechat", "微信公众号", or "贴图/图文/文章".
description_zh: "通过 API 或 Chrome CDP 将原文、现有 HTML 和图片保存为公众号草稿，不排版或正式群发。"
description_en: "Save supplied text, existing HTML, and images as WeChat Official Account drafts through API or Chrome CDP, without Markdown rendering or group sending."
version: "1.0.0"
author: "Jiang Shuaijie (Jacob)"
examples_zh:
  - "通过 API 将这段原文和指定封面保存为公众号草稿。"
  - "将这份现有 HTML 上传到公众号草稿箱，不重新排版。"
  - "用我提供的文字和图片准备公众号图文草稿，不群发。"
examples_en:
  - "Save this supplied text and cover as an Official Account draft through the API."
  - "Upload this existing HTML as a draft without restyling it."
  - "Prepare an image-text draft from my supplied text and images without group sending."
metadata:
  author: Jacob (Jiang Shuaijie)
  maintainer: codeteenager
  openclaw:
    homepage: https://github.com/codeteenager/jacob-skills
    requires:
      anyBins:
        - bun
        - npx
---

# Jacob Post to WeChat Official Account

Save supplied content to the Official Account draft box via local API or Chrome CDP. This skill does not group-send or formally publish a draft.

## Content Contract

- Use the user's supplied text unchanged. Do not parse Markdown/frontmatter, render Mermaid, apply themes, rewrite links into citations, generate title/summary, or summarize/truncate the body.
- Pass literal text with `--content`; require a separately supplied `--title`. Ask for missing required metadata rather than deriving it from the body.
- API also accepts a text file; every non-HTML file, including `.md`, is read literally. Browser article mode accepts `--content` or an existing `--html` file.
- Browser articles copy existing HTML as Chrome-rendered rich text and paste it through CDP into the checked body editor. This is browser rendering, not Markdown conversion. API uploads may replace image sources with WeChat-hosted URLs.
- The API's article content field requires HTML: literal text is only escaped and line breaks encoded, without a Markdown renderer or decorative layout.
- Images must be supplied explicitly (`--image`, `--images`, `--cover`) or already present in HTML. Markdown image syntax remains literal text.
- Removed options: `--markdown`, `--theme`, `--color`, `--cite`, `--no-cite`. Old `default_theme` / `default_color` preferences are ignored.

## Runtime and Scripts

Run scripts through the host's Bash/terminal tool. Set `SKILL_DIR` to the actual absolute directory containing the loaded `SKILL.md`; do not assume it is under the current project's `skills/` directory or expect automatic placeholder substitution. Set it again in each independent Bash call. Keep the working directory at the user's project root for configuration discovery.

The examples use Bun. If Bun is unavailable and runtime download is permitted, replace the `bun` prefix with `npx -y bun`. Install the bundled script dependencies when missing:

```bash
SKILL_DIR="/absolute/path/to/jacob-post-to-wechat" # Replace with the installed directory
(cd "$SKILL_DIR/scripts" && bun install --frozen-lockfile)
```

API mode needs credentials and network access. Browser mode additionally needs an interactive Chrome session; HTML/image pasting needs system clipboard support. A Bash tool alone does not satisfy these conditions. Do not silently change methods or report success when the host cannot run the required mode.

Chrome CDP utilities are bundled as source in `scripts/lib/chrome-cdp/index.ts` and imported locally. No `baoyu-chrome-cdp` npm package or sibling directory is required. The bundled upstream code retains its MIT license.

| Script | Purpose |
|--------|---------|
| `scripts/wechat-api.ts` | Literal text / existing HTML → API draft |
| `scripts/wechat-article.ts` | Literal text / existing HTML → browser article draft |
| `scripts/wechat-browser.ts` | Literal text + images → browser image-text post |
| `scripts/wechat-text.ts` | Minimal text escaping and image-text length validation |
| `scripts/check-permissions.ts` | Environment checks |

Reply in the user's language. Use a runtime user-input tool if available and applicable; otherwise ask in chat.

## Preferences and Accounts

Load the first existing EXTEND.md, without merging files:

1. `.jacob-skills/jacob-post-to-wechat/EXTEND.md` in the working directory.
2. `${XDG_CONFIG_HOME:-$HOME/.config}/jacob-skills/jacob-post-to-wechat/EXTEND.md`.
3. `$HOME/.jacob-skills/jacob-post-to-wechat/EXTEND.md`.

Chrome profiles use the `jacob-skills` application directory. Override with
`JACOB_CHROME_PROFILE_DIR`, `WECHAT_BROWSER_PROFILE_DIR`, or an explicit `--profile`.
Existing credentials and preferences are not moved automatically; place them in
the Jacob configuration paths before running this renamed skill.

If absent, read @references/config/first-time-setup.md. Do not ask about themes or colors.

```md
default_publish_method: browser
default_author:
need_open_comment: 1
only_fans_can_comment: 0
chrome_profile_path:
```

For account selection and credential priority, read @references/multi-account.md. Resolve ambiguous or unknown accounts before invoking scripts. Author: explicit CLI value, then configured default. Comments: account setting, global setting, then enabled/all readers.

## Workflow

1. Load preferences and select the intended account.
2. Take the supplied literal text or existing HTML. Obtain title separately for text input; author and summary are optional. Do not create intermediate Markdown or rendered HTML files.
3. Choose `api` or `browser` from the user's choice or configured default; ask if unresolved.
4. Configure API credentials using @references/api-setup.md if needed. Browser mode requires a logged-in Chrome profile; if login is required, let the user scan the QR code. Show the current QR through the host's image tool or an accessible local attachment; do not assume absolute-path Markdown images render in every host.
5. For API article type `news`, require an explicit cover or a body image that can be used as cover. Local paths and HTTP(S) image URLs are accepted. SVG body images must be supplied as PNG/JPG instead.
6. Run the appropriate command below. Report draft identifiers only after the script confirms success.

### API Article

```bash
bun "$SKILL_DIR/scripts/wechat-api.ts" --title "标题" --content "原文内容" --cover /path/cover.png
bun "$SKILL_DIR/scripts/wechat-api.ts" article.txt --title "标题" --cover /path/cover.png
bun "$SKILL_DIR/scripts/wechat-api.ts" article.html --title "标题" --cover /path/cover.png
```

Optional: `--author`, `--summary`, `--source-url`, repeatable `--image`, `--account`.
`--image` appends body images after the text; absent an explicit cover, the first body image can become the cover.
`--dry-run` inspects input without credentials, upload, or draft creation. It does not verify cover availability or server acceptance.

`--type newspic` accepts literal text plus explicit images; the supplied body remains plain text without whitespace normalization.

### Browser Article

```bash
bun "$SKILL_DIR/scripts/wechat-article.ts" --title "标题" --content "原文内容"
bun "$SKILL_DIR/scripts/wechat-article.ts" --title "标题" --content "原文内容" --cover cover.png
bun "$SKILL_DIR/scripts/wechat-article.ts" --html article.html --title "标题" --cover cover.png
```

Browser article mode always saves a draft. `--submit` is retained for compatibility, not a preview switch. Optional `--image` inserts images before literal text; optional `--cover <path>` uploads a local image as the article cover through the editor's image library, with the crop step confirmed automatically. Read @references/article-posting.md for profile and CDP options.

Article HTML and images use the system clipboard; running this flow replaces its current contents. Keep Chrome interactive and avoid manual clipboard changes until pasting finishes. Pure text is still entered directly. Image-text mode uses its separate image upload flow.

### Browser Image-Text

```bash
bun "$SKILL_DIR/scripts/wechat-browser.ts" --title "标题" --content "原文内容" --images /path/images
bun "$SKILL_DIR/scripts/wechat-browser.ts" --title "标题" --content "原文内容" --image /path/image.png --submit
```

Requires 1–9 images. The script rejects titles over 20 characters or content over 1000 characters instead of silently shortening them. Without `--submit`, it composes only; do not report a saved draft. Read @references/image-text-posting.md.

## Completion and Troubleshooting

Report input mode, method, title, supplied images, and whether a draft was actually saved. API success includes `media_id`; browser article success includes `appmsgid`. Direct the user to the Official Account draft box for review.

- Missing credentials: read @references/api-setup.md.
- Chrome unavailable: set `WECHAT_BROWSER_CHROME_PATH` or install Chrome.
- Login timeout: ask the user to scan QR; optional `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` sends the article login QR to Telegram.
- Missing API cover: obtain `--cover` or `--image`; do not generate a cover automatically.
- Unknown rendering option: replace old Markdown commands with `--title` + `--content` or existing HTML.
- Oversized image-text content: ask the user for an approved shorter version; never silently truncate.
- Invalid API IP: add the local egress IP to the WeChat API allowlist, or use browser mode.
