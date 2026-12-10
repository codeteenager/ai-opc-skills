import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test, { type TestContext } from "node:test";

import type { CliArgs, ExtendConfig, Provider } from "./types.ts";
import {
  detectProvider,
  ensureDir,
  generateAndSave,
  isRetryableGenerationError,
  loadEnv,
  loadExtendConfig,
  mergeConfig,
  normalizeOutputImagePath,
  parseArgs,
  parseOpenAIImageApiDialect,
  parseSimpleYaml,
  validateReferenceImages,
} from "./main.ts";

test("CLI help executes through an installed directory alias containing spaces", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "jacob-image-entry-"));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  const alias = path.join(root, "installed skill");
  await fs.symlink(fileURLToPath(new URL(".", import.meta.url)), alias, process.platform === "win32" ? "junction" : "dir");
  const run = promisify(execFile);
  const result = await run("bun", [path.join(alias, "main.ts"), "--help"], {cwd:root, timeout:20000});
  assert.match(result.stdout, /--prompt/);
});

function makeArgs(overrides: Partial<CliArgs> = {}): CliArgs {
  return {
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
    referenceImages: [],
    n: 1,
    json: false,
    help: false,
    ...overrides,
  };
}

function useEnv(
  t: TestContext,
  values: Record<string, string | null>,
): void {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key]);
    if (value == null) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  t.after(() => {
    for (const [key, value] of previous.entries()) {
      if (value == null) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });
}

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

test("unsupported providers fail in CLI and saved preferences without falling back", () => {
  const unsupported = "removed-provider" as Provider;
  assert.throws(() => parseArgs(["--provider", unsupported]), /Invalid provider/);

  const config = parseSimpleYaml(`default_provider: ${unsupported}`);
  assert.throws(() => detectProvider(mergeConfig(makeArgs(), config)), /Invalid provider/);

});

test("all eleven API providers remain selectable", () => {
  const providers: Provider[] = [
    "google", "openai", "azure", "openrouter", "dashscope", "zai",
    "minimax", "jimeng", "seedream", "replicate", "agnes",
  ];
  for (const provider of providers) {
    assert.equal(parseArgs(["--provider", provider]).provider, provider);
    assert.equal(detectProvider(makeArgs({ provider })), provider);
  }
});

