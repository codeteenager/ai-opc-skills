---
name: jacob-post-to-jike
display_name: "Jacob 即刻发布助手"
display_name_en: "Jacob Jike Publisher"
description: 使用浏览器发布即刻（Jike）文字动态，支持用户提供的 Emoji、换行、链接和话题。用户要求“发到即刻”“即刻发帖”“post to jike”时使用。不用于公众号发布或自动生成帖子。
description_zh: "通过可用浏览器工具发布用户确认的即刻文字动态，保留原文并核验发布结果。"
description_en: "Publish user-approved text posts to Jike through an available browser tool, preserving the text and verifying the result."
version: "1.0.0"
author: "Jiang Shuaijie (Jacob)"
examples_zh:
  - "把这段已确认的文字原样发到我的即刻账号。"
  - "登录即刻，给我当前有效的扫码二维码。"
  - "检查刚才那条即刻动态是否发布成功，先不要重发。"
examples_en:
  - "Publish this approved text unchanged to my Jike account."
  - "Show the current QR code so I can log in to Jike."
  - "Check whether the last Jike post succeeded without sending it again."
metadata:
  author: Jacob (Jiang Shuaijie)
  maintainer: codeteenager
  homepage: https://github.com/codeteenager/jacob-skills
---

# Jacob Post to Jike

通过当前可用的浏览器工具，在用户登录的即刻账号中发布用户明确授权的文字动态。本 skill 不依赖专用托管浏览器 Profile、API 密钥或独立发帖脚本。

## 宿主能力

在 WorkBuddy 或其他宿主中，先确认真实浏览器控制工具和连接可用；Bash 本身不等同于浏览器控制能力。本 skill 不假设固定工具名，也不安装扩展或切换浏览器来绕过缺少的条件。没有可用浏览器工具时明确说明并停止。

## 内容与账号

- 使用用户提供的原文，保留标点、Emoji、空格、换行和链接。不自动改写、截断、添加话题或配图。
- 正文缺失时先询问；需要代写时先取得用户对最终正文的确认。
- 文本直接作为浏览器工具的字符串参数传入；需要 JSON 时使用正常序列化，不将文字预先转换成字面的 `\uXXXX` 转义串。
- 发布前核对当前账号。账号与用户要求不符或无法确定时，先询问，不使用其他账号代发。

## 浏览器发布流程

1. 使用当前环境提供的浏览器工具打开 `https://web.okjike.com/following`。没有可用工具或连接时说明缺少的条件，不运行仅打印流程的脚本来代替发帖。
2. 读取最新页面快照，确认登录状态。需要登录时执行下面的扫码流程。
3. 从实际页面快照定位正文输入框，填入用户原文；动态元素引用失效时重新获取，不复用示例中的固定引用。
4. 再次读取输入框，核对正文完整且未改变，确认没有意外图片、话题或圈子选择，并检查发送按钮可用。
5. 用户已明确要求发布且内容、账号均确定时，点击一次发送按钮。
6. 通过页面成功反馈及新动态中匹配的正文、作者和时间确认结果。仅点击成功、输入框清空或调用返回无异常，不足以认定已发布。
7. 确认成功后报告账号、正文和结果。若能从实际页面取得帖子链接，可提供链接。

## 扫码登录

- 在登录页获取当前二维码截图，保存到工具允许的本地位置。
- 优先用宿主图片展示能力提供二维码；支持本地 Markdown 图片时使用绝对路径，例如 `![即刻登录二维码](/absolute/path/jike-login-qr.png)`。无法内嵌时提供可访问的文件/附件，不只说“二维码已显示”。
- 使用浏览器工具的人工接管功能（若提供）让用户完成即刻 App 扫码和手机确认。
- 用户要求刷新时重新获取二维码，使用新的图片文件名，避免展示缓存的旧图片。
- 用户回复已登录后，重新读取页面确认登录已完成，不能仅根据用户回复认定浏览器会话已更新。
- 用户明确要求退出重新登录时，通过页面的退出登录入口操作，不清除其他网站的会话。

## 失败与重复发布

- 页面出现“操作过于频繁”、验证码或其他访问限制时停止自动操作，交给用户处理，不循环重试或切换账号绕过限制。
- 发送按钮禁用时检查输入和页面提示，不强制点击；需要修改正文时让用户确认。
- 发送后超时或结果不明时，先检查账号动态中是否已有对应帖子，不立即再次发送。无法确认时如实报告“结果未确认”。
- 旧动态或仅有相同文字的历史记录不能当作本次发布成功的证据。
- 登录或接管等待期间保持所需标签页；工作结束后按浏览器工具的要求清理本次创建的标签页。

## 可选发布记录

确认发布成功后，可在当前工作目录允许写入的 `.jacob-skills/jacob-post-to-jike/jike-state.json` 中记录：

- `lastPublishTime`：实际发布时间的 Unix 秒时间戳。
- `lastPublishDate`：带时区的实际发布时间。
- `lastContent`：实际发布的原文。
- `account`：已核实的账号。
- `postUrl`：从页面取得的帖子链接（有则记录）。

记录用于避免重复发布；失败、模拟流程、准备完成或未确认结果均不写成成功记录。记录写入失败时单独说明，不据此重发帖子。
