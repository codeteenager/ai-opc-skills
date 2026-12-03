import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test, { type TestContext } from "node:test";

import {
  loadCredentials,
  loadWechatExtendConfig,
  resolveAccount,
} from "./wechat-extend-config.ts";

function useCwd(t: TestContext, cwd: string): void {
  const previous = process.cwd();
  process.chdir(cwd);
  t.after(() => {
    process.chdir(previous);
  });
}

function useHome(t: TestContext, home: string): void {
  const previous = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    if (previous === undefined) {
      delete process.env.HOME;
      return;
    }
    process.env.HOME = previous;
  });
}

function useWechatEnv(
  t: TestContext,
  values: Partial<Record<"WECHAT_APP_ID" | "WECHAT_APP_SECRET", string | undefined>>,
): void {
  const previous = {
    WECHAT_APP_ID: process.env.WECHAT_APP_ID,
    WECHAT_APP_SECRET: process.env.WECHAT_APP_SECRET,
  };

  if (values.WECHAT_APP_ID === undefined) {
    delete process.env.WECHAT_APP_ID;
  } else {
    process.env.WECHAT_APP_ID = values.WECHAT_APP_ID;
  }

  if (values.WECHAT_APP_SECRET === undefined) {
    delete process.env.WECHAT_APP_SECRET;
  } else {
    process.env.WECHAT_APP_SECRET = values.WECHAT_APP_SECRET;
  }

  t.after(() => {
    if (previous.WECHAT_APP_ID === undefined) {
      delete process.env.WECHAT_APP_ID;
    } else {
      process.env.WECHAT_APP_ID = previous.WECHAT_APP_ID;
    }

    if (previous.WECHAT_APP_SECRET === undefined) {
      delete process.env.WECHAT_APP_SECRET;
    } else {
      process.env.WECHAT_APP_SECRET = previous.WECHAT_APP_SECRET;
    }
  });
}

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function writeEnvFile(root: string, content: string): Promise<void> {
  const envPath = path.join(root, ".jacob-skills", ".env");
  await fs.mkdir(path.dirname(envPath), { recursive: true });
  await fs.writeFile(envPath, content);
}

async function writeExtendFile(root: string, content: string): Promise<void> {
  const extendPath = path.join(root, ".jacob-skills", "jacob-post-to-wechat", "EXTEND.md");
  await fs.mkdir(path.dirname(extendPath), { recursive: true });
  await fs.writeFile(extendPath, content);
}

function useXdgConfigHome(t: TestContext, value: string | undefined): void {
  const previous = process.env.XDG_CONFIG_HOME;
  if (value === undefined) {
    delete process.env.XDG_CONFIG_HOME;
  } else {
    process.env.XDG_CONFIG_HOME = value;
  }
  t.after(() => {
    if (previous === undefined) {
      delete process.env.XDG_CONFIG_HOME;
      return;
    }
    process.env.XDG_CONFIG_HOME = previous;
  });
}

test("loadCredentials selects the first complete source without mixing values across sources", async (t) => {
  const cwdRoot = await makeTempDir("wechat-creds-cwd-");
  const homeRoot = await makeTempDir("wechat-creds-home-");

  useCwd(t, cwdRoot);
  useHome(t, homeRoot);
  useWechatEnv(t, {
    WECHAT_APP_ID: undefined,
    WECHAT_APP_SECRET: "stale-secret-from-process-env",
  });

  await writeEnvFile(cwdRoot, "WECHAT_APP_ID=cwd-app-id\nWECHAT_APP_SECRET=cwd-app-secret\n");
  await writeEnvFile(homeRoot, "WECHAT_APP_ID=home-app-id\nWECHAT_APP_SECRET=home-app-secret\n");

  const credentials = loadCredentials();

  assert.equal(credentials.appId, "cwd-app-id");
  assert.equal(credentials.appSecret, "cwd-app-secret");
  assert.equal(credentials.source, "<cwd>/.jacob-skills/.env");
  assert.deepEqual(credentials.skippedSources, [
    "process.env missing WECHAT_APP_ID",
  ]);
});

