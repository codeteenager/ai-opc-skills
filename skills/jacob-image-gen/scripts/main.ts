import path from "node:path";
import process from "node:process";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import { access, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { PROVIDERS, type CliArgs, type ExtendConfig, type OpenAIImageApiDialect, type Provider } from "./types.ts";

type ProviderModule = {
  getDefaultModel: () => string;
  generateImage: (prompt: string, model: string, args: CliArgs) => Promise<Uint8Array>;
  validateArgs?: (model: string, args: CliArgs) => void;
  getDefaultOutputExtension?: (model: string, args: CliArgs) => string;
};

type PreparedImage = {
  prompt: string;
  args: CliArgs;
  provider: Provider;
  model: string;
  outputPath: string;
  providerModule: ProviderModule;
};

const MAX_ATTEMPTS = 3;

function printUsage(): void {
  console.log(`Usage:
  bun scripts/main.ts --prompt "A cat" --image cat.png
  bun scripts/main.ts --promptfiles style.md prompt.md --image out.png

Options:
  -p, --prompt <text>       Prompt text (or positional text / stdin)
  --promptfiles <files...>  Concatenate prompt files
  --image <path>           Output path (required)
  --provider <name>        ${PROVIDERS.join("|")}; default: auto-detect
  -m, --model <id>         Model ID (Azure: deployment name)
  --ar <ratio>             Aspect ratio, e.g. 16:9 or 1:1
  --size <WxH>             Explicit pixel size
  --quality normal|2k      Quality preset (default: 2k)
  --imageSize 1K|2K|4K     Google/OpenRouter size
  --imageApiDialect <id>   openai-native|ratio-metadata
  --response-format <id>   file|url (URL text output: Agnes only)
  --ref <files...>         Reference images, if provider/model supports them
  --json                   Structured result
  -h, --help               Show help

Each invocation requests one image. Generation errors may retry up to 3 total
attempts. Saving failures do not trigger another generation request.
Preferences: project > XDG > home EXTEND.md.
Credentials: process.env > <cwd>/.jacob-skills/.env > ~/.jacob-skills/.env.
Provider-specific API keys, model overrides and endpoints are documented in
references/config/preferences-schema.md.`);
}

export function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = {
    prompt: null,
    promptFiles: [],
    imagePath: null,
    provider: null,
    model: null,
    aspectRatio: null,
    aspectRatioSource: null,
    size: null,
    quality: null,
    imageSize: null,
    imageSizeSource: null,
    imageApiDialect: null,
    responseFormat: null,
    referenceImages: [],
    n: 1,
    json: false,
    help: false,
  };

  const positional: string[] = [];

  const takeMany = (i: number): { items: string[]; next: number } => {
    const items: string[] = [];
    let j = i + 1;
    while (j < argv.length) {
      const v = argv[j]!;
      if (v.startsWith("-")) break;
      items.push(v);
      j++;
    }
    return { items, next: j - 1 };
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;

    if (a === "--help" || a === "-h") {
      out.help = true;
      continue;
    }

    if (a === "--json") {
      out.json = true;
      continue;
    }

    if (a === "--prompt" || a === "-p") {
      const v = argv[++i];
      if (!v) throw new Error(`Missing value for ${a}`);
      out.prompt = v;
      continue;
    }

    if (a === "--promptfiles") {
      const { items, next } = takeMany(i);
      if (items.length === 0) throw new Error("Missing files for --promptfiles");
      out.promptFiles.push(...items);
      i = next;
      continue;
    }

    if (a === "--image") {
      const v = argv[++i];
      if (!v) throw new Error("Missing value for --image");
      out.imagePath = v;
      continue;
    }

    if (a === "--provider") {
      const v = argv[++i];
      if (!v || !(PROVIDERS as readonly string[]).includes(v)) {
        throw new Error(`Invalid provider: ${v}`);
      }
      out.provider = v as Provider;
      continue;
    }

    if (a === "--model" || a === "-m") {
      const v = argv[++i];
      if (!v) throw new Error(`Missing value for ${a}`);
      out.model = v;
      continue;
    }

    if (a === "--ar") {
      const v = argv[++i];
      if (!v) throw new Error("Missing value for --ar");
      out.aspectRatio = v;
      out.aspectRatioSource = "cli";
      continue;
    }

    if (a === "--size") {
      const v = argv[++i];
      if (!v) throw new Error("Missing value for --size");
      out.size = v;
      continue;
    }

    if (a === "--quality") {
      const v = argv[++i];
      if (v !== "normal" && v !== "2k") throw new Error(`Invalid quality: ${v}`);
      out.quality = v;
      continue;
    }

    if (a === "--imageSize") {
      const v = argv[++i]?.toUpperCase();
      if (v !== "1K" && v !== "2K" && v !== "4K") throw new Error(`Invalid imageSize: ${v}`);
      out.imageSize = v;
      out.imageSizeSource = "cli";
      continue;
    }

    if (a === "--imageApiDialect") {
      const v = argv[++i];
      if (v !== "openai-native" && v !== "ratio-metadata") {
        throw new Error(`Invalid imageApiDialect: ${v}`);
      }
      out.imageApiDialect = v;
      continue;
    }

    if (a === "--response-format") {
      const v = argv[++i];
      if (v !== "file" && v !== "url") throw new Error(`Invalid response-format: ${v}`);
      out.responseFormat = v;
      continue;
    }

    if (a === "--ref" || a === "--reference") {
      const { items, next } = takeMany(i);
      if (items.length === 0) throw new Error(`Missing files for ${a}`);
      out.referenceImages.push(...items);
      i = next;
      continue;
    }

    if (a.startsWith("-")) {
      throw new Error(`Unknown option: ${a}`);
    }

    positional.push(a);
  }

  if (!out.prompt && out.promptFiles.length === 0 && positional.length > 0) {
    out.prompt = positional.join(" ");
  }

  return out;
}

