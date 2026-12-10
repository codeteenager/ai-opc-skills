# 单张图片生成示例

每次调用前，将 `SKILL_DIR` 设置为本 skill 的实际安装绝对目录，工作目录保持用户项目根目录。以下命令使用 `bun`；缺少 Bun 且允许下载运行时时可替换为 `npx -y bun`。每次调用请求一张图片。

## 提示词与参考图

```bash
bun "$SKILL_DIR/scripts/main.ts" --prompt "一张咖啡品牌海报" --image output/poster.png --provider dashscope --ar 16:9 --json
bun "$SKILL_DIR/scripts/main.ts" --promptfiles style.md prompt.md --image output/image.png --provider google --json
bun "$SKILL_DIR/scripts/main.ts" --prompt "保留同一个人物，只改变场景" --ref person.png --image output/person.png --provider google --json
```

提示词文件内容会拼接为一个请求。相对输入和输出路径以当前工作目录为基准。

## 指定模型与尺寸

```bash
bun "$SKILL_DIR/scripts/main.ts" --prompt "电影感的森林" --image output/forest.png --provider openai --model gpt-image-2.5-flare --size 2048x1152 --json
bun "$SKILL_DIR/scripts/main.ts" --prompt "一张概念图" --image output/concept.png --provider azure --model image-prod --json
bun "$SKILL_DIR/scripts/main.ts" --prompt "一张产品场景图" --image output/product.png --provider replicate --model google/nano-banana-2 --ar 16:9 --json
```

Azure 的 `image-prod` 只是示例，替换为实际部署名。模型名称为当前适配器示例，实际可用性取决于服务商和账号。

## 支持的参考图接口

```bash
bun "$SKILL_DIR/scripts/main.ts" --prompt "把第二张图的涂鸦喷绘在第一张图的汽车上" --image output/car.png --provider dashscope --model wan2.7-image-pro --ref car.webp paint.webp --json
bun "$SKILL_DIR/scripts/main.ts" --prompt "保持主体身份，在窗边拍摄" --image output/portrait.jpg --provider minimax --model image-01 --ref person.png --json
bun "$SKILL_DIR/scripts/main.ts" --prompt "参考这张图的配色" --image output/design.png --provider agnes --ref source.png --json
```

## URL 文本输出（仅 Agnes）

```bash
bun "$SKILL_DIR/scripts/main.ts" --prompt "一张场景图" --image output/image-url.txt --provider agnes --response-format url --json
```

此模式保存 URL 文本，不是本地图片文件。其他服务商使用默认 `file` 模式。

## 成功与失败

成功默认输出绝对文件路径；`--json` 输出 `savedImage`、`provider`、`model`、`attempts` 和提示词前 200 字符。错误写入标准错误，退出码为 1。生成错误最多尝试 3 次，本地保存错误不再次请求图片。
