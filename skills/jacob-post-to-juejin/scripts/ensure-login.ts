import { runLoginCli } from "./login-cli.js";
runLoginCli().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
