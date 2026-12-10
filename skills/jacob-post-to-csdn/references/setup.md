# 环境与无头登录

## 环境

```bash
npm ci --prefix "$SKILL_DIR/scripts"
agent-browser --version
# 仅缺少 CLI / 可用受控浏览器时安装，不自动升级已有版本
npm install -g agent-browser
agent-browser install
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" "$SKILL_DIR/scripts/check-environment.ts"
```

Node.js 22+、agent-browser 0.45.0；可用 `AGENT_BROWSER_BIN` 指定 CLI，`AGENT_BROWSER_EXECUTABLE_PATH` 指定已安装的 Chrome 可执行文件。不要安装扩展、扫描 CDP 或切换回 Playwright。环境检查仅使用独立 session 的空白页，不访问平台或提交文章。宿主须允许 CLI 和 daemon 持续运行，不擅自 sudo。

每次创建唯一 session，1440×960 视口；独立加载权限 600 的临时状态文件，关闭后清理。Chrome 语言参数及进程 `TZ=Asia/Shanghai` 不等同于完整 locale/timezone 仿真。

## 登录

文章命令内置登录检查，通常不必单独执行登录命令。仅登录/更新状态：

```bash
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/ensure-login.ts" --login-timeout 180000
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/check-login.ts"
```

默认无头且无需 TTY。未登录时，在同一 session 打开 CSDN 官方独立登录页（创作者中心登录页为 iframe），截图 `.public-code` 的实际微信二维码，不把静态装饰图或 APP 下载图当二维码。stderr `qr-ready` 包含最新图片路径、等待截止时间及刷新标记；宿主立即展示，用户用微信扫一扫并确认。首次默认等待 180 秒，`--login-timeout` 可调整；最多三次确认过期/轮换的更新，每版文件路径不同，终止后全部清理。

登录先通过官方只读 `g-api.csdn.net/community/toolbar-api/v1/get-user-info` 检查。当前该接口的已登录资料可能没有账号名，此时读取本次导航中创作者页面自身收到的 `blog-console-api/v1/user/info` 成功响应，以 `data.username` 确认账号；不复制签名或重放请求，不复用上次导航的响应，也不依赖页面标题、非空 Cookie 或可修改昵称。403/429 或安全验证停止。导出状态须在新无头 session 验证同一账号后才保存。

`ensure-login.ts` 默认复用有效状态，不重复导出。`export-storage-state.ts` 是兼容旧入口，调用同一无头登录流程并显式导出，不再等待终端 Enter。`--output` 指定状态路径；已有显式输出或兼容导出路径需 `--overwrite` 才能覆盖。文章/默认登录流程可安全更新失效状态，发现并发文件修改或符号链接则拒绝覆盖。目录 700，状态文件 600。

## 配置查找

1. 显式 `--state` 或 `--cookie`（互斥；损坏/缺失即报错，不切换账号）。
2. 当前工程 `.jacob-skills/jacob-post-to-csdn/`。
3. `${XDG_CONFIG_HOME:-$HOME/.config}/jacob-skills/jacob-post-to-csdn/`。
4. `$HOME/.jacob-skills/jacob-post-to-csdn/`。

每个目录优先 `storageState.json`，其次 `cookies.json`。默认文件全缺失允许扫码，成功默认保存在项目目录。Cookie JSON 为 `name/value/domain` 数组；storage state 含 `cookies/origins`，兼容旧导出结构。凭证不提交 Git，不输出到聊天；自定义路径自行确保忽略。

以上目录可放 `EXTEND.md`，仅读取首个存在文件的 YAML/JSON frontmatter。支持 `defaultTimeoutMs/defaultTags/defaultCategories/defaultOriginalFlag`；CLI > 文章 > 配置。元数据只解析并提示人工设置，未指定时不替用户宣称原创。

验证：`npm run typecheck && npm test`；`npm run test:browser` 为可选真实无头 CLI 本机测试，只访问 localhost，不提交平台文章。
