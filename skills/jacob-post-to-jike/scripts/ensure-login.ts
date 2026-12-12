import { createBrowser } from "./agent-browser.js";
import { directExecution, fingerprint, loadState, parseArgs, statePath } from "./common.js";
import { ensureLogin } from "./login.js";

export async function run(args: string[]): Promise<void> {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log("ensure-login.ts [--account <expected username>] [--state existing.json] [--timeout 45000] [--login-timeout 180000]"); return;
  }
  const options = parseArgs(args, true);
  const stateFile = statePath(options.state);
  const before = fingerprint(stateFile);
  const session = await createBrowser(loadState(stateFile, !!options.state), true, undefined, options.timeoutMs);
  try {
    const page = await session.context.newPage();
    const { account } = await ensureLogin(page, { ...options, stateFile, before });
    console.log(JSON.stringify({ status: "authenticated", account, stateFile }));
  } finally { await session.browser.close(); }
}
if (directExecution(import.meta.url)) run(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
