---
name: first-time-setup
description: First-time setup flow for jacob-post-to-wechat preferences
---

# First-Time Setup

**BLOCKING**: when no EXTEND.md exists, complete this setup before ANY other step — don't ask about content, files, methods, and don't submit a draft. Ask only these questions, save EXTEND.md, then continue.

## Questions

Use the user's language (or saved language preference). Ask all questions together using the host's available user-input tool. If no such tool is available, ask them directly in chat; do not require a tool named `AskUserQuestion` or treat its absence as a setup failure.

### Question 1: Default Publishing Method

```yaml
header: "Method"
question: "Default publishing method?"
options:
  - label: "api (Recommended)"
    description: "Fast, requires API credentials (AppID + AppSecret)"
  - label: "browser"
    description: "Slow, requires Chrome and login session"
```

### Question 2: Default Author

```yaml
header: "Author"
question: "Default author name for articles?"
options:
  - label: "No default"
    description: "Leave empty, specify per article"
```

### Question 3: Open Comments

```yaml
header: "Comments"
question: "Enable comments on articles by default?"
options:
  - label: "Yes (Recommended)"
    description: "Allow readers to comment on articles"
  - label: "No"
    description: "Disable comments by default"
```

### Question 4: Fans-Only Comments

```yaml
header: "Fans only"
question: "Restrict comments to followers only?"
options:
  - label: "No (Recommended)"
    description: "All readers can comment"
  - label: "Yes"
    description: "Only followers can comment"
```

### Question 5: Save Location

```yaml
header: "Save"
question: "Where to save preferences?"
options:
  - label: "Project (Recommended)"
    description: ".jacob-skills/ (this project only)"
  - label: "User"
    description: "~/.jacob-skills/ (all projects)"
```

## Save Locations

| Choice | Path | Scope |
|--------|------|-------|
| Project | `.jacob-skills/jacob-post-to-wechat/EXTEND.md` | Current project |
| User | `~/.jacob-skills/jacob-post-to-wechat/EXTEND.md` | All projects |

## After Setup

1. Create directory if needed
2. Write EXTEND.md
3. Confirm: "Preferences saved to [path]"
4. Continue to Step 0 (load the saved preferences)

## EXTEND.md Template

### Single Account (Default)

```md
default_publish_method: [api/browser]
default_author: [author name or empty]
need_open_comment: [1/0]
only_fans_can_comment: [1/0]
chrome_profile_path:

```


### Multi-Account

```md

accounts:
  - name: [display name]
    alias: [short key, e.g. "jacob"]
    default: true
    default_publish_method: [api/browser]
    default_author: [author name]
    need_open_comment: [1/0]
    only_fans_can_comment: [1/0]
    app_id: [WeChat App ID, optional]
    app_secret: [WeChat App Secret, optional]
  - name: [second account name]
    alias: [short key, e.g. "ai-tools"]
    default_publish_method: [api/browser]
    default_author: [author name]
    need_open_comment: [1/0]
    only_fans_can_comment: [1/0]
```

## Later Changes

- Add accounts: add an `accounts:` block, move per-account settings (author, publish method, comments) into entries, give each a unique `alias` (used by `--account` and Chrome profile naming), set `default: true` on the primary.
- Edit EXTEND.md directly, or delete it to rerun setup.
