# Z.AI GLM-Image

Default model: `glm-image`.

## Models

**`glm-image`** (recommended default)

- Text-to-image only (no `--ref` support yet)
- Native `quality` options are `hd` and `standard`; this skill maps `2k → hd` and `normal → standard`
- Recommended sizes: `1280x1280`, `1568x1056`, `1056x1568`, `1472x1088`, `1088x1472`, `1728x960`, `960x1728`
- Custom `--size` requires width/height in `[1024, 2048]`, divisible by `32`, total pixels ≤ `2^22`

**`cogview-4-250304`** (legacy family, same endpoint)

- Custom `--size` requires width/height in `[512, 2048]`, divisible by `16`, total pixels ≤ `2^21`

## Behavior Notes

- The request explicitly includes `watermark_enabled: false` by default; no extra CLI option is needed.
- BigModel's API default is watermarking enabled. Disabling it requires an account that has signed the disclaimer under 个人中心 → 安全管理 → 去水印管理. The adapter does not automatically enable watermarks if this permission is missing.
- The sync API returns a temporary URL; jacob-image-gen downloads it and writes locally
- The sync API returns one image per request.

## Official References

- [BigModel 图像生成 API（watermark_enabled 参数）](https://docs.bigmodel.cn/api-reference/%E6%A8%A1%E5%9E%8B-api/%E5%9B%BE%E5%83%8F%E7%94%9F%E6%88%90)
- [GLM-Image Guide](https://docs.z.ai/guides/image/glm-image)
- [Generate Image API](https://docs.z.ai/api-reference/image/generate-image)
