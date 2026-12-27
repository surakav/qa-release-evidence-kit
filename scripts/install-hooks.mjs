import { chmodSync } from "node:fs";
import { execFileSync } from "node:child_process";

for (const path of [".githooks/pre-commit", ".githooks/pre-push"])
  chmodSync(path, 0o755);
execFileSync("git", ["config", "--local", "core.hooksPath", ".githooks"], {
  stdio: "inherit",
});
console.log("Local privacy hooks configured. Run npm run privacy:check before releases and publication.");