async function loadEnvFile(p: string): Promise<Record<string, string>> {
  try {
    const content = await readFile(p, "utf8");
    const env: Record<string, string> = {};
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const idx = trimmed.indexOf("=");
      if (idx === -1) continue;
      const key = trimmed.slice(0, idx).trim();
      let val = trimmed.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      env[key] = val;
    }
    return env;
  } catch {
    return {};
  }
}

export async function loadEnv(cwd = process.cwd(), home = homedir()): Promise<void> {
  const homeEnv = await loadEnvFile(path.join(home, ".jacob-skills", ".env"));
  const cwdEnv = await loadEnvFile(path.join(cwd, ".jacob-skills", ".env"));

  for (const [k, v] of Object.entries(cwdEnv)) {
    if (!process.env[k]) process.env[k] = v;
  }
  for (const [k, v] of Object.entries(homeEnv)) {
    if (!process.env[k]) process.env[k] = v;
  }
}

export function extractYamlFrontMatter(content: string): string | null {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*$/m);
  return match ? match[1] : null;
}

export function parseSimpleYaml(yaml: string): Partial<ExtendConfig> {
  const config: Partial<ExtendConfig> = {};
  let section: string | null = null;
  for (const line of yaml.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const colon = trimmed.indexOf(":");
    if (colon < 0) continue;
    const key = trimmed.slice(0, colon).trim();
    const raw = trimmed.slice(colon + 1).trim().replace(/^['"]|['"]$/g, "");
    const value = !raw || raw === "null" ? null : raw;
    const indent = line.match(/^\s*/)?.[0].length ?? 0;
    if (indent === 0) {
      section = key;
      switch (key) {
        case "version": config.version = value === null ? 1 : parseInt(value, 10); break;
        case "default_provider": config.default_provider = value as Provider | null; break;
        case "default_quality": config.default_quality = value as "normal" | "2k" | null; break;
        case "default_aspect_ratio": config.default_aspect_ratio = value; break;
        case "default_image_size": config.default_image_size = value as "1K" | "2K" | "4K" | null; break;
        case "default_image_api_dialect": config.default_image_api_dialect = parseOpenAIImageApiDialect(value); break;
        case "default_model":
          config.default_model = Object.fromEntries(PROVIDERS.map((provider) => [provider, null])) as ExtendConfig["default_model"];
          break;
      }
    } else if (section === "default_model" && indent === 2 && (PROVIDERS as readonly string[]).includes(key)) {
      config.default_model![key as Provider] = value;
    }
  }
  return config;
}

export function parseOpenAIImageApiDialect(
  value: string | undefined | null
): OpenAIImageApiDialect | null {
  if (!value) return null;
  const normalized = value.replace(/['"]/g, "").trim();
  if (normalized === "openai-native" || normalized === "ratio-metadata") return normalized;
  throw new Error(`Invalid OpenAI image API dialect: ${value}`);
}

function getExtendConfigPaths(cwd: string, home: string): string[] {
  const configHome = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return [
    path.join(cwd, ".jacob-skills", "jacob-image-gen", "EXTEND.md"),
    path.join(configHome, "jacob-skills", "jacob-image-gen", "EXTEND.md"),
    path.join(home, ".jacob-skills", "jacob-image-gen", "EXTEND.md"),
  ];
}

export async function ensureDir(dir: string): Promise<void> {
  try {
    await mkdir(dir, { recursive: true });
  } catch (err) {
    // Bun on Windows incorrectly throws EEXIST for mkdir(dir, { recursive: true })
    // when the directory already exists, contradicting Node's documented contract
    // (mkdir with recursive: true resolves silently for an existing directory).
    // Tolerate EEXIST only when the path really is a directory; rethrow otherwise
    // (e.g. EEXIST raised because the path points at an existing file).
    if ((err as { code?: string }).code !== "EEXIST") throw err;
    if (!(await stat(dir)).isDirectory()) throw err;
  }
}

export async function loadExtendConfig(
  cwd = process.cwd(),
  home = homedir(),
): Promise<Partial<ExtendConfig>> {
  const paths = getExtendConfigPaths(cwd, home);

  for (const p of paths) {
    try {
      const content = await readFile(p, "utf8");
      const yaml = extractYamlFrontMatter(content);
      if (!yaml) continue;
      return parseSimpleYaml(yaml);
    } catch {
      continue;
    }
  }

  return {};
}

export function mergeConfig(args: CliArgs, extend: Partial<ExtendConfig>): CliArgs {
  const aspectRatio = args.aspectRatio ?? extend.default_aspect_ratio ?? null;
  const imageSize = args.imageSize ?? extend.default_image_size ?? null;
  const imageApiDialect =
    args.imageApiDialect ??
    extend.default_image_api_dialect ??
    parseOpenAIImageApiDialect(process.env.OPENAI_IMAGE_API_DIALECT);
  return {
    ...args,
    provider: args.provider ?? extend.default_provider ?? null,
    quality: args.quality ?? extend.default_quality ?? null,
    aspectRatio,
    aspectRatioSource:
      args.aspectRatioSource ??
      (args.aspectRatio !== null ? "cli" : (aspectRatio !== null ? "config" : null)),
    imageSize,
    imageSizeSource:
      args.imageSizeSource ??
      (args.imageSize !== null ? "cli" : (imageSize !== null ? "config" : null)),
    imageApiDialect,
  };
}

async function readPromptFromFiles(files: string[]): Promise<string> {
  const parts: string[] = [];
  for (const f of files) {
    parts.push(await readFile(f, "utf8"));
  }
  return parts.join("\n\n");
}

async function readPromptFromStdin(): Promise<string | null> {
  if (process.stdin.isTTY) return null;
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const value = Buffer.concat(chunks).toString("utf8").trim();
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

export function normalizeOutputImagePath(p: string, defaultExtension = ".png"): string {
  const full = path.resolve(p);
  const ext = path.extname(full);
  if (ext) return full;
  return `${full}${defaultExtension}`;
}

function inferProviderFromModel(model: string | null): Provider | null {
  if (!model) return null;
  const normalized = model.trim();
  if (normalized.includes("seedream") || normalized.includes("seededit")) return "seedream";
  if (normalized === "image-01" || normalized === "image-01-live") return "minimax";
  if (normalized === "glm-image" || normalized === "cogview-4-250304") return "zai";
  if (normalized.includes("agnes-image")) return "agnes";
  return null;
}

export function detectProvider(args: CliArgs): Provider {
  if (args.provider && !(PROVIDERS as readonly string[]).includes(args.provider)) {
    throw new Error(`Invalid provider: ${args.provider}. Choose a supported API provider.`);
  }
  if (
    args.referenceImages.length > 0 &&
    args.provider &&
    args.provider !== "google" &&
    args.provider !== "openai" &&
    args.provider !== "azure" &&
    args.provider !== "openrouter" &&
    args.provider !== "replicate" &&
    args.provider !== "seedream" &&
    args.provider !== "minimax" &&
    args.provider !== "dashscope" &&
    args.provider !== "agnes"
  ) {
    throw new Error(
      "Reference images require a ref-capable provider. Use --provider google (Gemini multimodal), --provider openai (GPT Image edits), --provider azure (Azure OpenAI), --provider openrouter (OpenRouter multimodal), --provider replicate, --provider dashscope with a wan2.7 image model, --provider seedream for supported Seedream models, --provider minimax for MiniMax subject-reference workflows, or --provider agnes (Agnes Image)."
    );
  }

  if (args.provider) return args.provider;

  const hasGoogle = !!(process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY);
  const hasAzure = !!(process.env.AZURE_OPENAI_API_KEY && process.env.AZURE_OPENAI_BASE_URL);
  const hasOpenai = !!process.env.OPENAI_API_KEY;
  const hasOpenrouter = !!process.env.OPENROUTER_API_KEY;
  const hasDashscope = !!process.env.DASHSCOPE_API_KEY;
  const hasZai = !!(process.env.ZAI_API_KEY || process.env.BIGMODEL_API_KEY);
  const hasMinimax = !!process.env.MINIMAX_API_KEY;
  const hasReplicate = !!process.env.REPLICATE_API_TOKEN;
  const hasJimeng = !!(process.env.JIMENG_ACCESS_KEY_ID && process.env.JIMENG_SECRET_ACCESS_KEY);
  const hasSeedream = !!process.env.ARK_API_KEY;
  const hasAgnes = !!process.env.AGNES_API_KEY;
  const modelProvider = inferProviderFromModel(args.model);

  if (modelProvider === "seedream") {
    if (!hasSeedream) {
      throw new Error("Model looks like a Volcengine ARK image model, but ARK_API_KEY is not set.");
    }
    return "seedream";
  }

  if (modelProvider === "minimax") {
    if (!hasMinimax) {
      throw new Error("Model looks like a MiniMax image model, but MINIMAX_API_KEY is not set.");
    }
    return "minimax";
  }

  if (modelProvider === "zai") {
    if (!hasZai) {
      throw new Error("Model looks like a Z.AI image model, but ZAI_API_KEY is not set.");
    }
    return "zai";
  }

  if (modelProvider === "agnes") {
    if (!hasAgnes) {
      throw new Error("Model looks like an Agnes image model, but AGNES_API_KEY is not set.");
    }
    return "agnes";
  }

  if (args.referenceImages.length > 0) {
    if (hasGoogle) return "google";
    if (hasOpenai) return "openai";
    if (hasAzure) return "azure";
    if (hasOpenrouter) return "openrouter";
    if (hasReplicate) return "replicate";
    if (hasSeedream) return "seedream";
    if (hasMinimax) return "minimax";
    if (hasAgnes) return "agnes";
    throw new Error(
      "Reference images require Google, OpenAI, Azure, OpenRouter, Replicate, supported Seedream models, MiniMax, or Agnes. Set GOOGLE_API_KEY/GEMINI_API_KEY, OPENAI_API_KEY, AZURE_OPENAI_API_KEY+AZURE_OPENAI_BASE_URL, OPENROUTER_API_KEY, REPLICATE_API_TOKEN, ARK_API_KEY, MINIMAX_API_KEY, or AGNES_API_KEY, or remove --ref."
    );
  }

  const available = [
    hasGoogle && "google",
    hasOpenai && "openai",
    hasAzure && "azure",
    hasOpenrouter && "openrouter",
    hasDashscope && "dashscope",
    hasZai && "zai",
    hasMinimax && "minimax",
    hasReplicate && "replicate",
    hasJimeng && "jimeng",
    hasSeedream && "seedream",
    hasAgnes && "agnes",
  ].filter(Boolean) as Provider[];

  if (available.length === 1) return available[0]!;
  if (available.length > 1) return available[0]!;

  throw new Error(
    "No API key found. Set GOOGLE_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, AZURE_OPENAI_API_KEY+AZURE_OPENAI_BASE_URL, OPENROUTER_API_KEY, DASHSCOPE_API_KEY, ZAI_API_KEY, MINIMAX_API_KEY, REPLICATE_API_TOKEN, JIMENG keys, ARK_API_KEY, or AGNES_API_KEY.\n" +
      "Create ~/.jacob-skills/.env or <cwd>/.jacob-skills/.env with your keys."
  );
}

export type ReferenceImageValidationOptions = {
  allowRemoteUrls?: boolean;
};

function isRemoteReferenceImage(refPath: string): boolean {
  return /^https?:\/\//i.test(refPath);
}

function shouldAllowRemoteReferenceImages(provider: Provider | null): boolean {
  return provider === "dashscope" || provider === "agnes";
}

export async function validateReferenceImages(
  referenceImages: string[],
  options: ReferenceImageValidationOptions = {},
): Promise<void> {
  for (const refPath of referenceImages) {
    if (options.allowRemoteUrls && isRemoteReferenceImage(refPath)) continue;
    const fullPath = path.resolve(refPath);
    try {
      await access(fullPath);
    } catch {
      throw new Error(`Reference image not found: ${fullPath}`);
    }
  }
}

export function isRetryableGenerationError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const nonRetryableMarkers = [
    "Reference image",
    "not supported",
    "only supported",
    "No API key found",
    "is required",
    "Invalid ",
    "Unexpected ",
    "API error (400)",
    "API error (401)",
    "API error (402)",
    "API error (403)",
    "API error (404)",
    "temporarily disabled",
    "supports saving exactly one image",
    "supports only",
    "support exactly one output image",
    "support aspect ratios in",
    "requires total pixels between",
    "accept at most",
  ];
  return !nonRetryableMarkers.some((marker) => msg.includes(marker));
}

async function loadProviderModule(provider: Provider): Promise<ProviderModule> {
  if (provider === "google") return (await import("./providers/google")) as ProviderModule;
  if (provider === "dashscope") return (await import("./providers/dashscope")) as ProviderModule;
  if (provider === "zai") return (await import("./providers/zai")) as ProviderModule;
  if (provider === "minimax") return (await import("./providers/minimax")) as ProviderModule;
  if (provider === "replicate") return (await import("./providers/replicate")) as ProviderModule;
  if (provider === "openrouter") return (await import("./providers/openrouter")) as ProviderModule;
  if (provider === "jimeng") return (await import("./providers/jimeng")) as ProviderModule;
  if (provider === "seedream") return (await import("./providers/seedream")) as ProviderModule;
  if (provider === "azure") return (await import("./providers/azure")) as ProviderModule;
  if (provider === "agnes") return (await import("./providers/agnes")) as ProviderModule;
  return (await import("./providers/openai")) as ProviderModule;
}

async function loadPromptForArgs(args: CliArgs): Promise<string | null> {
  let prompt: string | null = args.prompt;
  if (!prompt && args.promptFiles.length > 0) {
    prompt = await readPromptFromFiles(args.promptFiles);
  }
  return prompt;
}

function getModelForProvider(
  provider: Provider,
  requestedModel: string | null,
  extendConfig: Partial<ExtendConfig>,
  providerModule: ProviderModule
): string {
  if (requestedModel) return requestedModel;
  return extendConfig.default_model?.[provider] || providerModule.getDefaultModel();
}

async function prepareImage(args: CliArgs, extendConfig: Partial<ExtendConfig>): Promise<PreparedImage> {
  if (!args.quality) args.quality = "2k";

  const prompt = (await loadPromptForArgs(args)) ?? (await readPromptFromStdin());
  if (!prompt) throw new Error("Prompt is required");
  if (!args.imagePath) throw new Error("--image is required");
  const provider = detectProvider(args);
  if (args.responseFormat === "url" && provider !== "agnes") {
    throw new Error("Invalid response-format: url output is only supported by Agnes.");
  }
  if (args.referenceImages.length > 0) {
    await validateReferenceImages(args.referenceImages, {
      allowRemoteUrls: shouldAllowRemoteReferenceImages(provider),
    });
  }

  const providerModule = await loadProviderModule(provider);
  const model = getModelForProvider(provider, args.model, extendConfig, providerModule);
  providerModule.validateArgs?.(model, args);
  const defaultOutputExtension = providerModule.getDefaultOutputExtension?.(model, args) ?? ".png";

  return {
    prompt,
    args,
    provider,
    model,
    outputPath: normalizeOutputImagePath(args.imagePath, defaultOutputExtension),
    providerModule,
  };
}

async function writeImage(outputPath: string, imageData: Uint8Array): Promise<void> {
  await ensureDir(path.dirname(outputPath));
  await writeFile(outputPath, imageData);
}

export async function generateAndSave(image: PreparedImage): Promise<{ savedImage: string; provider: Provider; model: string; attempts: number }> {
  console.error(`Using ${image.provider} / ${image.model}`);
  let attempts = 0;
  let imageData: Uint8Array;
  while (true) {
    attempts += 1;
    try {
      imageData = await image.providerModule.generateImage(image.prompt, image.model, image.args);
      break;
    } catch (error) {
      if (attempts >= MAX_ATTEMPTS || !isRetryableGenerationError(error)) throw error;
      console.error(`Attempt ${attempts}/${MAX_ATTEMPTS} failed, retrying...`);
    }
  }
  // A disk failure must not submit another image-generation request.
  await writeImage(image.outputPath, imageData);
  return { savedImage: image.outputPath, provider: image.provider, model: image.model, attempts };
}

function emitJson(payload: unknown): void {
  console.log(JSON.stringify(payload, null, 2));
}

async function runSingleMode(args: CliArgs, extendConfig: Partial<ExtendConfig>): Promise<void> {
  const image = await prepareImage(args, extendConfig);
  const result = await generateAndSave(image);
  if (args.json) {
    emitJson({ ...result, prompt: image.prompt.slice(0, 200) });
  } else {
    console.log(result.savedImage);
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  await loadEnv();
  const extendConfig = await loadExtendConfig();
  const mergedArgs = mergeConfig(args, extendConfig);
  if (!mergedArgs.quality) mergedArgs.quality = "2k";

  await runSingleMode(mergedArgs, extendConfig);
}

function isDirectExecution(metaUrl: string): boolean {
  const entryPath = process.argv[1];
  if (!entryPath) return false;

  try {
    return realpathSync(entryPath) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

if (isDirectExecution(import.meta.url)) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exit(1);
  });
}
