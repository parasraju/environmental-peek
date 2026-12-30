import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  isGitRepo,
  getCommittedEnv,
  gitDiffEnv,
  getEnvHistory,
  preCommitCheck,
  formatGitDiff,
  formatHistory,
  formatPreCommit,
} from "../src/git.js";
import type { GitEnvResult, GitHistoryEntry, PreCommitResult } from "../src/git.js";

describe("isGitRepo", () => {
  it("returns true in the project directory (it is a git repo)", () => {
    expect(isGitRepo()).toBe(true);
  });

  it("returns true with an explicit directory argument", () => {
    expect(isGitRepo(process.cwd())).toBe(true);
  });

  it("returns false for a non-repo directory", () => {
    // Use the OS temp directory which is almost certainly not a git repo
    const tempDir = process.env.TEMP || process.env.TMP || "/tmp";
    expect(isGitRepo(tempDir)).toBe(false);
  });
});

describe("getCommittedEnv", () => {
  it("returns content for a file that exists in HEAD (package.json)", () => {
    const result = getCommittedEnv("package.json");
    expect(result).not.toBeNull();
    expect(result!.content).toBeTruthy();
    expect(result!.content).toContain("environmental-peek");
  });

  it("returns null for a file that does not exist in HEAD", () => {
    const result = getCommittedEnv("this-file-does-not-exist-12345.env");
    expect(result).toBeNull();
  });
});

describe("gitDiffEnv", () => {
  it("returns a valid result for the project directory", () => {
    const result = gitDiffEnv("package.json");
    expect(result.isRepo).toBe(true);
    expect(result.envFile).toBe("package.json");
    expect(["untracked", "committed", "modified", "not-found", "deleted"]).toContain(
      result.status
    );
  });

  it("defaults to .env when no file is specified", () => {
    const result = gitDiffEnv();
    expect(result.isRepo).toBe(true);
    expect(result.envFile).toBe(".env");
  });

  it("returns not-found when file does not exist locally or in HEAD", () => {
    const result = gitDiffEnv("nonexistent-file-abc123.env");
    expect(result.isRepo).toBe(true);
    expect(result.status).toBe("not-found");
  });

  it("returns committed content and local content for tracked files", () => {
    const result = gitDiffEnv("package.json");
    if (result.status === "committed" || result.status === "modified") {
      expect(result.committedContent).toBeTruthy();
      expect(result.localContent).toBeTruthy();
      expect(result.diff).toBeDefined();
    }
  });
});

describe("getEnvHistory", () => {
  it("returns history entries for a tracked file", () => {
    const history = getEnvHistory("package.json", 5);
    expect(Array.isArray(history)).toBe(true);
    // package.json should have at least one commit in a real repo
    if (history.length > 0) {
      const entry = history[0];
      expect(entry.commit).toBeTruthy();
      expect(entry.date).toBeTruthy();
      expect(entry.author).toBeTruthy();
      expect(["added", "modified", "deleted"]).toContain(entry.operation);
    }
  });

  it("returns an empty array for a non-repo file", () => {
    const history = getEnvHistory("nonexistent-file-xyz.env", 5);
    expect(Array.isArray(history)).toBe(true);
    expect(history).toHaveLength(0);
  });

  it("respects the limit parameter", () => {
    const history = getEnvHistory("package.json", 2);
    expect(history.length).toBeLessThanOrEqual(2);
  });

  it("defaults to 10 entries when no limit specified", () => {
    const history = getEnvHistory("package.json");
    expect(history.length).toBeLessThanOrEqual(10);
  });
});

describe("preCommitCheck", () => {
  it("checks indexed examples and permits staged env file deletions", () => {
    const dir = mkdtempSync(join(tmpdir(), "envpeek-index-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
    const file = "sample config.env.example";
    const write = (value: string) => writeFileSync(join(dir, file), "TOKEN=" + value);
    try {
      git("init");
      writeFileSync(join(dir, ".gitignore"), ".env\n");
      writeFileSync(join(dir, ".env"), "PORT=3000");
      git("add", "-f", ".env", ".gitignore");
      git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "fixture");
      git("rm", ".env");

      write("ghp_synthetic_fixture");
      git("add", file);
      write("placeholder");
      const result = preCommitCheck(dir);
      expect(result.checks.find(c => c.name === "no-secrets-in-example")?.passed).toBe(false);
      git("add", file);
      write("ghp_synthetic_fixture");
      expect(preCommitCheck(dir).passed).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns a structured result with expected checks", () => {
    const result = preCommitCheck();
    expect(result).toHaveProperty("passed");
    expect(typeof result.passed).toBe("boolean");
    expect(result).toHaveProperty("checks");
    expect(Array.isArray(result.checks)).toBe(true);
    expect(result.checks.length).toBe(3);
  });

  it("has the expected check names", () => {
    const result = preCommitCheck();
    const checkNames = result.checks.map((c) => c.name);
    expect(checkNames).toContain("no-env-files-staged");
    expect(checkNames).toContain("no-secrets-in-example");
    expect(checkNames).toContain("env-in-gitignore");
  });

  it("each check has a name, passed flag, and issues array", () => {
    const result = preCommitCheck();
    for (const check of result.checks) {
      expect(typeof check.name).toBe("string");
      expect(typeof check.passed).toBe("boolean");
      expect(Array.isArray(check.issues)).toBe(true);
    }
  });

  it("returns passed=true for a non-repo directory", () => {
    const tempDir = process.env.TEMP || process.env.TMP || "/tmp";
    const result = preCommitCheck(tempDir);
    expect(result.passed).toBe(true);
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0].name).toBe("git-repo");
  });
});

