# 即刻文字发布与核验

## 参数与退出码

`post.ts`：

| 参数 | 用途 |
| --- | --- |
| `--file` | 必填，完整 UTF-8 纯文本；不解析 frontmatter、不 trim |
| `--dry-run` | 离线预览，不加载凭证、不启动浏览器 |
| `--publish` | 与预览互斥；仅在用户授权后使用 |
| `--account` | 发布必填，已核实的网站 `username` |
| `--state` | 显式已有登录态；缺失/损坏不回退 |
| `--output` | 可选新结果路径，禁止覆盖原文、登录态及已有文件 |
| `--timeout` | 单步操作/核验预算，默认 45000 毫秒 |
| `--login-timeout` | 扫码等待预算，默认 180000 毫秒 |

不支持图片、视频、圈子、自动附加话题、托管浏览器 Profile 或批量发布参数。正文中的 `#话题#` 只作为原文保留，不宣称已选择平台话题。

退出码 `0`：预览成功，或发布/读回确认成功；`1`：输入、环境或结果文件写入错误；`2`：返回结果但发布未确认。结果写入失败不会隐藏 stdout 的动态 ID、状态和警告，不以退出码单独决定重发。

## 浏览器适配

通过自带的 `agent-browser.ts` 将脚本定位、点击、填入、截图、状态导出和只读网络观测转换为 agent-browser CLI。文本使用独立 argv 操作数，选择器和数据通过 JSON 序列化；不把正文作为 shell 或 eval 源码，不使用插件的 snapshot/ref 固定引用。

当前正文使用 `.content-editor[contenteditable="true"]`，定位所属 `form` 中唯一可用的“发送”按钮。点击前核对输入框原文、当前账号、圈子为空及无图片/视频等附件。没有唯一编辑器/按钮、页面结构变化或文字不完整时停止，不根据猜测选另一个控件。

二维码和这些选择器均来自实际页面/公开客户端结构；平台更新后须重新确认，不能绕过定位失败。链接自动展开成图片预览等附件时也会停止，不自动删除预览或代用户接受附件。

## 成功证据

仅**被动观察网页自己发出的响应**，不提取签名、不重放接口：

- 当前导航中的 `GET /1.0/users/profile`，且无 `username` 查询参数：以 `user.username` 确认当前账号，排除他人资料和旧导航响应。
- 点击前记录请求基线；仅接收本次点击之后的 `POST /1.0/originalPosts/create`。响应需 HTTP 200 且 `data` 含 ID、完整正文、作者和创建时间。
- 创建时间需属于本次发送时间窗，作者和正文完全匹配。不能用旧动态、可修改昵称或同文字历史记录来确认。
- 新 session 加载状态，打开 `https://web.okjike.com/u/{username}/post/{id}`，从本次导航的 `GET /1.0/originalPosts/get` 中核验同一 ID、账号、正文与创建时间，再报告成功。

结果示例字段：

```json
{
  "success": true,
  "submitted": true,
  "account": "verified-username",
  "content": "用户原文",
  "attemptedAt": "实际发送时间",
  "postId": "实际动态 ID",
  "postUrl": "实际动态地址",
  "verification": {
    "checkedInFreshSession": true,
    "accountMatches": true,
    "bodyMatches": true
  }
}
```

示例不是发布证据。所有字段必须来自本次执行。

## 未确认与只读复查

任何发送点击超时、响应不完整或新会话失败，都保留可得的 ID 和错误说明，不自动重发。旧 `jike-state.json` 不参与成功判断；需要记录时明确传入 `--output`。

```bash
node --import "$SKILL_DIR/scripts/node_modules/tsx/dist/loader.mjs" \
  "$SKILL_DIR/scripts/verify-post.ts" --result /absolute/path/previous-result.json
```

只读命令需要已知 ID、账号、原文和发送时间，且有效登录态已存在。它不触发扫码、不填写正文、不点击发送，也不覆盖原结果。缺少 ID 时请用户先查看账号动态；无法对应到本次发送时保持“未确认”，不得猜测或重发。
