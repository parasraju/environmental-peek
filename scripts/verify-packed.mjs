import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const npmCli = process.env.npm_execpath;
assert.ok(npmCli, "Run this check with npm run test:packed");
const project = process.cwd();
const consumer = mkdtempSync(join(tmpdir(), "envpeek consumer-"));

function run(args, cwd) {
  const { error, status, stdout, stderr } = spawnSync(process.execPath, args, {
    cwd, encoding: "utf8", timeout: 60_000,
  });
  if (error) throw error;
  assert.equal(status, 0, `${args.join(" ")} failed:\n${stderr}\n${stdout}`);
  return { stdout, stderr };
}

try {
  const { stdout } = run([npmCli, "pack", "--json", "--ignore-scripts", "--pack-destination", consumer], project);
  const [artifact] = JSON.parse(stdout);
  // Run the actual npm-installed aliases, including the .cmd shims on Windows.
  const names = ["environmental-peek", "envpeek"];
  writeFileSync(join(consumer, "package.json"), JSON.stringify({
    name: "packed-consumer-fixture",
    version: "1.0.0",
    private: true,
    scripts: Object.fromEntries(names.map((name) => [name, `${name} --json --file "sample config.env"`])),
  }));
  run([npmCli, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "--no-package-lock",
    join(consumer, artifact.filename)], consumer);

  const marker = "test-only-never-print-this-value";
  writeFileSync(join(consumer, "sample config.env"), `export API_KEY=${marker}\r\nPORT=3000\r\n`);
  for (const name of names) {
    const shim = name + (process.platform === "win32" ? ".cmd" : "");
    assert.ok(existsSync(join(consumer, "node_modules", ".bin", shim)), `missing installed binary: ${name}`);
    const { stdout, stderr } = run([npmCli, "run", "--silent", name], consumer);
    const hiddenMiddle = marker.slice(3, 16);
    assert.ok(!(stdout + stderr).includes(hiddenMiddle), `${name} exposed the middle of the synthetic secret`);
    const result = JSON.parse(stdout);
    assert.deepEqual(result.summary, { total: 2, sensitive: 1, empty: 0 });
    const secret = result.variables.find((v) => v.key === "API_KEY");
    assert.equal(secret?.sensitive, true);
    // At most three real prefix characters may be visible; the rest must be masked.
    const prefix = secret.value.replace(/[•*]+$/u, "");
    assert.ok(prefix.length <= 3 && marker.startsWith(prefix) && secret.value.length > prefix.length);
    assert.equal(result.variables.find((v) => v.key === "PORT")?.value, "3000");
  }

  // Resolve the package by its public name, outside the source checkout.
  run(["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { parseEnv } from "environmental-peek";
    const { entries, warnings } = parseEnv('export PORT=3000\\r\\n');
    assert.deepEqual(warnings, []);
    assert.deepEqual(entries.map(({ key, value }) => [key, value]), [["PORT", "3000"]]);
  `], consumer);
  writeFileSync(join(consumer, "app.mts"), `
    import { parseEnv, type ParseResult } from "environmental-peek";
    const result: ParseResult = parseEnv("PORT=3000");
    const value: string = result.entries[0].value;
  `);
  run([join(project, "node_modules", "typescript", "bin", "tsc"),
    "--noEmit", "--strict", "--module", "NodeNext", "--target", "ES2022", "app.mts"], consumer);
  console.log("Packed consumer passed: both CLI aliases mask secrets; ESM import and TypeScript declarations work.");
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
