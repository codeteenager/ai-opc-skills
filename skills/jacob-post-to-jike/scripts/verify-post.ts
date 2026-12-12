import fs from "node:fs";
import { directExecution, loadState, statePath, timeout } from "./common.js";
import { verifyPost, type Post, type Result } from "./jike-publisher.js";
import { report } from "./post.js";

async function run(args: string[]) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log("verify-post.ts --result previous.json [--state existing.json] [--timeout 45000]\n只读回同一动态 ID，不填正文、不点击发送。"); return;
  }
  const options: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    if (!["--result", "--state", "--timeout"].includes(flag) || options[flag] || !value || value.startsWith("--")) throw new Error("参数错误或重复");
    options[flag] = value;
  }
  if (!options["--result"]) throw new Error("缺少 --result");
  const result: Result = JSON.parse(fs.readFileSync(options["--result"], "utf8"));
  const since = Date.parse(result.attemptedAt || "");
  if (!result.submitted || !result.postId || !/^[A-Za-z0-9_-]+$/.test(result.postId)
      || !result.account || typeof result.content !== "string" || !Number.isFinite(since)) throw new Error("记录没有可核验的 ID、账号、原文和发送时间；需用户先查找对应动态，不重发");
  const state = loadState(statePath(options["--state"]), true)!;
  const post: Post = { id: result.postId, content: result.content, user: { username: result.account }, createdAt: result.attemptedAt! };
  try {
    result.success = await verifyPost(state, post, result.content, result.account, since, timeout(options["--timeout"] || "45000"));
    result.verification = { checkedInFreshSession: result.success, accountMatches: result.success, bodyMatches: result.success };
    result.message = result.success ? "已在新会话读回同一动态，未重新发送" : "核验未通过，未重新发送";
  } catch { result.success = false; result.verification = undefined; result.message = "核验失败，未重新发送"; }
  process.exitCode = report(result);
}
if (directExecution(import.meta.url)) run(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