describe("formatGitDiff", () => {
  it("produces non-empty human-readable output", () => {
    const result: GitEnvResult = {
      isRepo: true,
      envFile: ".env",
      status: "modified",
    };
    const output = formatGitDiff(result, { noColor: true });
    expect(output).toBeTruthy();
    expect(output).toContain("envpeek git");
    expect(output).toContain(".env");
    expect(output).toContain("modified");
  });

  it("produces non-empty JSON output", () => {
    const result: GitEnvResult = {
      isRepo: true,
      envFile: ".env",
      status: "untracked",
    };
    const output = formatGitDiff(result, { json: true });
    const parsed = JSON.parse(output);
    expect(parsed.isRepo).toBe(true);
    expect(parsed.status).toBe("untracked");
  });

  it("handles non-repo results", () => {
    const result: GitEnvResult = {
      isRepo: false,
      envFile: ".env",
      status: "not-found",
    };
    const output = formatGitDiff(result, { noColor: true });
    expect(output).toContain("Not a git repository");
  });

  it("handles result with diff data", () => {
    const result: GitEnvResult = {
      isRepo: true,
      envFile: ".env",
      status: "modified",
      diff: {
        missing: [],
        extra: [{ key: "NEW_VAR", value: "test", rawValue: "test", sensitive: false, empty: false, line: 1 }],
        changed: [{ key: "PORT", baseValue: "3000", targetValue: "8080", sensitive: false }],
        identical: [],
        summary: { missing: 0, extra: 1, changed: 1, identical: 0, total: 2 },
        hasDifferences: true,
      },
    };
    const output = formatGitDiff(result, { noColor: true });
    expect(output).toContain("PORT");
    expect(output).toContain("NEW_VAR");
  });

  it("does not include ANSI codes when noColor is true", () => {
    const result: GitEnvResult = {
      isRepo: true,
      envFile: ".env",
      status: "committed",
    };
    const output = formatGitDiff(result, { noColor: true });
    expect(output).not.toContain("\x1b[");
  });
});

describe("formatHistory", () => {
  it("produces non-empty human-readable output", () => {
    const entries: GitHistoryEntry[] = [
      {
        commit: "abc1234",
        date: "2024-01-15T10:30:00Z",
        author: "Test User",
        message: "Add env file",
        operation: "added",
      },
    ];
    const output = formatHistory(entries, ".env", { noColor: true });
    expect(output).toBeTruthy();
    expect(output).toContain("envpeek history");
    expect(output).toContain("abc1234");
    expect(output).toContain("Test User");
    expect(output).toContain("Add env file");
  });

  it("produces non-empty JSON output", () => {
    const entries: GitHistoryEntry[] = [
      {
        commit: "abc1234",
        date: "2024-01-15T10:30:00Z",
        author: "Test User",
        message: "Add env file",
        operation: "added",
      },
    ];
    const output = formatHistory(entries, ".env", { json: true });
    const parsed = JSON.parse(output);
    expect(parsed.file).toBe(".env");
    expect(parsed.entries).toHaveLength(1);
  });

  it("handles empty history", () => {
    const output = formatHistory([], ".env", { noColor: true });
    expect(output).toContain("no history found");
    expect(output).toContain("0 commits");
  });

  it("does not include ANSI codes when noColor is true", () => {
    const entries: GitHistoryEntry[] = [
      {
        commit: "abc1234",
        date: "2024-01-15T10:30:00Z",
        author: "Test",
        message: "test",
        operation: "modified",
      },
    ];
    const output = formatHistory(entries, ".env", { noColor: true });
    expect(output).not.toContain("\x1b[");
  });
});

describe("formatPreCommit", () => {
  it("produces non-empty human-readable output", () => {
    const result: PreCommitResult = {
      passed: true,
      checks: [
        { name: "no-env-files-staged", passed: true, issues: [] },
        { name: "no-secrets-in-example", passed: true, issues: [] },
        { name: "env-in-gitignore", passed: true, issues: [] },
      ],
    };
    const output = formatPreCommit(result, { noColor: true });
    expect(output).toBeTruthy();
    expect(output).toContain("envpeek pre-commit");
    expect(output).toContain("All checks passed");
  });

  it("produces non-empty JSON output", () => {
    const result: PreCommitResult = {
      passed: false,
      checks: [
        { name: "no-env-files-staged", passed: false, issues: [".env staged"] },
        { name: "no-secrets-in-example", passed: true, issues: [] },
        { name: "env-in-gitignore", passed: true, issues: [] },
      ],
    };
    const output = formatPreCommit(result, { json: true });
    const parsed = JSON.parse(output);
    expect(parsed.passed).toBe(false);
    expect(parsed.checks).toHaveLength(3);
    expect(parsed.checks[0].issues).toContain(".env staged");
  });

  it("shows failure details when checks fail", () => {
    const result: PreCommitResult = {
      passed: false,
      checks: [
        { name: "no-env-files-staged", passed: false, issues: [".env.local is staged"] },
        { name: "no-secrets-in-example", passed: true, issues: [] },
        { name: "env-in-gitignore", passed: false, issues: [".env not in .gitignore"] },
      ],
    };
    const output = formatPreCommit(result, { noColor: true });
    expect(output).toContain("2 checks failed");
    expect(output).toContain(".env.local is staged");
    expect(output).toContain(".env not in .gitignore");
  });

  it("does not include ANSI codes when noColor is true", () => {
    const result: PreCommitResult = {
      passed: true,
      checks: [
        { name: "test-check", passed: true, issues: [] },
      ],
    };
    const output = formatPreCommit(result, { noColor: true });
    expect(output).not.toContain("\x1b[");
  });
});
