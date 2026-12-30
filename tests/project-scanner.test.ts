import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { scanProject, formatProjectScan } from "../src/project-scanner.js";

function makeTempDir(prefix: string): string {
  const base = tmpdir();
  const dir = join(base, `envpeek-test-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("project-scanner", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = makeTempDir("scanner");
  });

  afterEach(() => {
    if (existsSync(tempDir)) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("finds a single .env file in root", () => {
    writeFileSync(join(tempDir, ".env"), "FOO=bar\nBAZ=qux");
    const result = scanProject(tempDir);
    expect(result.files).toHaveLength(1);
    expect(result.files[0].filePath).toBe(".env");
    expect(result.files[0].entries).toHaveLength(2);
    expect(result.summary.totalFiles).toBe(1);
    expect(result.summary.totalVariables).toBe(2);
  });

  it("finds multiple .env files with different suffixes", () => {
    writeFileSync(join(tempDir, ".env"), "A=1");
    writeFileSync(join(tempDir, ".env.local"), "B=2");
    writeFileSync(join(tempDir, ".env.production"), "C=3");
    writeFileSync(join(tempDir, ".env.example"), "D=4");

    const result = scanProject(tempDir);
    expect(result.files).toHaveLength(4);
    expect(result.summary.totalVariables).toBe(4);
  });

  it("recursively discovers .env files in subdirectories", () => {
    writeFileSync(join(tempDir, ".env"), "ROOT=1");
    const sub = join(tempDir, "packages", "app");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, ".env"), "APP=2");

    const result = scanProject(tempDir, { recursive: true });
    expect(result.files).toHaveLength(2);
    const paths = result.files.map((f) => f.filePath).sort();
    expect(paths).toContain(".env");
    expect(paths.some((p) => p.includes("app/.env") || p.includes("app\\.env"))).toBe(true);
  });

  it("inherits ignore rules and scopes overrides to their own subtree", () => {
    const api = join(tempDir, "api");
    const web = join(tempDir, "web");
    mkdirSync(api);
    mkdirSync(web);
    writeFileSync(join(tempDir, ".gitignore"), ".env.*\n/api/.env\n");
    writeFileSync(join(api, ".gitignore"), "!.env.example\n");
    for (const dir of [api, web]) {
      for (const file of [".env", ".env.local", ".env.example"]) {
        writeFileSync(join(dir, file), "PORT=3000");
      }
    }
    expect(scanProject(tempDir).files.map(f => f.filePath).sort()).toEqual(["api/.env.example", "web/.env"]);
    expect(scanProject(tempDir, { gitignore: false }).files).toHaveLength(6);
  });

  it("skips node_modules and .git directories", () => {
    writeFileSync(join(tempDir, ".env"), "A=1");
    const nm = join(tempDir, "node_modules", "pkg");
    mkdirSync(nm, { recursive: true });
    writeFileSync(join(nm, ".env"), "SHOULD_NOT=appear");

    const git = join(tempDir, ".git", "hooks");
    mkdirSync(git, { recursive: true });
    writeFileSync(join(git, ".env"), "ALSO_NOT=appear");

    const result = scanProject(tempDir);
    expect(result.files).toHaveLength(1);
    expect(result.summary.totalVariables).toBe(1);
  });

  it("respects non-recursive option", () => {
    writeFileSync(join(tempDir, ".env"), "ROOT=1");
    const sub = join(tempDir, "sub");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, ".env"), "SUB=2");

    const result = scanProject(tempDir, { recursive: false });
    expect(result.files).toHaveLength(1);
    expect(result.files[0].filePath).toBe(".env");
  });

  it("detects unique keys across files", () => {
    writeFileSync(join(tempDir, ".env"), "A=1\nB=2");
    writeFileSync(join(tempDir, ".env.local"), "B=3\nC=4");

    const result = scanProject(tempDir);
    expect(result.summary.uniqueKeys).toEqual(["A", "B", "C"]);
  });

  it("detects conflicts when same key has different values across files", () => {
    writeFileSync(join(tempDir, ".env"), "PORT=3000");
    writeFileSync(join(tempDir, ".env.production"), "PORT=8080");

    const result = scanProject(tempDir);
    expect(result.summary.conflicts).toHaveLength(1);
    expect(result.summary.conflicts[0].key).toBe("PORT");
    expect(result.summary.conflicts[0].occurrences).toHaveLength(2);
    expect(result.summary.conflicts[0].occurrences[0].value).toBe("3000");
    expect(result.summary.conflicts[0].occurrences[1].value).toBe("8080");
  });

  it("does not flag a conflict when same key has identical values", () => {
    writeFileSync(join(tempDir, ".env"), "PORT=3000");
    writeFileSync(join(tempDir, ".env.local"), "PORT=3000");

    const result = scanProject(tempDir);
    expect(result.summary.conflicts).toHaveLength(0);
  });

  it("masks sensitive values in conflicts", () => {
    writeFileSync(join(tempDir, ".env"), "API_KEY=secret-1");
    writeFileSync(join(tempDir, ".env.local"), "API_KEY=secret-2");

    const result = scanProject(tempDir);
    expect(result.summary.conflicts).toHaveLength(1);
    // Sensitive values should be masked, not the raw value
    for (const occ of result.summary.conflicts[0].occurrences) {
      expect(occ.sensitive).toBe(true);
      expect(occ.value).not.toBe("secret-1");
      expect(occ.value).not.toBe("secret-2");
    }
  });

  it("respects maxDepth", () => {
    // Create a deep nested .env
    const deep = join(tempDir, "a", "b", "c", "d", "e");
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(deep, ".env"), "DEEP=1");
    writeFileSync(join(tempDir, ".env"), "ROOT=1");

    const shallow = scanProject(tempDir, { maxDepth: 2 });
    expect(shallow.files).toHaveLength(1);

    const deepScan = scanProject(tempDir, { maxDepth: 10 });
    expect(deepScan.files).toHaveLength(2);
  });

  it("returns empty result when no files found", () => {
    const result = scanProject(tempDir);
    expect(result.files).toHaveLength(0);
    expect(result.summary.totalFiles).toBe(0);
    expect(result.summary.totalVariables).toBe(0);
    expect(result.summary.uniqueKeys).toEqual([]);
    expect(result.summary.conflicts).toEqual([]);
  });

  it("counts sensitive and empty variables", () => {
    writeFileSync(join(tempDir, ".env"), "API_KEY=secret\nEMPTY=\nPORT=3000");
    const result = scanProject(tempDir);
    expect(result.summary.totalSensitive).toBe(1);
    expect(result.summary.totalEmpty).toBe(1);
  });

  describe("formatProjectScan", () => {
    it("produces text output", () => {
      writeFileSync(join(tempDir, ".env"), "PORT=3000\nAPI_KEY=secret");
      const result = scanProject(tempDir);
      const output = formatProjectScan(result, { noColor: true });
      expect(output).toContain("envpeek project scan");
      expect(output).toContain(".env");
      expect(output).toContain("PORT");
      expect(output).toContain("1 file");
      expect(output).toContain("2 variables");
    });

    it("produces JSON output", () => {
      writeFileSync(join(tempDir, ".env"), "PORT=3000");
      const result = scanProject(tempDir);
      const output = formatProjectScan(result, { json: true });
      const parsed = JSON.parse(output);
      expect(parsed.files).toHaveLength(1);
      expect(parsed.summary.totalVariables).toBe(1);
    });

    it("shows empty state when no files found", () => {
      const result = scanProject(tempDir);
      const output = formatProjectScan(result, { noColor: true });
      expect(output).toContain("no .env files found");
    });

    it("shows conflicts section when conflicts exist", () => {
      writeFileSync(join(tempDir, ".env"), "PORT=3000");
      writeFileSync(join(tempDir, ".env.prod"), "PORT=8080");
      const result = scanProject(tempDir);
      const output = formatProjectScan(result, { noColor: true });
      expect(output).toContain("Cross-file conflicts");
      expect(output).toContain("PORT");
    });
  });
});
