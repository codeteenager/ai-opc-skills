# 首次配置与登录

## 运行环境

Node.js 22+。两个 skill 分别安装依赖，可独立复制使用：

```bash
npm ci --prefix "$SKILL_DIR/scripts"
(cd "$SKILL_DIR/scripts" && npx playwright install chromium)
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" "$SKILL_DIR/scripts/check-environment.ts"
```

环境检查只打开本地 Chromium，不联网。Linux 的系统依赖按 Playwright 安装提示处理；无图形环境无法使用手动登录导出，可在有图形界面的设备上导出后安全传入 `--state`。

## 登录态

在交互终端运行，会打开独立浏览器。由用户自行登录CSDN并确认进入创作者中心，再回到终端按 Enter：

```bash
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" "$SKILL_DIR/scripts/export-storage-state.ts"
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" "$SKILL_DIR/scripts/check-login.ts"
```

导出默认写入当前项目 `.jacob-skills/jacob-post-to-csdn/storageState.json`，新建目录权限 700、凭证文件权限 600。不自动覆盖已有文件；明确替换时使用 `--overwrite`。可用 `--output /absolute/path/storageState.json` 指定路径。
登录检查只访问创作者页面，不抓取运营报表，不保存或发布文章。页面结构变化可能导致无法确认，请用 `--headful` 人工检查。

凭证查找顺序：

1. 显式 `--state` 或 `--cookie`（互斥，文件无效时直接报错，不悄悄切换账号）。
2. 当前项目 `.jacob-skills/jacob-post-to-csdn/`。
3. `${XDG_CONFIG_HOME:-$HOME/.config}/jacob-skills/jacob-post-to-csdn/`。
4. `$HOME/.jacob-skills/jacob-post-to-csdn/`。

每个目录优先 `storageState.json`，再找 `cookies.json`；项目级 Cookie 优先于用户级 storage state。Cookie 文件需为含 `name/value/domain` 的数组；storage state 为 Playwright 导出的对象。
不要把凭证提交到 Git 或复制到聊天中。自定义输出路径必须自行确保不被版本管理。

## 可选偏好

以上第 2–4 项目录可放置 `EXTEND.md`。只读取第一个存在的文件，不合并多级设置；配置采用 YAML frontmatter：

```markdown
---
defaultTimeoutMs: 45000
defaultTags:
  - 技术
defaultCategories:
  - 技术笔记
---
```

另支持 `defaultOriginalFlag: true/false`。未配置且文章未指定时不自动宣称原创。
CLI 元数据优先于文章 frontmatter，文章优先于偏好。命令行 `--tags ""` 可覆盖为空标签。