test("loadCredentials prefers a complete process.env pair over lower-priority files", async (t) => {
  const cwdRoot = await makeTempDir("wechat-creds-cwd-");
  const homeRoot = await makeTempDir("wechat-creds-home-");

  useCwd(t, cwdRoot);
  useHome(t, homeRoot);
  useWechatEnv(t, {
    WECHAT_APP_ID: "env-app-id",
    WECHAT_APP_SECRET: "env-app-secret",
  });

  await writeEnvFile(cwdRoot, "WECHAT_APP_ID=cwd-app-id\nWECHAT_APP_SECRET=cwd-app-secret\n");
  await writeEnvFile(homeRoot, "WECHAT_APP_ID=home-app-id\nWECHAT_APP_SECRET=home-app-secret\n");

  const credentials = loadCredentials();

  assert.equal(credentials.appId, "env-app-id");
  assert.equal(credentials.appSecret, "env-app-secret");
  assert.equal(credentials.source, "process.env");
  assert.deepEqual(credentials.skippedSources, []);
});

test("resolveAccount preserves global local-publishing defaults", async (t) => {
  const cwdRoot = await makeTempDir("wechat-extend-cwd-");
  const homeRoot = await makeTempDir("wechat-extend-home-");
  useCwd(t, cwdRoot);
  useHome(t, homeRoot);
  useXdgConfigHome(t, undefined);
  await writeExtendFile(cwdRoot, [
    "default_publish_method: api",
    "default_author: Author",
    "need_open_comment: 0",
    "only_fans_can_comment: 1",
    "chrome_profile_path: /profiles/default",
  ].join("\n"));
  const resolved = resolveAccount(loadWechatExtendConfig());
  assert.equal(resolved.default_publish_method, "api");
  assert.equal(resolved.default_author, "Author");
  assert.equal(resolved.need_open_comment, 0);
  assert.equal(resolved.only_fans_can_comment, 1);
  assert.equal(resolved.chrome_profile_path, "/profiles/default");
});

test("account defaults override globals without changing credential or profile selection", async (t) => {
  const cwdRoot = await makeTempDir("wechat-extend-cwd-");
  const homeRoot = await makeTempDir("wechat-extend-home-");
  useCwd(t, cwdRoot);
  useHome(t, homeRoot);
  useXdgConfigHome(t, undefined);
  await writeExtendFile(cwdRoot, [
    "default_publish_method: browser",
    "default_author: Global",
    "chrome_profile_path: /profiles/default",
    "accounts:",
    "  - name: Primary",
    "    alias: primary",
    "    default: true",
    "    default_publish_method: api",
    "    default_author: Primary",
    "    app_id: primary-app",
    "    app_secret: primary-secret",
    "    chrome_profile_path: /profiles/primary",
    "  - name: Secondary",
    "    alias: secondary",
  ].join("\n"));
  const config = loadWechatExtendConfig();
  const primary = resolveAccount(config);
  assert.equal(primary.alias, "primary");
  assert.equal(primary.default_publish_method, "api");
  assert.equal(primary.default_author, "Primary");
  assert.equal(primary.chrome_profile_path, "/profiles/primary");
  assert.equal(loadCredentials(primary).appId, "primary-app");
  assert.equal(loadCredentials(primary).appSecret, "primary-secret");
  const secondary = resolveAccount(config, "secondary");
  assert.equal(secondary.default_publish_method, "browser");
  assert.equal(secondary.default_author, "Global");
  assert.equal(secondary.chrome_profile_path, "/profiles/default");
});

test("unsupported publishing methods fail explicitly in global and account preferences", async (t) => {
  const cwdRoot = await makeTempDir("wechat-extend-cwd-");
  const homeRoot = await makeTempDir("wechat-extend-home-");
  useCwd(t, cwdRoot);
  useHome(t, homeRoot);
  useXdgConfigHome(t, undefined);
  for (const content of [
    "default_publish_method: remote-api",
    "accounts:\n  - alias: primary\n    default_publish_method: remote-api",
  ]) {
    await writeExtendFile(cwdRoot, content);
    assert.throws(() => loadWechatExtendConfig(), /Use api or browser/);
  }
});

test("loadCredentials reports skipped incomplete sources when no complete pair exists", async (t) => {
  const cwdRoot = await makeTempDir("wechat-creds-cwd-");
  const homeRoot = await makeTempDir("wechat-creds-home-");

  useCwd(t, cwdRoot);
  useHome(t, homeRoot);
  useWechatEnv(t, {
    WECHAT_APP_ID: "env-app-id",
    WECHAT_APP_SECRET: undefined,
  });

  await writeEnvFile(cwdRoot, "WECHAT_APP_SECRET=cwd-app-secret\n");

  assert.throws(
    () => loadCredentials(),
    /Incomplete credential sources skipped:\n- process\.env missing WECHAT_APP_SECRET\n- <cwd>\/\.jacob-skills\/\.env missing WECHAT_APP_ID/,
  );
});
