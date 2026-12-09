# 首次配置

只有用户希望保存默认设置或缺少必要信息时才执行本流程。已有明确参数和可用密钥时，可直接生成，不强制创建偏好文件。

1. 询问尚未确定的服务商。支持 Google、OpenAI、Azure、OpenRouter、DashScope、Z.AI、MiniMax、即梦、Seedream、Replicate、Agnes；不只限于示例模型。
2. 用户需要自定义模型时询问模型 ID；否则可使用适配器默认值。Azure 使用准确部署名。
3. 默认质量为 `2k`，用户需要预览时可选择 `normal`。比例和尺寸按用户要求设置，不必逐项重复询问。
4. 确认偏好保存范围：项目、XDG 或用户目录；路径见 SKILL.md。
5. 只保存已确认的设置。密钥放环境变量或 `.env`，不写入偏好或对话输出。

使用当前模式可用的提问工具，工具不可用时直接在聊天中询问。已有配置时只改用户要求的字段，不清空其他模型设置。

最小偏好示例：

```yaml
---
version: 1
default_provider: dashscope
default_quality: 2k
default_aspect_ratio: "16:9"
default_model:
  dashscope: qwen-image-2.0-pro
---
```

如用户使用 OpenAI 兼容网关，只有确认其需要比例型 `size` 与分辨率元数据时才设置 `default_image_api_dialect: ratio-metadata`；否则使用 `openai-native`。

完整格式与凭证变量见 `preferences-schema.md`（同目录）。配置完成后继续执行用户请求的图片生成，不把配置保存当作图片生成成功。
