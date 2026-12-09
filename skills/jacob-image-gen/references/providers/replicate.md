# Replicate

Support is scoped to model families jacob-image-gen can validate locally and save without dropping outputs.

## Supported Families

**`google/nano-banana*`** (default: `google/nano-banana-2`)

- Supports prompt-only and reference-image generation
- Uses Replicate `aspect_ratio`, `resolution`, and `output_format`
- `--size <WxH>` is accepted only as a shorthand for a documented `aspect_ratio` plus `1K` / `2K`

**`bytedance/seedream-4.5`**

- Supports prompt-only and reference-image generation
- Uses Replicate `size`, `aspect_ratio`, and `image_input`
- Local validation blocks unsupported `1K` requests before the API call

**`bytedance/seedream-5-lite`**

- Supports prompt-only and reference-image generation
- Uses Replicate `size`, `aspect_ratio`, and `image_input`
- Local validation currently accepts `2K` / `3K` only

**`wan-video/wan-2.7-image`**

- Supports prompt-only and reference-image generation
- Uses Replicate `size` and `images`
- Max output is 2K

**`wan-video/wan-2.7-image-pro`**

- Supports prompt-only and reference-image generation
- Uses Replicate `size` and `images`
- 4K is allowed only for text-to-image; local validation blocks `4K + --ref`

## Guardrails

- Replicate supports one output image per request in this tool.
- If a model is outside the compatibility list above, jacob-image-gen treats it as prompt-only and rejects advanced local options instead of guessing a nano-banana-style schema
