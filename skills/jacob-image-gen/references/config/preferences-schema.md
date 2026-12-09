# 图片生成偏好与凭证

`EXTEND.md` 使用 YAML frontmatter。当前解析器只读取下面的顶层字段，以及缩进两格的 `default_model` 项，不是通用 YAML 解析器。模型值为可选设置，不必填满所有服务商。

```yaml
---
version: 1
default_provider: google
default_quality: 2k
default_aspect_ratio: "16:9"
default_image_size: null
default_image_api_dialect: null
default_model:
  google: gemini-3-pro-image
  openai: null
  azure: null
  openrouter: null
  dashscope: null
  zai: null
  minimax: null
  jimeng: null
  seedream: null
  replicate: null
  agnes: null
---
```

- `default_provider`：支持的服务商标识，或 `null` 由脚本检测。
- `default_quality`：`normal` / `2k`，或 `null` 使用默认 `2k`。
- `default_aspect_ratio`：如 `1:1`、`16:9`、`9:16`，实际支持范围由模型决定。
- `default_image_size`：`1K` / `2K` / `4K`，仅适用 Google / OpenRouter。
- `default_image_api_dialect`：`openai-native` / `ratio-metadata`，或 `null`。
- `default_model`：每个服务商的模型覆盖值；Azure 填部署名。

CLI 优先于偏好。模型解析在偏好之后再读取模型环境变量，最后使用适配器默认值。未识别的偏好字段不会启用额外执行流程。

## 凭证与接口变量

| 服务商 | 凭证 | 模型变量 | 接口变量 |
|---|---|---|---|
| Google | `GOOGLE_API_KEY`，别名 `GEMINI_API_KEY` | `GOOGLE_IMAGE_MODEL` | `GOOGLE_BASE_URL` |
| OpenAI | `OPENAI_API_KEY` | `OPENAI_IMAGE_MODEL` | `OPENAI_BASE_URL` |
| Azure | `AZURE_OPENAI_API_KEY` | `AZURE_OPENAI_DEPLOYMENT`，别名 `AZURE_OPENAI_IMAGE_MODEL` | `AZURE_OPENAI_BASE_URL` |
| OpenRouter | `OPENROUTER_API_KEY` | `OPENROUTER_IMAGE_MODEL` | `OPENROUTER_BASE_URL` |
| DashScope | `DASHSCOPE_API_KEY` | `DASHSCOPE_IMAGE_MODEL` | `DASHSCOPE_BASE_URL` |
| Z.AI | `ZAI_API_KEY`，别名 `BIGMODEL_API_KEY` | `ZAI_IMAGE_MODEL`，别名 `BIGMODEL_IMAGE_MODEL` | `ZAI_BASE_URL`，别名 `BIGMODEL_BASE_URL` |
| MiniMax | `MINIMAX_API_KEY` | `MINIMAX_IMAGE_MODEL` | `MINIMAX_BASE_URL` |
| 即梦 | `JIMENG_ACCESS_KEY_ID` + `JIMENG_SECRET_ACCESS_KEY` | `JIMENG_IMAGE_MODEL` | `JIMENG_BASE_URL` |
| Seedream | `ARK_API_KEY` | `SEEDREAM_IMAGE_MODEL` | `SEEDREAM_BASE_URL` |
| Replicate | `REPLICATE_API_TOKEN` | `REPLICATE_IMAGE_MODEL` | `REPLICATE_BASE_URL` |
| Agnes | `AGNES_API_KEY` | `AGNES_IMAGE_MODEL` | `AGNES_BASE_URL` |

额外参数：Azure 可配置 `AZURE_API_VERSION`；即梦可配置 `JIMENG_REGION`；OpenRouter 可配置 `OPENROUTER_HTTP_REFERER` / `OPENROUTER_TITLE`；OpenAI 兼容网关可配置 `OPENAI_IMAGE_API_DIALECT`，部分网关可用 `OPENAI_IMAGE_USE_CHAT=true`。

密钥读取顺序：进程环境变量 > `<cwd>/.jacob-skills/.env` > `$HOME/.jacob-skills/.env`。`.env` 示例（仅占位符）：

```dotenv
DASHSCOPE_API_KEY=your-api-key
DASHSCOPE_IMAGE_MODEL=qwen-image-2.0-pro
```

OpenAI 必须使用 API 密钥，缺少密钥时停止，不自动改用其他图片后端。
