// Entrypoint for the reusable multi-platform CI check.
import { execSync } from "node:child_process";

execSync("npm ci --no-audit --no-fund && npm run verify:ci", {
  cwd: new URL("../../", import.meta.url),
  stdio: "inherit",
});
