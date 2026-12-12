import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { StorageState } from "./agent-browser.js";

export interface Options {
  file?: string; account?: string; state?: string; output?: string;
  timeoutMs: number; loginTimeoutMs: number; publish: boolean; dryRun: boolean;
}
export const FOLLOWING = "https://web.okjike.com/following";
export const PROFILE = "/1.0/users/profile";
export const CREATE = "/1.0/originalPosts/create";
export const READ = "/1.0/originalPosts/get";
export function timeout(value: string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error("超时必须为正整数毫秒");
  return n;
}
export function parseArgs(args: string[], loginOnly = false): Options {
  const o: Options = { timeoutMs: 45000, loginTimeoutMs: 180000, publish: false, dryRun: false };
  const seen = new Set<string>();
  const values: Record<string, "file" | "account" | "state" | "output"> = {
    "--file": "file", "--account": "account", "--state": "state", "--output": "output",
  };
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (seen.has(flag)) throw new Error(`重复参数：${flag}`);
    seen.add(flag);
    if (flag === "--publish") { o.publish = true; continue; }
    if (flag === "--dry-run") { o.dryRun = true; continue; }
    if (flag === "--timeout" || flag === "--login-timeout") {
      const raw = args[++i];
      if (raw === undefined) throw new Error(`${flag} 缺少值`);
      o[flag === "--timeout" ? "timeoutMs" : "loginTimeoutMs"] = timeout(raw); continue;
    }
    const key = values[flag];
    if (!key) throw new Error(`未知参数：${flag}`);
    const value = args[++i];
    if (!value || value.startsWith("--")) throw new Error(`${flag} 缺少值`);
    o[key] = value;
  }
  if (loginOnly) {
    if (o.file || o.publish || o.dryRun || o.output) throw new Error("登录命令不接受正文、发布或结果输出参数");
  } else {
    if (!o.file) throw new Error("缺少 --file <post.txt>");
    if (o.publish === o.dryRun) throw new Error("必须且只能指定 --dry-run 或 --publish");
    if (o.publish && !o.account) throw new Error("发布必须指定已核实的 --account；未知账号时先运行 ensure-login.ts");
  }
  return o;
}
export function readContent(file: string): string {
  const data = fs.readFileSync(file);
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
  if (!text.trim() || text.includes("\0")) throw new Error("正文为空或含 NUL");
  if (Buffer.byteLength(text) >= 60000) throw new Error("正文超过 CLI 安全输入预算，不截断");
  return text;
}
export function statePath(explicit?: string): string {
  if (explicit) return path.resolve(explicit);
  const dirs = [
    path.join(process.cwd(), ".jacob-skills", "jacob-post-to-jike"),
    path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "jacob-skills", "jacob-post-to-jike"),
    path.join(os.homedir(), ".jacob-skills", "jacob-post-to-jike"),
  ];
  return dirs.map(dir => path.join(dir, "storageState.json")).find(file => fs.existsSync(file))
    || path.join(dirs[0], "storageState.json");
}
export function fingerprint(file: string): Buffer | undefined {
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error("状态路径不是普通文件");
    return fs.readFileSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}
export function loadState(file: string, explicit: boolean): StorageState | undefined {
  const raw = fingerprint(file);
  if (!raw) { if (explicit) throw new Error("显式登录态缺失"); return undefined; }
  const state = JSON.parse(raw.toString("utf8"));
  if (!state || !Array.isArray(state.cookies) || !Array.isArray(state.origins)) throw new Error("登录态必须含 cookies/origins 数组");
  return state;
}
export function saveState(file: string, state: StorageState, before?: Buffer): void {
  const current = fingerprint(file);
  if (before ? !current?.equals(before) : current !== undefined) throw new Error("登录态被其他进程修改，不覆盖");
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    const last = fingerprint(file);
    if (before ? !last?.equals(before) : last !== undefined) throw new Error("登录态被其他进程修改，不覆盖");
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}
export function prepareOutput(file: string): string {
  const output = path.resolve(file);
  try { fs.lstatSync(output); throw new Error("结果文件已存在，请指定新路径"); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  fs.mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 });
  fs.accessSync(path.dirname(output), fs.constants.W_OK);
  return output;
}
export function directExecution(url: string): boolean {
  try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(url)); }
  catch { return false; }
}
