import { runLoginCli } from "./login-cli.js";
runLoginCli(true).catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
