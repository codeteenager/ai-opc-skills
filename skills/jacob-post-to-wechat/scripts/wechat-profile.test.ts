import assert from "node:assert/strict";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { getAccountProfileDir, getDefaultProfileDir } from "./cdp.ts";
import { resolveSharedChromeProfileDir } from "./chrome-cdp.ts";

function useProfiles(t: TestContext, jacob?: string, wechat?: string): void {
  const keys = ["JACOB_CHROME_PROFILE_DIR", "WECHAT_BROWSER_PROFILE_DIR"] as const;
  const previous = keys.map(key => process.env[key]);
  for (const [index, key] of keys.entries()) {
    const value = [jacob, wechat][index];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [index, key] of keys.entries()) {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    }
  });
}

test("default Chrome profile uses the Jacob application namespace", (t) => {
  useProfiles(t);
  const profile = getDefaultProfileDir();
  assert.equal(path.basename(profile), "chrome-profile");
  assert.equal(path.basename(path.dirname(profile)), "jacob-skills");
});

test("bundled Chrome helper defaults to the same application namespace", () => {
  const profile = resolveSharedChromeProfileDir();
  assert.equal(path.basename(profile), "chrome-profile");
  assert.equal(path.basename(path.dirname(profile)), "jacob-skills");
});

test("Jacob profile override takes precedence over the generic WeChat override", (t) => {
  useProfiles(t, "/tmp/jacob-custom/chrome-profile", "/tmp/wechat-custom/chrome-profile");
  assert.equal(getDefaultProfileDir(), path.resolve("/tmp/jacob-custom/chrome-profile"));
  assert.equal(getAccountProfileDir("jacob"), path.resolve("/tmp/jacob-custom/wechat-jacob"));
});

test("generic WeChat profile override remains supported", (t) => {
  useProfiles(t, undefined, "/tmp/wechat-custom/chrome-profile");
  assert.equal(getDefaultProfileDir(), path.resolve("/tmp/wechat-custom/chrome-profile"));
});
