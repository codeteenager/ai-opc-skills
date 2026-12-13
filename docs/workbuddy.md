# WorkBuddy 适配与打包

依据 [WorkBuddy 官方 Skill 文档](https://open.workbuddy.cn/docs/skill)，每个技能以独立目录交付，目录内保留 `SKILL.md` 和实际需要的 `references/`、`scripts/` 等资源；不将整个仓库当作一个技能。

## 定义与执行

项目中的 skill 均提供标识 `name` 和触发描述 `description`，以及 `display_name`、`display_name_en`、`description_zh`、`description_en`、`version`、`author` 和中英文使用示例。既有 skill 的服务商和业务参数不变。

市场展示名不带 `Jacob` 前缀，发布类技能使用“发布助手”而非“草稿助手”；英文展示名同步调整。技能标识仍使用 `jacob-`，作者仍为 `Jacob`。展示名不代表新增公开发布能力：掘金、CSDN 和公众号的实际动作与限制仍以各技能说明为准。

补充资料通过 `@references/...` 按需读取。脚本通过宿主 Bash/终端能力执行；`SKILL_DIR` 由实际加载的 `SKILL.md` 绝对路径确定，不假设 WorkBuddy 安装目录，不依赖自动展开路径占位符。用户项目目录继续用于配置发现、文章和结果保存。提问和图片展示使用宿主实际可用的能力，不依赖特定工具名。

图片生成、CSDN 和公众号文章入口按文件真实路径判断是否直接启动，避免符号链接安装目录导致入口静默跳过；增加含空格的安装目录别名测试。该判断不改变业务内容、账号选择或发布动作。

| Skill | 实际运行条件 | 不变的边界 |
| --- | --- | --- |
| `jacob-image-gen` | Bun；或允许下载时使用 `npx -y bun`；服务商密钥和网络 | 单张图片生成/编辑，不切换后端冒充成功 |
| `jacob-xhs-images` | 默认需另行安装 `jacob-image-gen` 及其运行条件；宿主支持提问和图片展示 | 卡片方案与图片生成，不发布；参考图不支持时先说明并确认 |
| `jacob-xhs-writer` | 宿主文本生成与提问能力；无 API 密钥或额外运行时要求 | 仅正文、工作标题、标签、配图意图与自检，不自动发布 |
| `jacob-xhs-title` | 宿主文本生成能力；无 API 密钥或额外运行时要求 | 仅标题候选、评分、风险和测试建议，不承诺流量或审核结果 |
| `jacob-post-to-juejin` | Node.js 22+、npm 依赖、agent-browser CLI 及受控浏览器 | 默认无头，仅草稿；扫码及独立读回 |
| `jacob-post-to-csdn` | Node.js 22+、npm 依赖、agent-browser CLI 及受控浏览器 | 默认无头，仅草稿；扫码及独立读回 |
| `jacob-post-to-wechat` | Bun 和脚本依赖；API 密钥，或交互 Chrome/CDP；图片/HTML 粘贴需要剪贴板 | 原文/现有 HTML 入草稿，不重新排版或群发 |
| `jacob-post-to-jike` | Node.js 22+、npm 依赖、agent-browser CLI 及受控 Chrome | 默认无头；App 扫码及账号确认；原文仅发送一次，新会话核验后才报告成功 |

安装技能不会自动安装上述运行时，也不保证当前宿主已经连接浏览器。掘金、CSDN 和即刻未登录时须保持同一脚本进程运行，及时读取 `qr-ready` 并展示有效二维码；宿主必须支持长任务/后台进程与图片或附件展示。仅有一次阻塞 Bash 调用而无法在等待期间展示二维码，不满足首次登录条件。

即刻使用自带脚本和独立无头 agent-browser 会话，不依赖托管 Profile、浏览器扩展或 Playwright。即刻会真实发送动态，必须先由用户确认原文和网站账号 `username`，再使用 `--publish --account`；已有草稿、图片/视频附件或圈子不明时停止。结果未确认只读回同一动态 ID，不自动重发。登录时使用即刻 App 扫码。

`jacob-xhs-images` 的 ZIP 不内嵌图片生成适配器，需在宿主中同时安装 `jacob-image-gen`，或由用户明确选择其他实际可用的生成后端。两个 skill 的安装目录不必相邻。默认先生成封面，再将封面作为后续页参考；模型不支持参考图时必须先确认替代方案。并行生成取决于宿主能力，不支持时串行。

## 校验和生成 ZIP

`jacob-xhs-writer` 和 `jacob-xhs-title` 可各自独立安装；只有用户请求下一步时才衔接另一技能或 `jacob-xhs-images`。

以下是仓库维护工具，不是已安装 skill 的额外运行依赖。使用 Python 3.10+：

```bash
python3 -m pip install -r scripts/requirements-dev.txt
python3 scripts/workbuddy_skills.py --validate-only
python3 -m unittest discover -s scripts -p 'test_workbuddy_skills.py'
python3 scripts/workbuddy_skills.py
```

默认为自动发现的每个 skill 生成独立 ZIP 到 `dist/workbuddy/`，每个 ZIP 仅有对应 skill 的顶层目录，例如：

```text
jacob-post-to-csdn/
  SKILL.md
  references/
  scripts/
```

仅生成指定技能或使用新的输出目录：

```bash
python3 scripts/workbuddy_skills.py --skill jacob-image-gen --output dist/workbuddy-image
```

工具检查必填字段、目录名、引用和脚本路径，拒绝覆盖已有 ZIP，排除 `node_modules`、本地偏好、`.env`、登录态、缓存和常见凭证文件，保留依赖清单、锁文件、源码与 LICENSE。`dist/` 不提交 Git。打包前仍应确认源代码和资源中没有手工嵌入密钥。

### 上传目录层级

上传服务仅支持 `技能根目录/二级目录/文件`，例如 `jacob-post-to-wechat/scripts/chrome-cdp.ts`；不能包含 `scripts/lib/` 或 `references/config/` 等嵌套目录。元数据校验通过不代表目录层级符合上传要求。

上传前使用 `--check-layout` 检查选定技能；可与打包一起执行，发现嵌套文件时会在生成 ZIP 前停止：

```bash
python3 scripts/workbuddy_skills.py --skill jacob-post-to-wechat --validate-only --check-layout
python3 scripts/workbuddy_skills.py --skill jacob-post-to-wechat --check-layout --output dist/workbuddy/new-release
```

公众号技能已采用两级目录布局；`jacob-image-gen` 和 `jacob-xhs-images` 仍有嵌套资源，需要调整后才能满足该上传限制，不能将原有 ZIP 视为可直接上传。

生成 ZIP 不代表已提交市场或通过平台审核。按照官方开放平台流程选择对应 ZIP，补充合作方信息并提交；本仓库工具不会登录 WorkBuddy、上传或发布技能。导入后还需要在实际 WorkBuddy 环境验证依赖安装、图片展示、扫码等待和浏览器权限。
