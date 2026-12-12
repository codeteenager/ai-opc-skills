# 环境、独立会话与登录态

## 环境

运行需要 Node.js 22+、本技能的 npm 开发依赖、agent-browser CLI 和受控 Chrome。已验证 agent-browser 0.45.0；不自动升级已有 CLI，也不回退到浏览器插件或 Playwright。

```bash
npm ci --prefix "$SKILL_DIR/scripts"
agent-browser --version
# 仅在缺少 CLI/受控浏览器且宿主允许安装时运行
npm install -g agent-browser
agent-browser install
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/check-environment.ts"
```

环境检查仅启动本次独立 session 并使用空白页，不访问即刻、不读取账号。CLI 可通过 `AGENT_BROWSER_BIN` 指定，可通过 `AGENT_BROWSER_EXECUTABLE_PATH` 指定已安装 Chrome。不要扫描用户 CDP、导入日常浏览器 Profile 或自动 sudo。

脚本默认无头，唯一 session、1440×960 视口，继承的 CDP/provider/profile/state/session 目标会被移除，临时目录 700、临时状态 600。结束只关闭自己创建的 session 并删除临时状态。浏览器语言与进程时区参数不等同于完整 locale/timezone 仿真。

## 登录态查找

按顺序选取一个文件，不合并：

1. 显式 `--state`。
2. 当前工程 `.jacob-skills/jacob-post-to-jike/storageState.json`。
3. `${XDG_CONFIG_HOME:-$HOME/.config}/jacob-skills/jacob-post-to-jike/storageState.json`。
4. `$HOME/.jacob-skills/jacob-post-to-jike/storageState.json`。

默认文件全部缺失时允许扫码，保存到工程目录；显式路径缺失、损坏或是符号链接时直接报错，不切换账号。状态是含 `cookies/origins` 的 JSON，可能包含本地存储凭证，禁止展示或提交。发布结果记录不能作为登录凭证，不导入托管 Profile。

首次仅登录：

```bash
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/ensure-login.ts" --login-timeout 180000
```

输出的 `account` 为网站当前账号响应的 `username`，需用户确认后用于发布命令的 `--account`。可选 `--account` 用于限定登录账号。登录态必须先在新无头 session 验证同一账号，再以权限 600 保存；并发修改或符号链接不会被覆盖。

登录页面的二维码目前是 `canvas[role="img"][class*="_qrCode_"]`。只截取实际可见的唯一二维码，不把装饰图或 App 下载图当二维码。stderr `qr-ready` 输出真实文件路径、等待截止时间及更新标记；宿主必须在进程等待时立即展示，由用户用即刻 App 扫码和手机确认。更新版本最多三次，超时或访问受限停止，所有二维码在终止后清理。

## 维护验证

```bash
cd "$SKILL_DIR/scripts"
npm run typecheck
npm test
npm run test:browser
```

单元测试不访问平台；真实 CLI 浏览器测试仅使用 localhost 测试页面，不登录即刻、不发布真实动态。通过测试不等于已在当前平台账号完成真实发布。