test("loadEnv keeps process env ahead of project env ahead of home env", async (t) => {
  const root = await makeTempDir("jacob-image-gen-env-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cwd = path.join(root, "project");
  const home = path.join(root, "home");
  const keys = ["JACOB_TEST_EXISTING", "JACOB_TEST_SHARED", "JACOB_TEST_HOME"];
  useEnv(t, {
    [keys[0]!]: "process-value",
    [keys[1]!]: null,
    [keys[2]!]: null,
  });
  for (const dir of [cwd, home]) {
    await fs.mkdir(path.join(dir, ".jacob-skills"), { recursive: true });
  }
  await fs.writeFile(path.join(home, ".jacob-skills", ".env"),
    `${keys[0]}=home-value\n${keys[1]}=home-value\n${keys[2]}=home-only\n`);
  await fs.writeFile(path.join(cwd, ".jacob-skills", ".env"),
    `${keys[0]}=project-value\n${keys[1]}=project-value\n`);
  await loadEnv(cwd, home);
  assert.equal(process.env[keys[0]!], "process-value");
  assert.equal(process.env[keys[1]!], "project-value");
  assert.equal(process.env[keys[2]!], "home-only");
});

test("loadEnv does not consume upstream credentials", async (t) => {
  const root = await makeTempDir("jacob-image-gen-env-isolation-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  useEnv(t, { JACOB_TEST_UPSTREAM: null });
  await fs.mkdir(path.join(root, ".baoyu-skills"), { recursive: true });
  await fs.writeFile(path.join(root, ".baoyu-skills", ".env"), "JACOB_TEST_UPSTREAM=upstream-value\n");
  await loadEnv(root, root);
  assert.equal(process.env.JACOB_TEST_UPSTREAM, undefined);
});

test("parseArgs parses the main jacob-image-gen CLI flags", () => {
  const args = parseArgs([
    "--promptfiles",
    "prompts/system.md",
    "prompts/content.md",
    "--image",
    "out/hero",
    "--provider",
    "zai",
    "--quality",
    "2k",
    "--imageSize",
    "4k",
    "--imageApiDialect",
    "ratio-metadata",
    "--ref",
    "ref/one.png",
    "ref/two.jpg",
    "--json",
  ]);

  assert.deepEqual(args.promptFiles, ["prompts/system.md", "prompts/content.md"]);
  assert.equal(args.imagePath, "out/hero");
  assert.equal(args.provider, "zai");
  assert.equal(args.quality, "2k");
  assert.equal(args.aspectRatioSource, null);
  assert.equal(args.imageSize, "4K");
  assert.equal(args.imageSizeSource, "cli");
  assert.equal(args.imageApiDialect, "ratio-metadata");
  assert.deepEqual(args.referenceImages, ["ref/one.png", "ref/two.jpg"]);
  assert.equal(args.n, 1);
  assert.equal(args.json, true);
});

test("parseArgs falls back to positional prompt and rejects invalid provider", () => {
  const positional = parseArgs(["draw", "a", "cat"]);
  assert.equal(positional.prompt, "draw a cat");

  assert.throws(
    () => parseArgs(["--provider", "stability"]),
    /Invalid provider/,
  );
});

test("removed orchestration and image-count flags are rejected before generation", () => {
  for (const flag of ["--batchfile", "--jobs", "--n"]) {
    assert.throws(() => parseArgs([flag, "2"]), /Unknown option/);
  }
  assert.equal(parseArgs(["--prompt", "A cat"]).n, 1);
});

test("unsupported preference sections cannot overwrite a selected model", () => {
  const config = parseSimpleYaml(`
default_provider: openai
default_model:
  openai: selected-model
batch:
  provider_limits:
    openai:
      concurrency: 10
`);
  assert.equal(config.default_provider, "openai");
  assert.equal(config.default_model?.openai, "selected-model");
  assert.equal(Object.hasOwn(config, "batch"), false);
});

test("validateReferenceImages can skip remote URLs for providers that support them", async () => {
  await validateReferenceImages(["https://example.com/ref.png"], { allowRemoteUrls: true });

  await assert.rejects(
    () => validateReferenceImages(["https://example.com/ref.png"]),
    /Reference image not found/,
  );
});

test("parseSimpleYaml parses image defaults and per-provider models", () => {
  const yaml = `
version: 2
default_provider: openrouter
default_quality: normal
default_aspect_ratio: '16:9'
default_image_size: 2K
default_image_api_dialect: ratio-metadata
default_model:
  google: gemini-3-pro-image
  openai: gpt-image-2.5-flare
  zai: glm-image
  azure: image-prod
  minimax: image-01
`;

  const config = parseSimpleYaml(yaml);

  assert.equal(config.version, 2);
  assert.equal(config.default_provider, "openrouter");
  assert.equal(config.default_quality, "normal");
  assert.equal(config.default_aspect_ratio, "16:9");
  assert.equal(config.default_image_size, "2K");
  assert.equal(config.default_image_api_dialect, "ratio-metadata");
  assert.equal(config.default_model?.google, "gemini-3-pro-image");
  assert.equal(config.default_model?.openai, "gpt-image-2.5-flare");
  assert.equal(config.default_model?.zai, "glm-image");
  assert.equal(config.default_model?.azure, "image-prod");
  assert.equal(config.default_model?.minimax, "image-01");

});

test("ensureDir creates nested dirs, is idempotent on an existing dir, and rethrows for a non-directory", async (t: TestContext) => {
  const root = await makeTempDir("ensure-dir-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const nested = path.join(root, "a", "b", "c");
  await ensureDir(nested);
  assert.equal((await fs.stat(nested)).isDirectory(), true);

  // Idempotent: a second call on an existing directory must not throw. This is the
  // Bun-on-Windows regression the helper guards against (Bun wrongly throws EEXIST
  // for mkdir(existingDir, { recursive: true })).
  await ensureDir(nested);

  // Rethrows when the path exists but is a file rather than a directory, so a real
  // EEXIST against a non-directory is not silently swallowed.
  const filePath = path.join(root, "not-a-dir");
  await fs.writeFile(filePath, "x");
  await assert.rejects(() => ensureDir(filePath));
});

test("loadExtendConfig reads Jacob home config without moving upstream preferences", async (t) => {
  const root = await makeTempDir("jacob-image-gen-extend-");
  const cwd = path.join(root, "project");
  const home = path.join(root, "home");
  useEnv(t, { XDG_CONFIG_HOME: path.join(root, "xdg") });
  const legacyPath = path.join(cwd, ".baoyu-skills", "baoyu-image-gen", "EXTEND.md");
  const currentPath = path.join(home, ".jacob-skills", "jacob-image-gen", "EXTEND.md");

  await fs.mkdir(path.dirname(legacyPath), { recursive: true });
  await fs.mkdir(path.dirname(currentPath), { recursive: true });
  await fs.writeFile(legacyPath, `---
default_provider: openai
---
`);
  await fs.writeFile(currentPath, `---
default_provider: google
default_quality: 2k
---
`);

  const config = await loadExtendConfig(cwd, home);

  assert.equal(config.default_provider, "google");
  assert.equal(config.default_quality, "2k");
  await fs.access(currentPath);
  await fs.access(legacyPath);
  await assert.rejects(() => fs.access(path.join(cwd, ".jacob-skills", "jacob-image-gen", "EXTEND.md")));
});

test("loadExtendConfig prefers project, then XDG, then home without merging", async (t) => {
  const root = await makeTempDir("jacob-image-gen-extend-dual-");
  const cwd = path.join(root, "project");
  const home = path.join(root, "home");
  const xdg = path.join(root, "xdg");
  useEnv(t, { XDG_CONFIG_HOME: xdg });
  const legacyPath = path.join(home, ".jacob-skills", "jacob-image-gen", "EXTEND.md");
  const xdgPath = path.join(xdg, "jacob-skills", "jacob-image-gen", "EXTEND.md");
  const currentPath = path.join(cwd, ".jacob-skills", "jacob-image-gen", "EXTEND.md");

  await fs.mkdir(path.dirname(legacyPath), { recursive: true });
  await fs.mkdir(path.dirname(currentPath), { recursive: true });
  await fs.mkdir(path.dirname(xdgPath), { recursive: true });
  await fs.mkdir(home, { recursive: true });
  await fs.writeFile(legacyPath, `---
default_provider: google
default_quality: normal
---
`);
  await fs.writeFile(xdgPath, `---
default_provider: replicate
---
`);
  await fs.writeFile(currentPath, `---
default_provider: openai
---
`);

  const config = await loadExtendConfig(cwd, home);

  assert.equal(config.default_provider, "openai");
  assert.equal(config.default_quality, undefined);
  assert.equal(await fs.readFile(currentPath, "utf8"), `---
default_provider: openai
---
`);
  await fs.rm(currentPath);
  assert.equal((await loadExtendConfig(cwd, home)).default_provider, "replicate");
  await fs.rm(xdgPath);
  assert.equal((await loadExtendConfig(cwd, home)).default_provider, "google");
});

test("loadExtendConfig uses the default XDG path under home", async (t) => {
  const root = await makeTempDir("jacob-image-gen-xdg-default-");
  useEnv(t, { XDG_CONFIG_HOME: null });
  const configPath = path.join(root, ".config", "jacob-skills", "jacob-image-gen", "EXTEND.md");
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, "---\ndefault_provider: azure\n---\n");
  assert.equal((await loadExtendConfig(path.join(root, "project"), root)).default_provider, "azure");
});

test("mergeConfig only fills values missing from CLI args", () => {
  const merged = mergeConfig(
    makeArgs({
      provider: "openai",
      quality: null,
      aspectRatio: null,
      imageSize: "4K",
    }),
    {
      default_provider: "google",
      default_quality: "2k",
      default_aspect_ratio: "3:2",
      default_image_size: "2K",
      default_image_api_dialect: "ratio-metadata",
    } satisfies Partial<ExtendConfig>,
  );

  assert.equal(merged.provider, "openai");
  assert.equal(merged.quality, "2k");
  assert.equal(merged.aspectRatio, "3:2");
  assert.equal(merged.aspectRatioSource, "config");
  assert.equal(merged.imageSize, "4K");
  assert.equal(merged.imageSizeSource, "cli");
  assert.equal(merged.imageApiDialect, "ratio-metadata");
});

test("mergeConfig tags inherited imageSize defaults so providers can ignore incompatible config", () => {
  const merged = mergeConfig(
    makeArgs(),
    {
      default_image_size: "2K",
    } satisfies Partial<ExtendConfig>,
  );

  assert.equal(merged.imageSize, "2K");
  assert.equal(merged.imageSizeSource, "config");
});

test("mergeConfig falls back to OPENAI_IMAGE_API_DIALECT when CLI and EXTEND are unset", (t) => {
  useEnv(t, {
    OPENAI_IMAGE_API_DIALECT: "ratio-metadata",
  });

  const merged = mergeConfig(makeArgs(), {});
  assert.equal(merged.imageApiDialect, "ratio-metadata");
});

test("parseOpenAIImageApiDialect validates supported values", () => {
  assert.equal(parseOpenAIImageApiDialect("openai-native"), "openai-native");
  assert.equal(parseOpenAIImageApiDialect("ratio-metadata"), "ratio-metadata");
  assert.equal(parseOpenAIImageApiDialect(null), null);
  assert.throws(
    () => parseOpenAIImageApiDialect("gateway-magic"),
    /Invalid OpenAI image API dialect/,
  );
});

test("detectProvider rejects non-ref-capable providers and prefers Google first when multiple keys exist", (t) => {
  assert.throws(
    () =>
      detectProvider(
        makeArgs({
          provider: "zai",
          referenceImages: ["ref.png"],
        }),
      ),
    /Reference images require a ref-capable provider/,
  );

  useEnv(t, {
    GOOGLE_API_KEY: "google-key",
    OPENAI_API_KEY: "openai-key",
    OPENROUTER_API_KEY: null,
    DASHSCOPE_API_KEY: null,
    MINIMAX_API_KEY: null,
    REPLICATE_API_TOKEN: null,
    JIMENG_ACCESS_KEY_ID: null,
    JIMENG_SECRET_ACCESS_KEY: null,
    ARK_API_KEY: null,
  });
  assert.equal(detectProvider(makeArgs()), "google");
});

test("detectProvider selects an available ref-capable provider for reference-image tasks", (t) => {
  useEnv(t, {
    GOOGLE_API_KEY: null,
    OPENAI_API_KEY: "openai-key",
    AZURE_OPENAI_API_KEY: null,
    AZURE_OPENAI_BASE_URL: null,
    OPENROUTER_API_KEY: null,
    DASHSCOPE_API_KEY: null,
    MINIMAX_API_KEY: null,
    REPLICATE_API_TOKEN: null,
    JIMENG_ACCESS_KEY_ID: null,
    JIMENG_SECRET_ACCESS_KEY: null,
    ARK_API_KEY: null,
  });
  assert.equal(
    detectProvider(makeArgs({ referenceImages: ["ref.png"] })),
    "openai",
  );
});

test("detectProvider selects Azure when only Azure credentials are configured", (t) => {
  useEnv(t, {
    GOOGLE_API_KEY: null,
    OPENAI_API_KEY: null,
    AZURE_OPENAI_API_KEY: "azure-key",
    AZURE_OPENAI_BASE_URL: "https://example.openai.azure.com",
    OPENROUTER_API_KEY: null,
    DASHSCOPE_API_KEY: null,
    MINIMAX_API_KEY: null,
    REPLICATE_API_TOKEN: null,
    JIMENG_ACCESS_KEY_ID: null,
    JIMENG_SECRET_ACCESS_KEY: null,
    ARK_API_KEY: null,
  });

  assert.equal(detectProvider(makeArgs()), "azure");
  assert.equal(
    detectProvider(makeArgs({ referenceImages: ["ref.png"] })),
    "azure",
  );
});

test("detectProvider selects Z.AI when credentials are present or the model id matches", (t) => {
  useEnv(t, {
    GOOGLE_API_KEY: null,
    OPENAI_API_KEY: null,
    AZURE_OPENAI_API_KEY: null,
    AZURE_OPENAI_BASE_URL: null,
    OPENROUTER_API_KEY: null,
    DASHSCOPE_API_KEY: null,
    ZAI_API_KEY: "zai-key",
    BIGMODEL_API_KEY: null,
    MINIMAX_API_KEY: null,
    REPLICATE_API_TOKEN: null,
    JIMENG_ACCESS_KEY_ID: null,
    JIMENG_SECRET_ACCESS_KEY: null,
    ARK_API_KEY: null,
  });

  assert.equal(detectProvider(makeArgs()), "zai");
  assert.equal(detectProvider(makeArgs({ model: "glm-image" })), "zai");
});

test("detectProvider infers Seedream from model id and allows Seedream reference-image workflows", (t) => {
  useEnv(t, {
    GOOGLE_API_KEY: null,
    OPENAI_API_KEY: null,
    OPENROUTER_API_KEY: null,
    DASHSCOPE_API_KEY: null,
    MINIMAX_API_KEY: null,
    REPLICATE_API_TOKEN: null,
    JIMENG_ACCESS_KEY_ID: null,
    JIMENG_SECRET_ACCESS_KEY: null,
    ARK_API_KEY: "ark-key",
  });

  assert.equal(
    detectProvider(
      makeArgs({
        model: "doubao-seedream-4-5-251128",
        referenceImages: ["ref.png"],
      }),
    ),
    "seedream",
  );

  assert.equal(
    detectProvider(
      makeArgs({
        provider: "seedream",
        referenceImages: ["ref.png"],
      }),
    ),
    "seedream",
  );
});

test("detectProvider allows DashScope reference-image workflows when explicitly chosen for wan2.7 models", (t) => {
  useEnv(t, {
    GOOGLE_API_KEY: null,
    OPENAI_API_KEY: null,
    AZURE_OPENAI_API_KEY: null,
    AZURE_OPENAI_BASE_URL: null,
    OPENROUTER_API_KEY: null,
    DASHSCOPE_API_KEY: "dashscope-key",
    MINIMAX_API_KEY: null,
    REPLICATE_API_TOKEN: null,
    JIMENG_ACCESS_KEY_ID: null,
    JIMENG_SECRET_ACCESS_KEY: null,
    ARK_API_KEY: null,
  });

  assert.equal(
    detectProvider(
      makeArgs({
        provider: "dashscope",
        model: "wan2.7-image-pro",
        referenceImages: ["ref.png"],
      }),
    ),
    "dashscope",
  );
});

test("detectProvider selects MiniMax when only MiniMax credentials are configured or the model id matches", (t) => {
  useEnv(t, {
    GOOGLE_API_KEY: null,
    OPENAI_API_KEY: null,
    AZURE_OPENAI_API_KEY: null,
    AZURE_OPENAI_BASE_URL: null,
    OPENROUTER_API_KEY: null,
    DASHSCOPE_API_KEY: null,
    MINIMAX_API_KEY: "minimax-key",
    REPLICATE_API_TOKEN: null,
    JIMENG_ACCESS_KEY_ID: null,
    JIMENG_SECRET_ACCESS_KEY: null,
    ARK_API_KEY: null,
  });

  assert.equal(detectProvider(makeArgs()), "minimax");
  assert.equal(detectProvider(makeArgs({ referenceImages: ["ref.png"] })), "minimax");
  assert.equal(detectProvider(makeArgs({ model: "image-01-live" })), "minimax");
});

test("path normalization and retry classification follow expected rules", () => {
  assert.match(normalizeOutputImagePath("out/sample"), /out[\\/]+sample\.png$/);
  assert.match(normalizeOutputImagePath("out/sample", ".jpg"), /out[\\/]+sample\.jpg$/);
  assert.match(normalizeOutputImagePath("out/sample.webp"), /out[\\/]+sample\.webp$/);


  assert.equal(isRetryableGenerationError(new Error("API error (401): denied")), false);
  assert.equal(
    isRetryableGenerationError(
      new Error("Replicate returned 2 outputs, but jacob-image-gen currently supports saving exactly one image per request."),
    ),
    false,
  );
  assert.equal(
    isRetryableGenerationError(
      new Error("DashScope wan2.7 image models accept at most 9 reference images. Received 10."),
    ),
    false,
  );
  assert.equal(
    isRetryableGenerationError(
      new Error("DashScope wan2.7 image models in jacob-image-gen support exactly one output image per request."),
    ),
    false,
  );
  assert.equal(
    isRetryableGenerationError(
      new Error("DashScope wan2.7 image models support aspect ratios in [1:8, 8:1]."),
    ),
    false,
  );
  assert.equal(
    isRetryableGenerationError(
      new Error("DashScope wan2.7-image requires total pixels between 768*768 and 2048*2048."),
    ),
    false,
  );
  assert.equal(isRetryableGenerationError(new Error("socket hang up")), true);
});

async function imageFixture(t: TestContext, generate: () => Promise<Uint8Array>) {
  const root = await makeTempDir("jacob-single-image-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return {
    root,
    image: {
      prompt: "A cat",
      args: makeArgs({ prompt: "A cat", provider: "openai" }),
      provider: "openai" as Provider,
      model: "test-model",
      outputPath: path.join(root, "output", "cat.png"),
      providerModule: { getDefaultModel: () => "test-model", generateImage: generate },
    },
  };
}

test("single-image execution writes bytes and returns one success result", async (t) => {
  let calls = 0;
  const bytes = new Uint8Array([1, 2, 3]);
  const { image } = await imageFixture(t, async () => { calls++; return bytes; });
  const result = await generateAndSave(image);
  assert.equal(calls, 1);
  assert.equal(result.attempts, 1);
  assert.equal(result.savedImage, image.outputPath);
  assert.deepEqual(await fs.readFile(result.savedImage), Buffer.from(bytes));
});

test("transient generation failures retry and save the successful attempt", async (t) => {
  let calls = 0;
  const { image } = await imageFixture(t, async () => {
    if (++calls < 3) throw new Error("socket hang up");
    return new Uint8Array([7, 8, 9]);
  });
  const result = await generateAndSave(image);
  assert.equal(result.attempts, 3);
  assert.equal(calls, 3);
  assert.deepEqual(await fs.readFile(image.outputPath), Buffer.from([7, 8, 9]));
});

test("generation failures stop after three total attempts without reporting an output", async (t) => {
  let calls = 0;
  const { image } = await imageFixture(t, async () => { calls++; throw new Error("socket hang up"); });
  await assert.rejects(() => generateAndSave(image), /socket hang up/);
  assert.equal(calls, 3);
  await assert.rejects(() => fs.access(image.outputPath));
});

test("non-retryable generation failures make only one request", async (t) => {
  let calls = 0;
  const { image } = await imageFixture(t, async () => { calls++; throw new Error("API error (401): denied"); });
  await assert.rejects(() => generateAndSave(image), /401/);
  assert.equal(calls, 1);
});

test("local saving failure never submits another generation request", async (t) => {
  let calls = 0;
  const { root, image } = await imageFixture(t, async () => { calls++; return new Uint8Array([1]); });
  const blocker = path.join(root, "not-a-directory");
  await fs.writeFile(blocker, "x");
  image.outputPath = path.join(blocker, "out.png");
  await assert.rejects(() => generateAndSave(image));
  assert.equal(calls, 1);
});

test("Bun CLI generates one image from prompt files and supports reference edits against a local mock API", async (t) => {
  const root = await fs.realpath(await makeTempDir("jacob-single-cli-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1z8AAAAASUVORK5CYII=", "base64");
  const requests: Array<{ url: string; body: Buffer; contentType: string }> = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    requests.push({ url: req.url!, body: Buffer.concat(chunks), contentType: req.headers["content-type"] ?? "" });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [{ b64_json: bytes.toString("base64") }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address() as { port: number };
  const script = path.join(import.meta.dirname, "main.ts");
  const run = promisify(execFile);
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    XDG_CONFIG_HOME: path.join(root, "config"),
    OPENAI_API_KEY: "local-test-key",
    OPENAI_BASE_URL: `http://127.0.0.1:${address.port}/v1`,
    OPENAI_IMAGE_MODEL: "gpt-image-1",
  };
  await fs.writeFile(path.join(root, "style.md"), "Minimal style");
  await fs.writeFile(path.join(root, "prompt.md"), "A cat");
  const generated = await run("bun", [script, "--provider", "openai", "--promptfiles", "style.md", "prompt.md", "--image", "cat", "--json"], { cwd: root, env });
  const result = JSON.parse(generated.stdout);
  assert.equal(result.savedImage, path.join(root, "cat.png"));
  assert.equal(result.attempts, 1);
  assert.equal(result.provider, "openai");
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.url, "/v1/images/generations");
  const payload = JSON.parse(requests[0]!.body.toString());
  assert.equal(payload.prompt, "Minimal style\n\nA cat");
  assert.equal(payload.n ?? 1, 1);
  assert.deepEqual(await fs.readFile(result.savedImage), bytes);

  await fs.writeFile(path.join(root, "source.png"), bytes);
  const edited = await run("bun", [script, "--provider", "openai", "--prompt", "Change background", "--ref", "source.png", "--image", "edited.png", "--json"], { cwd: root, env });
  assert.equal(JSON.parse(edited.stdout).savedImage, path.join(root, "edited.png"));
  assert.equal(requests.length, 2);
  assert.equal(requests[1]!.url, "/v1/images/edits");
  assert.match(requests[1]!.contentType, /multipart\/form-data/);
  assert.ok(requests[1]!.body.includes(bytes));
  assert.deepEqual(await fs.readFile(path.join(root, "edited.png")), bytes);

  await assert.rejects(
    () => run("bun", [script, "--provider", "openai", "--prompt", "A cat", "--image", "url.txt", "--response-format", "url"], { cwd: root, env }),
    /Invalid response-format/,
  );
  assert.equal(requests.length, 2);
});
