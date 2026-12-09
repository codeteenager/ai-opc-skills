# 首次配置与登录

## 运行环境

Node.js 22+，本 skill 可独立复制。安装本地数据处理依赖，并检查 agent-browser CLI：

```bash
npm ci --prefix "$SKILL_DIR/scripts"
agent-browser --version
# 仅缺少 CLI 时安装；不重复安装、不自动升级已有版本
npm install -g agent-browser
# 仅缺少可用受控浏览器时，按官方提示安装
agent-browser install
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" "$SKILL_DIR/scripts/check-environment.ts"
```

实际脚本已验证 agent-browser 0.45.0 的 `fill/type/upload/eval --stdin/network request/state save` 等接口。旧版本缺少这些能力时停止并报告，不切换回 Playwright。可用 `AGENT_BROWSER_BIN` 指定 CLI 绝对路径，`AGENT_BROWSER_EXECUTABLE_PATH` 指定已安装的受控浏览器可执行文件。

不需要 Chrome/Edge 扩展或其他浏览器 skill。环境检查只在脚本专用 session 中打开空白页并设置本地内容，不访问平台、不读取登录态。Linux 系统依赖按官方安装提示处理，不擅自使用 sudo。宿主必须允许执行 CLI 并维持 daemon；子进程被清理时报告环境错误，不重复提交文章。

本流程和旧版一样加载显式/自动发现的登录态，创建独立受控浏览器，不自动接管日常 Chrome，不扫描 CDP。每次使用唯一 session，结束时只关闭自己的 session。Cookie/状态文件先规范化到权限 600 的临时文件，通过 `--state` 加载，关闭后清理；不在命令参数或日志中输出凭证内容。

受控浏览器保持 1440×960 的视口，通过 Chrome 语言参数与 `TZ=Asia/Shanghai` 启动。CLI 不提供原 Playwright 的 context locale/timezoneId 参数；这不是相同的时区/语言仿真机制，当前草稿逻辑不依赖日期或本地化字符串的精确仿真。

## 登录态

正常流程全程无头，不要求交互终端。先检查已有状态；未登录时打开掘金实际登录弹窗并截取其中的扫码区域，由用户用稀土掘金 APP 扫码确认：

```bash
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" "$SKILL_DIR/scripts/ensure-login.ts"
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" "$SKILL_DIR/scripts/check-login.ts"
```

`ensure-login.ts` 支持 `--state` / `--cookie`、`--timeout`（单次操作默认 45000）、`--login-timeout`（扫码等待默认 180000）、`--qr-output`（必须是新路径）、`--output` 和 `--overwrite`，不支持 `--headful`。可用 `npm run auth:login --prefix "$SKILL_DIR/scripts"` 调用。

可直接运行文章入口，它包含相同的登录检查，不必先依次执行多个登录命令。

stderr 及时输出 `{"event":"qr-ready","qrPath":"绝对路径","waitDeadline":"ISO时间","refreshed":false,...}`。宿主必须在进程仍运行时立即展示最新路径的图片，继续保留同一 session 等待。每版使用不同文件路径；刷新后必须确认二维码身份变化且已就绪，最多确认三次刷新。`--qr-output` 首版使用指定路径，后续加 `-2/-3/-4` 序号，不覆盖已有文件。`waitDeadline` 不是平台二维码精确失效时间。

`login-progress` 状态为 `expired/scanned/confirmed/closed`：旧二维码过期后不再推荐；已扫码仍需 APP 确认和账号验证；closed 表示所有二维码文件已清理。刷新未更新时停止，不重复计为多次过期。成功/失败后删除本次生成的全部二维码；二维码不能作为普通图片资产保存或上传。

登录检查使用页面中的固定只读“当前用户”接口确认身份，不根据页面标题或 Cookie 数量猜测。只有确认登录后，才导出状态并在第二个独立无头 session 中验证同一账号；验证通过才原子写入权限 600 的文件，新建目录权限 700，检测到输出变化或符号链接时拒绝覆盖。

无已有 storage state 时默认保存到当前项目 `.jacob-skills/jacob-post-to-juejin/storageState.json`。已有 storage state 有效时直接复用，不重复导出或重写文件；重新扫码后才验证并更新该文件。Cookie JSON 作为输入保留不动，新的完整状态保存到项目目录。`ensure-login.ts` 的默认状态更新不要求 `--overwrite`；显式 `--output` 已存在时必须指定 `--overwrite`。`export-storage-state.ts` 仅作为旧命令兼容包装保留，正常使用统一选择 `ensure-login.ts`；明确导出时仍验证状态，其已有输出要求 `--overwrite`。

`check-login.ts` 只检查，不触发扫码、不写凭证或文章。无默认文件时用空状态检查，未登录返回 JSON 和退出码 2；网络/平台异常退出码 1，不自动进入扫码。登录命令成功退出码 0，未完成/异常退出码 1。首次没有默认状态可扫码；显式 `--state`/`--cookie` 缺失或损坏则报错，不悄悄切换账号。

凭证查找顺序：

1. 显式 `--state` 或 `--cookie`（互斥，文件无效时直接报错，不悄悄切换账号）。
2. 当前项目 `.jacob-skills/jacob-post-to-juejin/`。
3. `${XDG_CONFIG_HOME:-$HOME/.config}/jacob-skills/jacob-post-to-juejin/`。
4. `$HOME/.jacob-skills/jacob-post-to-juejin/`。

每个目录优先 `storageState.json`，再找 `cookies.json`；项目级 Cookie 优先于用户级 storage state。Cookie 文件需为含 `name/value/domain` 的数组；storage state 为 含 `cookies` 和 `origins` 的状态对象（兼容已有 Playwright 导出结构）。
不要把凭证提交到 Git 或复制到聊天中。自定义输出路径必须自行确保不被版本管理。

## 可选偏好

以上第 2–4 项目录可放置 `EXTEND.md`。只读取第一个存在的文件，不合并多级设置；配置采用 YAML frontmatter：

```markdown
---
defaultTimeoutMs: 45000
defaultTags:
  - 技术
defaultColumn: 我的专栏
---
```

另支持 `defaultVisibility`。
旧元数据偏好仅兼容读取并提示手动设置，不自动操作控件。CLI 优先于文章 frontmatter，文章优先于偏好。命令行 `--tags ""` 可覆盖为空标签。

## 本地验证

`npm test --prefix "$SKILL_DIR/scripts"` 和 `npm run typecheck --prefix "$SKILL_DIR/scripts"` 检查回归与类型。已安装可用 agent-browser 浏览器后，可运行 `npm run test:browser --prefix "$SKILL_DIR/scripts"`；该测试只操作 localhost，不读取真实登录态、不访问或提交掘金，用于验证原生 CLI、长正文替换、自动保存捕获和二维码身份变化。不能替代平台线上验收。
