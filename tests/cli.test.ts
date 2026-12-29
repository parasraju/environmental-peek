import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CLI_PATH = resolve("dist/cli.js");

function runCli(args: readonly string[], cwd?: string, env: Record<string, string> = {}): { stdout: string; stderr: string; status: number } {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: cwd || process.cwd(),
    env: { ...process.env, ...env },
    encoding: "utf-8",
  });
  if (result.error) throw result.error;
  if (result.status === null) throw new Error(`CLI did not exit normally: ${result.signal}`);
  return {
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    status: result.status,
  };
}

describe("CLI", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "envpeek cli-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("shows help", () => {
    const r = runCli(["--help"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("envpeek");
    expect(r.stdout).toContain("Usage");
    expect(r.stdout).toContain("npx environmental-peek");
    expect(r.stdout).not.toContain("npx envpeek");
    expect(r.stdout).toContain("--example");
    expect(r.stdout).toContain("--output");
    expect(r.stdout).toContain("--force");
    expect(r.stdout).toContain("example .env --json");
    expect(r.stdout).toContain("duplicate keys");
    expect(r.stdout).toContain("bad quoting");
  });

  it("check --help mentions duplicate keys and bad quoting", () => {
    const r = runCli(["check", "--help"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("duplicate keys");
    expect(r.stdout).toContain("bad quoting");
  });

  it("shows version", () => {
    const r = runCli(["--version"]);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("1.0.2");
  });

  it("errors on missing file", () => {
    const r = runCli([".env"], tmpDir);
    expect([3, 1]).toContain(r.status);
    expect(r.stderr).toContain("Could not find");
  });

  it("reads custom file", () => {
    const file = join(tmpDir, ".env.local");
    writeFileSync(file, "PORT=3000\nAPI_KEY=secret123");
    const r = runCli([".env.local"], tmpDir);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("PORT");
    expect(r.stdout).not.toContain("secret123");
  });

  it("supports --file flag", () => {
    const file = join(tmpDir, "custom.env");
    writeFileSync(file, "PORT=3000");
    const r = runCli(["--file", file]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("PORT");
  });

  it("masks secrets by default", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "API_KEY=super-secret-value-123\nPORT=3000");
    const r = runCli([".env"], tmpDir);
    expect(r.stdout).not.toContain("super-secret-value-123");
    expect(r.stdout).toContain("PORT");
    expect(r.stdout).toContain("3000");
  });

  it("reveals with --show", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "API_KEY=super-secret-value-123");
    const r = runCli(["--show", ".env"], tmpDir);
    expect(r.stdout).toContain("super-secret-value-123");
    expect(r.stderr).toContain("WARNING");
  });

  it("outputs JSON masked", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "API_KEY=super-secret-value-123\nPORT=3000");
    const r = runCli(["--json", ".env"], tmpDir);
    expect(r.status).toBe(0);
    const obj = JSON.parse(r.stdout);
    expect(obj.variables.find((v: { key: string }) => v.key === "API_KEY").value).not.toBe("super-secret-value-123");
    expect(obj.variables.find((v: { key: string }) => v.key === "PORT").value).toBe("3000");
  });

  it("outputs JSON revealed with --show", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "API_KEY=super-secret-value-123");
    const r = runCli(["--json", "--show", ".env"], tmpDir);
    const obj = JSON.parse(r.stdout);
    expect(obj.variables[0].value).toBe("super-secret-value-123");
  });

  it("respects NO_COLOR", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "PORT=3000");
    const r = runCli([".env"], tmpDir, { NO_COLOR: "1" });
    expect(r.stdout).not.toContain("\x1b[");
  });

  it("handles --no-color flag", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "PORT=3000");
    const r = runCli(["--no-color", ".env"], tmpDir);
    expect(r.stdout).not.toContain("\x1b[");
  });

  it("security: sensitive value never appears in default output", () => {
    const file = join(tmpDir, ".env");
    const secret = "super-secret-value-123-xyz";
    writeFileSync(file, `API_KEY=${secret}\nTOKEN=${secret}\nPORT=3000`);
    const r = runCli([".env"], tmpDir);
    expect(r.stdout).not.toContain(secret);
    expect(r.stderr).not.toContain(secret);
  });

  it("supports stdin with -", () => {
    const result = spawnSync(process.execPath, [CLI_PATH, "-"], {
      input: "PORT=3000\nAPI_KEY=secret123\n",
      encoding: "utf-8",
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("PORT");
    expect(result.stdout).not.toContain("secret123");
  });

  it("handles --sort", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "Z_KEY=1\nA_KEY=2");
    const r = runCli(["--sort", ".env"], tmpDir);
    const aIdx = r.stdout.indexOf("A_KEY");
    const zIdx = r.stdout.indexOf("Z_KEY");
    expect(aIdx).toBeLessThan(zIdx);
  });

  it("filters variables with --filter", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "DATABASE_URL=postgres://localhost\nPORT=3000\nAPI_KEY=xyz");
    const r = runCli(["--filter", "DATA", ".env"], tmpDir);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("DATABASE_URL");
    expect(r.stdout).not.toContain("PORT");
  });

  it("filters single variable with --key", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "PORT=3000\nAPI_KEY=xyz");
    const r = runCli(["-k", "PORT", ".env"], tmpDir);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("PORT");
    expect(r.stdout).not.toContain("API_KEY");
  });

  it("supports diff subcommand", () => {
    const base = join(tmpDir, ".env.example");
    const target = join(tmpDir, ".env");
    writeFileSync(base, "PORT=3000\nSECRET=your_secret");
    writeFileSync(target, "PORT=3000");
    const r = runCli(["diff", base, target], tmpDir);
    expect(r.status).toBe(1); // has differences
    expect(r.stdout).toContain("envpeek diff");
    expect(r.stdout.toLowerCase()).toContain("missing in");
    expect(r.stdout).toContain("SECRET");
  });

  it("supports example subcommand", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "PORT=3000\nAPI_KEY=supersecret");
    const r = runCli(["example", file], tmpDir);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("PORT=3000");
    expect(r.stdout).toContain("API_KEY=<your-api_key>");
    expect(r.stdout).not.toContain("supersecret");
  });

  it("supports --example flag alias with identical output to example subcommand", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "# Config\nPORT=3000\nAPI_KEY=sk_test_fake123\nNODE_ENV=development");
    const subRes = runCli(["example", file], tmpDir);
    const flagRes = runCli(["--example", file], tmpDir);
    expect(flagRes.status).toBe(0);
    expect(flagRes.stdout).toBe(subRes.stdout);

    // Composes with --style and -f. Text output (no --json) stays the v0.3.0 lines.
    const styleRes = runCli(["--example", "-f", file, "--style", "dummy"], tmpDir);
    expect(styleRes.status).toBe(0);
    expect(styleRes.stdout).toContain("API_KEY=your_api_key_here");
    expect(styleRes.stdout).not.toContain("sk_test_fake123");
  });

  it("errors when --example is combined with diff or check", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "PORT=3000");
    const diffRes = runCli(["diff", file, file, "--example"], tmpDir);
    expect(diffRes.status).toBe(2);
    expect(diffRes.stderr).toContain("Unknown option: --example");

    const checkRes = runCli(["check", file, "--example"], tmpDir);
    expect(checkRes.status).toBe(2);
    expect(checkRes.stderr).toContain("Unknown option: --example");
  });

  it("writes example output file with -o / --output matching stdout", () => {
    const file = join(tmpDir, ".env");
    const outFile = join(tmpDir, ".env.example");
    writeFileSync(file, "# App\r\nPORT=3000\r\nAPI_KEY=sk_test_fake123\r\nNODE_ENV=development");

    const stdoutRes = runCli(["example", file], tmpDir);
    const writeRes = runCli(["example", file, "-o", outFile], tmpDir);

    expect(writeRes.status).toBe(0);
    expect(writeRes.stdout.trim()).toBe(`Wrote 3 keys to ${outFile}`);
    expect(existsSync(outFile)).toBe(true);

    const written = readFileSync(outFile, "utf-8");
    expect(written).toBe(stdoutRes.stdout);
    expect(written).toContain("\r\n");
    expect(written).not.toContain("sk_test_fake123");
  });

  it("refuses to clobber existing output file without --force and leaves it byte-identical", () => {
    const file = join(tmpDir, ".env");
    const outFile = join(tmpDir, ".env.example");
    const originalContent = "# Hand-edited file\nCUSTOM_KEY=keep_me\n";
    writeFileSync(file, "PORT=3000\nAPI_KEY=sk_test_fake123");
    writeFileSync(outFile, originalContent);

    const failRes = runCli(["--example", file, "-o", outFile], tmpDir);
    expect(failRes.status).toBe(1);
    expect(failRes.stderr).toContain(`✗ ${outFile} already exists — use --force to overwrite`);
    expect(readFileSync(outFile, "utf-8")).toBe(originalContent);

    // Overwrites when --force is passed
    const forceRes = runCli(["--example", file, `--output=${outFile}`, "--force"], tmpDir);
    expect(forceRes.status).toBe(0);
    expect(forceRes.stdout.trim()).toBe(`Wrote 2 keys to ${outFile}`);
    const updatedContent = readFileSync(outFile, "utf-8");
    expect(updatedContent).toContain("PORT=3000");
    expect(updatedContent).toContain("API_KEY=<your-api_key>");
    expect(updatedContent).not.toContain("sk_test_fake123");
  });

  it("never leaks fake secret into written file or stdout", () => {
    const file = join(tmpDir, ".env");
    const outFile = join(tmpDir, ".env.example");
    writeFileSync(file, "API_KEY=sk_test_fake123\nDATABASE_URL=postgres://user:fake_pass@localhost:5432/db");

    const r = runCli(["--example", file, `-o=${outFile}`], tmpDir);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("sk_test_fake123");
    expect(r.stdout).not.toContain("fake_pass");

    const written = readFileSync(outFile, "utf-8");
    expect(written).toContain("API_KEY=<your-api_key>");
    expect(written).toContain("DATABASE_URL=<your-database_url>");
    expect(written).not.toContain("sk_test_fake123");
    expect(written).not.toContain("fake_pass");
  });

  it("prints note when --force is used without -o and still outputs to stdout", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "PORT=3000\nAPI_KEY=sk_test_fake123");

    const r = runCli(["--example", file, "--force"], tmpDir);
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("Note: --force only applies with -o");
    expect(r.stdout).toContain("PORT=3000");
    expect(r.stdout).toContain("API_KEY=<your-api_key>");
  });

  it("errors when -o / --output is given with no value", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "PORT=3000");

    const r1 = runCli(["example", file, "-o"], tmpDir);
    expect(r1.status).toBe(1);
    expect(r1.stderr).toContain("✗ --output needs a path");

    const r2 = runCli(["--example", file, "--output", "--force"], tmpDir);
    expect(r2.status).toBe(1);
    expect(r2.stderr).toContain("✗ --output needs a path");

    const r3 = runCli(["--example", file, "-o="], tmpDir);
    expect(r3.status).toBe(1);
    expect(r3.stderr).toContain("✗ --output needs a path");
  });

  it("errors when --output is used with diff or check", () => {
    const file = join(tmpDir, ".env");
    const outFile = join(tmpDir, "out.txt");
    writeFileSync(file, "PORT=3000");

    const diffRes = runCli(["diff", file, file, "--output", outFile], tmpDir);
    expect(diffRes.status).toBe(1);
    expect(diffRes.stderr).toContain("Unknown option: --output");
    expect(existsSync(outFile)).toBe(false);

    const checkRes = runCli(["check", file, "-o", outFile], tmpDir);
    expect(checkRes.status).toBe(1);
    expect(checkRes.stderr).toContain("Unknown option: --output");
    expect(existsSync(outFile)).toBe(false);
  });

  it("errors cleanly on bad output directory without leaving partial files", () => {
    const file = join(tmpDir, ".env");
    const badOut = join(tmpDir, "nonexistent_dir", ".env.example");
    writeFileSync(file, "PORT=3000\nAPI_KEY=sk_test_fake123");

    const r = runCli(["example", file, "-o", badOut], tmpDir);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("✗ Failed to write");
    const filesInTmp = readdirSync(tmpDir);
    expect(filesInTmp).toEqual([".env"]);
  });

  it("prints byte-identical text example output without --json", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "PORT=3000\nAPI_KEY=sk_test_fake123\n");
    const r = runCli(["example", file], tmpDir);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("PORT=3000\nAPI_KEY=<your-api_key>\n\n");
    expect(r.stdout).not.toContain("sk_test_fake123");
  });

  it("example --json prints variables in file order with placeholder flags", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "API_KEY=sk_test_fake123\nPORT=3000\n");
    const r = runCli(["example", file, "--json"], tmpDir);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
    const obj = JSON.parse(r.stdout);
    expect(obj).toEqual({
      file,
      style: "bracket",
      keys: 2,
      variables: [
        { key: "API_KEY", value: "<your-api_key>", sensitive: true, placeholder: true },
        { key: "PORT", value: "3000", sensitive: false, placeholder: false },
      ],
    });
    expect(r.stdout).toContain("\n  ");
    expect(r.stdout).not.toContain("sk_test_fake123");

    const alias = runCli(["--example", file, "--json"], tmpDir);
    expect(alias.status).toBe(0);
    expect(alias.stdout).toBe(r.stdout);
  });

  it("example --json keys match the text example keys in order", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(
      file,
      "# comment\nPORT=3000\n\nAPI_KEY=sk_test_fake123\nNODE_ENV=development\n"
    );
    const text = runCli(["example", file], tmpDir);
    const json = runCli(["example", file, "--json"], tmpDir);
    expect(text.status).toBe(0);
    expect(json.status).toBe(0);

    const textKeys = text.stdout
      .split(/\r?\n/)
      .filter((line) => line.trim() !== "" && !line.trim().startsWith("#") && line.includes("="))
      .map((line) => line.slice(0, line.indexOf("=")).trim().replace(/^export\s+/, ""));
    const obj = JSON.parse(json.stdout);
    expect(obj.variables.map((v: { key: string }) => v.key)).toEqual(textKeys);
    expect(obj.keys).toBe(textKeys.length);

    const textByKey = new Map(
      text.stdout
        .split(/\r?\n/)
        .filter((line) => line.includes("=") && !line.trim().startsWith("#"))
        .map((line) => {
          const eq = line.indexOf("=");
          return [line.slice(0, eq).trim(), line.slice(eq + 1)] as const;
        })
    );
    for (const variable of obj.variables as Array<{ key: string; value: string }>) {
      expect(textByKey.get(variable.key)).toBe(variable.value);
    }
  });

  it("example --json never includes a fake secret, with or without --show, on stdout or -o", () => {
    const file = join(tmpDir, ".env");
    const secret = "sk_test_fake123";
    writeFileSync(file, `API_KEY=${secret}\nPORT=3000\n`);

    const plain = runCli(["example", file, "--json"], tmpDir);
    const shown = runCli(["example", file, "--json", "--show"], tmpDir);
    expect(plain.status).toBe(0);
    expect(shown.status).toBe(0);
    expect(plain.stdout).toBe(shown.stdout);
    expect(plain.stdout).not.toContain(secret);
    expect(shown.stdout).not.toContain(secret);
    expect(plain.stderr).not.toContain(secret);
    expect(shown.stderr).not.toContain(secret);

    const outPlain = join(tmpDir, "plain.json");
    const outShown = join(tmpDir, "shown.json");
    const writePlain = runCli(["example", file, "--json", "-o", outPlain], tmpDir);
    const writeShown = runCli(["example", file, "--json", "--show", "-o", outShown], tmpDir);
    expect(writePlain.status).toBe(0);
    expect(writeShown.status).toBe(0);
    const plainFile = readFileSync(outPlain, "utf-8");
    const shownFile = readFileSync(outShown, "utf-8");
    expect(plainFile).not.toContain(secret);
    expect(shownFile).not.toContain(secret);
    expect(JSON.parse(plainFile).variables[0].value).toBe("<your-api_key>");
    expect(JSON.parse(shownFile).variables[0].value).toBe("<your-api_key>");
  });

  it("example --json applies dummy and empty placeholder styles", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "API_KEY=sk_test_fake123\nPORT=3000\n");

    const dummy = runCli(["example", file, "--json", "--style", "dummy"], tmpDir);
    expect(dummy.status).toBe(0);
    const dummyObj = JSON.parse(dummy.stdout);
    expect(dummyObj.style).toBe("dummy");
    expect(dummyObj.variables[0]).toEqual({
      key: "API_KEY",
      value: "your_api_key_here",
      sensitive: true,
      placeholder: true,
    });
    expect(dummyObj.variables[1].value).toBe("3000");
    expect(dummyObj.variables[1].placeholder).toBe(false);
    expect(dummy.stdout).not.toContain("sk_test_fake123");

    const empty = runCli(["example", file, "--json", "--style", "empty"], tmpDir);
    expect(empty.status).toBe(0);
    const emptyObj = JSON.parse(empty.stdout);
    expect(emptyObj.style).toBe("empty");
    expect(emptyObj.variables[0]).toEqual({
      key: "API_KEY",
      value: "",
      sensitive: true,
      placeholder: true,
    });
    expect(emptyObj.variables[1]).toEqual({
      key: "PORT",
      value: "3000",
      sensitive: false,
      placeholder: false,
    });
    expect(empty.stdout).not.toContain("sk_test_fake123");
  });

  it("example --json -o writes JSON, refuses to clobber, and overwrites with --force", () => {
    const file = join(tmpDir, ".env");
    const outFile = join(tmpDir, "env.json");
    writeFileSync(file, "API_KEY=sk_test_fake123\nPORT=3000\n");

    const writeRes = runCli(["example", file, "--json", "-o", outFile], tmpDir);
    expect(writeRes.status).toBe(0);
    expect(writeRes.stdout.trim()).toBe(`Wrote 2 keys to ${outFile}`);
    const written = readFileSync(outFile, "utf-8");
    const obj = JSON.parse(written);
    expect(obj.keys).toBe(2);
    expect(obj.variables.map((v: { key: string }) => v.key)).toEqual(["API_KEY", "PORT"]);
    expect(written).not.toContain("sk_test_fake123");
    expect(writeRes.stdout).not.toContain("sk_test_fake123");

    const original = readFileSync(outFile);
    const failRes = runCli(["example", file, "--json", "-o", outFile], tmpDir);
    expect(failRes.status).toBe(1);
    expect(failRes.stderr).toContain(`✗ ${outFile} already exists — use --force to overwrite`);
    expect(readFileSync(outFile)).toEqual(original);

    const forceRes = runCli(["example", file, "--json", "--output", outFile, "--force"], tmpDir);
    expect(forceRes.status).toBe(0);
    expect(forceRes.stdout.trim()).toBe(`Wrote 2 keys to ${outFile}`);
    const updated = JSON.parse(readFileSync(outFile, "utf-8"));
    expect(updated.variables[0].value).toBe("<your-api_key>");
    expect(updated.variables[1].value).toBe("3000");
  });

  it("example --json on an empty .env prints keys 0 and an empty variables array", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "");
    const r = runCli(["example", file, "--json"], tmpDir);
    expect(r.status).toBe(0);
    const obj = JSON.parse(r.stdout);
    expect(obj.keys).toBe(0);
    expect(obj.variables).toEqual([]);
    expect(obj.file).toBe(file);
    expect(obj.style).toBe("bracket");
  });

  it("supports check subcommand", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "PORT=notaport\nDATABASE_URL=postgres://localhost/db");
    const r = runCli(["check", file], tmpDir);
    expect(r.status).toBe(1); // invalid port
    expect(r.stdout).toContain("envpeek check");
    expect(r.stdout).toContain("valid-port");
  });

  it("check reports a duplicate key with both line numbers and never the values", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(
      file,
      ['API_KEY=dup-alpha-sentinel', "PORT=3000", 'NOTE="hash # inside is not a second key"', "API_KEY=dup-beta-sentinel"].join(
        "\n"
      )
    );
    const text = runCli(["check", file, "--no-color"], tmpDir);
    expect(text.status).toBe(1);
    expect(text.stdout).toContain("API_KEY");
    expect(text.stdout).toContain("line 4:");
    expect(text.stdout).toContain("lines 1, 4");
    expect(text.stdout).toContain("the later value silently wins at runtime");
    expect(text.stdout).toContain("[duplicate-key]");
    expect(text.stdout).not.toContain("dup-alpha-sentinel");
    expect(text.stdout).not.toContain("dup-beta-sentinel");
    expect(text.stderr).not.toContain("dup-alpha-sentinel");
    expect(text.stderr).not.toContain("dup-beta-sentinel");

    const json = runCli(["check", file, "--json"], tmpDir);
    expect(json.status).toBe(1);
    expect(json.stdout).not.toContain("dup-alpha-sentinel");
    expect(json.stdout).not.toContain("dup-beta-sentinel");
    const dup = JSON.parse(json.stdout).errors.filter((e: { rule: string }) => e.rule === "duplicate-key");
    expect(dup).toEqual([
      {
        key: "API_KEY",
        line: 4,
        type: "error",
        message: "Duplicate key; the later value silently wins at runtime (lines 1, 4)",
        rule: "duplicate-key",
      },
    ]);

    const triple = join(tmpDir, "triple.env");
    writeFileSync(triple, "TOKEN=one-sentinel\nTOKEN=two-sentinel\nTOKEN=three-sentinel\n");
    const tripleRun = runCli(["check", triple, "--json"], tmpDir);
    expect(tripleRun.status).toBe(1);
    const tripleDups = JSON.parse(tripleRun.stdout).errors.filter((e: { rule: string }) => e.rule === "duplicate-key");
    expect(tripleDups.map((e: { line: number }) => e.line)).toEqual([2, 3]);
    expect(tripleRun.stdout).not.toContain("one-sentinel");
    expect(tripleRun.stdout).not.toContain("two-sentinel");
    expect(tripleRun.stdout).not.toContain("three-sentinel");
  });

  it("check reports unclosed quotes, mismatched quotes, and trailing characters", () => {
    const unclosed = join(tmpDir, "unclosed.env");
    writeFileSync(unclosed, 'SECRET="unclosed-sentinel\n');
    const u = runCli(["check", unclosed, "--no-color"], tmpDir);
    expect(u.status).toBe(1);
    expect(u.stdout).toContain("line 1:");
    expect(u.stdout).toContain("SECRET");
    expect(u.stdout).toContain("Unclosed quote [unclosed-quote]");
    expect(u.stdout).not.toContain("unclosed-sentinel");
    expect(u.stdout).not.toContain("Mismatched quotes");

    const unclosedSingle = join(tmpDir, "unclosed-single.env");
    writeFileSync(unclosedSingle, "SECRET='unclosed-single-sentinel\n");
    const us = runCli(["check", unclosedSingle, "--no-color"], tmpDir);
    expect(us.status).toBe(1);
    expect(us.stdout).toContain("Unclosed quote [unclosed-quote]");
    expect(us.stdout).not.toContain("unclosed-single-sentinel");

    const mismatch = join(tmpDir, "mismatch.env");
    writeFileSync(mismatch, "TOKEN='mismatch-sentinel\"\n");
    const m = runCli(["check", mismatch, "--no-color"], tmpDir);
    expect(m.status).toBe(1);
    expect(m.stdout).toContain("TOKEN");
    expect(m.stdout).toContain("Mismatched quotes [mismatched-quotes]");
    expect(m.stdout).not.toContain("mismatch-sentinel");

    const mismatchOther = join(tmpDir, "mismatch-other.env");
    writeFileSync(mismatchOther, "TOKEN=\"mismatch-other-sentinel'\n");
    const mo = runCli(["check", mismatchOther, "--no-color"], tmpDir);
    expect(mo.status).toBe(1);
    expect(mo.stdout).toContain("Mismatched quotes [mismatched-quotes]");
    expect(mo.stdout).not.toContain("mismatch-other-sentinel");

    const trail = join(tmpDir, "trail.env");
    writeFileSync(trail, 'NAME="trail-sentinel" trail-junk-sentinel\n');
    const t = runCli(["check", trail, "--no-color"], tmpDir);
    expect(t.status).toBe(1);
    expect(t.stdout).toContain("NAME");
    expect(t.stdout).toContain("Trailing characters after the closing quote [trailing-after-quote]");
    expect(t.stdout).not.toContain("trail-sentinel");
    expect(t.stdout).not.toContain("trail-junk-sentinel");

    const ok = join(tmpDir, "ok.env");
    writeFileSync(
      ok,
      [
        'A="quoted-ok-sentinel"',
        "B='single-ok-sentinel'",
        "C=plain-ok-sentinel",
        'D="comment-ok-sentinel" # comment',
        "E='single-comment-ok' # note",
        'F="escaped-ok-sentinel \\"end\\""',
        'MULTI="line-one',
        'line-two"',
      ].join("\n")
    );
    const o = runCli(["check", ok, "--no-color"], tmpDir);
    expect(o.status).toBe(0);
    expect(o.stdout).toContain("No validation issues found");
    expect(o.stdout).not.toContain("Unclosed quote");
    expect(o.stdout).not.toContain("Mismatched quotes");
    expect(o.stdout).not.toContain("Trailing characters");
    expect(o.stdout).not.toContain("quoted-ok-sentinel");
    expect(o.stdout).not.toContain("single-ok-sentinel");
    expect(o.stdout).not.toContain("plain-ok-sentinel");
    expect(o.stdout).not.toContain("comment-ok-sentinel");
    expect(o.stdout).not.toContain("escaped-ok-sentinel");
    expect(o.stdout).not.toContain("line-one");
    expect(o.stdout).not.toContain("line-two");
  });

  it("check ignores a duplicate that appears only in a comment", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "# API_KEY=commented-sentinel\nAPI_KEY=live-sentinel # API_KEY=after-hash-sentinel\n");
    const r = runCli(["check", file, "--no-color"], tmpDir);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("No validation issues found");
    expect(r.stdout).not.toContain("duplicate-key");
    expect(r.stdout).not.toContain("Duplicate key");
    expect(r.stdout).not.toContain("commented-sentinel");
    expect(r.stdout).not.toContain("live-sentinel");
    expect(r.stdout).not.toContain("after-hash-sentinel");

    const json = runCli(["check", file, "--json"], tmpDir);
    expect(json.status).toBe(0);
    expect(JSON.parse(json.stdout).errors).toEqual([]);
    expect(json.stdout).not.toContain("commented-sentinel");
    expect(json.stdout).not.toContain("live-sentinel");
  });

  it("check on a clean file matches v0.4.0 output and exit code", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, "PORT=3000\nNODE_ENV=development\n");
    const text = runCli(["check", file, "--no-color"], tmpDir);
    expect(text.status).toBe(0);
    expect(text.stderr).toBe("");
    expect(text.stdout).toBe(
      [
        "envpeek check",
        "",
        `File: ${file}`,
        "─".repeat(40),
        "",
        "✓ No validation issues found. Environment looks great!",
        "",
        "─".repeat(40),
        "0 errors, 0 warnings",
        "",
      ].join("\n")
    );

    const json = runCli(["check", file, "--json"], tmpDir);
    expect(json.status).toBe(0);
    expect(json.stdout).toBe(
      JSON.stringify({ file, valid: true, errors: [], warnings: [], totalIssues: 0 }, null, 2) + "\n"
    );

    const empty = join(tmpDir, "empty.env");
    writeFileSync(empty, "");
    const emptyRun = runCli(["check", empty, "--no-color"], tmpDir);
    expect(emptyRun.status).toBe(0);
    expect(emptyRun.stdout).toContain("No validation issues found");
    expect(emptyRun.stdout).toContain("0 errors, 0 warnings");

    const comments = join(tmpDir, "comments.env");
    writeFileSync(comments, "# API_KEY=ignored-sentinel\n\n# PORT=1\n");
    const commentsRun = runCli(["check", comments, "--no-color"], tmpDir);
    expect(commentsRun.status).toBe(0);
    expect(commentsRun.stdout).toContain("No validation issues found");
    expect(commentsRun.stdout).not.toContain("ignored-sentinel");
    expect(commentsRun.stdout).not.toContain("duplicate-key");
  });

  it("check --json reports the same duplicate and quoting key and line as text", () => {
    const file = join(tmpDir, ".env");
    writeFileSync(file, 'API_KEY=json-alpha-sentinel\nSECRET="json-unclosed-sentinel\nAPI_KEY=json-beta-sentinel\n');
    const text = runCli(["check", file, "--no-color"], tmpDir);
    const json = runCli(["check", file, "--json"], tmpDir);
    expect(text.status).toBe(1);
    expect(json.status).toBe(1);
    expect(text.stdout).toContain("line 2:");
    expect(text.stdout).toContain("SECRET");
    expect(text.stdout).toContain("Unclosed quote");
    expect(text.stdout).toContain("line 3:");
    expect(text.stdout).toContain("API_KEY");
    expect(text.stdout).toContain("lines 1, 3");

    const obj = JSON.parse(json.stdout);
    expect(obj.errors).toEqual([
      {
        key: "SECRET",
        line: 2,
        type: "error",
        message: "Unclosed quote",
        rule: "unclosed-quote",
      },
      {
        key: "API_KEY",
        line: 3,
        type: "error",
        message: "Duplicate key; the later value silently wins at runtime (lines 1, 3)",
        rule: "duplicate-key",
      },
    ]);
    expect(json.stdout).not.toContain("json-alpha-sentinel");
    expect(json.stdout).not.toContain("json-beta-sentinel");
    expect(json.stdout).not.toContain("json-unclosed-sentinel");
    expect(text.stdout).not.toContain("json-alpha-sentinel");
    expect(text.stdout).not.toContain("json-beta-sentinel");
    expect(text.stdout).not.toContain("json-unclosed-sentinel");
  });
});
