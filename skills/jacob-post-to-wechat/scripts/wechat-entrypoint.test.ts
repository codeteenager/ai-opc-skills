import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

test("browser article help executes through an installed directory alias containing spaces", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-wechat-entry-"));
  try {
    const alias = path.join(root, "installed skill");
    fs.symlinkSync(fileURLToPath(new URL(".", import.meta.url)), alias, process.platform === "win32" ? "junction" : "dir");
    const result = spawnSync("bun", [path.join(alias, "wechat-article.ts"), "--help"],
      {cwd:root, encoding:"utf8", timeout:20000});
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /--title/);
  } finally { fs.rmSync(root, {recursive:true, force:true}); }
});
