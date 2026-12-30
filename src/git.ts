import { execSync, execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { resolve, relative, basename } from "node:path";
import { parseEnv } from "./parser.js";
import { diffEnvs } from "./diff.js";
import { detectSecretByValue } from "./secret-patterns.js";
import type { EnvDiffResult } from "./diff.js";

export interface GitEnvResult {
  isRepo: boolean;
  envFile: string;
  status: "untracked" | "committed" | "modified" | "deleted" | "not-found";
  committedContent?: string;
  localContent?: string;
  diff?: EnvDiffResult;
}

export interface GitHistoryEntry {
  commit: string;
  date: string;
  author: string;
  message: string;
  operation: "added" | "modified" | "deleted";
}

export interface PreCommitResult {
  passed: boolean;
  checks: Array<{
    name: string;
    passed: boolean;
    issues: string[];
  }>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function safeExecSync(cmd: string, cwd?: string): string | null {
  try {
    return execSync(cmd, {
      cwd,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 10_000,
    }).toString();
  } catch {
    return null;
  }
}

function shouldUseColor(noColor?: boolean): boolean {
  if (noColor === true) return false;
  if (process.env.NO_COLOR !== undefined) return false;
  if (process.env.FORCE_COLOR !== undefined) return true;
  if (noColor === false) return true;
  if (process.stdout && process.stdout.isTTY === false) return false;
  return true;
}

function colorize(text: string, color: string, useColor: boolean): string {
  if (!useColor) return text;
  const codes: Record<string, string> = {
    dim: "\x1b[2m",
    bold: "\x1b[1m",
    cyan: "\x1b[36m",
    yellow: "\x1b[33m",
    green: "\x1b[32m",
    red: "\x1b[31m",
    reset: "\x1b[0m",
  };
  return (codes[color] || "") + text + codes.reset;
}

// ---------------------------------------------------------------------------
// Core functions
// ---------------------------------------------------------------------------

/**
 * Check if a directory is inside a git repository.
 */
export function isGitRepo(dir?: string): boolean {
  const result = safeExecSync("git rev-parse --is-inside-work-tree", dir);
  return result !== null && result.trim() === "true";
}

/**
 * Get the committed version of an env file from HEAD.
 * Returns null if the file is not tracked or git is not available.
 */
export function getCommittedEnv(filePath: string): { content: string } | null {
  const absPath = resolve(filePath);
  const gitPath = toGitPath(absPath);
  const result = safeExecSync(`git show HEAD:"${gitPath}"`);
  if (result === null) return null;
  return { content: result };
}

/**
 * Resolve an absolute file path to a git-compatible path (forward slashes,
 * relative to the repo root). Falls back to the absolute forward-slashed path
 * when the git root cannot be determined.
 */
function toGitPath(absPath: string): string {
  const forwardSlash = absPath.replace(/\\/g, "/");
  const toplevel = safeExecSync("git rev-parse --show-toplevel");
  if (!toplevel) return forwardSlash;
  const gitRoot = toplevel.trim().replace(/\\/g, "/");
  const rel = relative(gitRoot, absPath).replace(/\\/g, "/");
  return rel;
}

/**
 * Full comparison between committed and local env file.
 */
export function gitDiffEnv(filePath?: string): GitEnvResult {
  const envFile = filePath || ".env";
  const absPath = resolve(envFile);

  // Not a git repo
  if (!isGitRepo()) {
    return {
      isRepo: false,
      envFile,
      status: "not-found",
    };
  }

  // Read local file
  let localContent: string | undefined;
  const localExists = existsSync(absPath);
  if (localExists) {
    try {
      localContent = readFileSync(absPath, "utf-8");
    } catch {
      localContent = undefined;
    }
  }

  // Get committed version
  const committed = getCommittedEnv(absPath);
  const committedContent = committed?.content;

  // Determine status
  let status: GitEnvResult["status"];

  if (!committedContent && !localContent) {
    status = "not-found";
  } else if (!committedContent && localContent) {
    status = "untracked";
  } else if (committedContent && !localContent) {
    status = "deleted";
  } else {
    // Both exist — check if different
    if (committedContent === localContent) {
      status = "committed";
    } else {
      status = "modified";
    }
  }

  // Build diff if both exist
  let diff: EnvDiffResult | undefined;
  if (committedContent && localContent) {
    const baseEntries = parseEnv(committedContent).entries;
    const localEntries = parseEnv(localContent).entries;
    diff = diffEnvs(baseEntries, localEntries);
  }

  return {
    isRepo: true,
    envFile,
    status,
    committedContent,
    localContent,
    diff,
  };
}

/**
 * Get git log history for an env file.
 */
export function getEnvHistory(filePath?: string, limit?: number): GitHistoryEntry[] {
  const file = filePath || ".env";
  const maxCount = limit ?? 10;

  if (!isGitRepo()) return [];

  const absPath = resolve(file);
  // Use git-compatible path (forward slashes, relative to repo root)
  const gitPath = toGitPath(absPath);

  // Use a delimiter unlikely to appear in commit messages
  const sep = "---ENVPEEK_DELIM---";
  const format = `${sep}%H${sep}%h${sep}%aI${sep}%an${sep}%s${sep}`;
  const raw = safeExecSync(
    `git log --follow -n ${maxCount} --pretty=format:"${format}" -- "${gitPath}"`
  );

  if (!raw) return [];

  const entries: GitHistoryEntry[] = [];
  const lines = raw.split("\n").filter((l) => l.trim() !== "");

  for (const line of lines) {
    const parts = line.split(sep);
    // parts: ["", fullHash, shortHash, date, author, message, ""]
    if (parts.length < 6) continue;

    const shortHash = parts[2]?.trim();
    const date = parts[3]?.trim();
    const author = parts[4]?.trim();
    const message = parts[5]?.trim();

    if (!shortHash || !date || !author) continue;

    // Determine operation from the commit's diff stats
    const operation = detectOperation(gitPath, shortHash);

    entries.push({
      commit: shortHash,
      date,
      author,
      message,
      operation,
    });
  }

  return entries;
}

/**
 * Detect whether a commit added, modified, or deleted a file.
 */
function detectOperation(filePath: string, commit: string): GitHistoryEntry["operation"] {
  // Use git diff-tree to see what happened to the file in that commit
  const result = safeExecSync(
    `git diff-tree -r --no-commit-id --diff-filter=ADR --name-status ${commit} -- "${filePath}"`
  );

  if (!result) return "modified";

  const trimmed = result.trim();
  if (trimmed.startsWith("A")) return "added";
  if (trimmed.startsWith("D")) return "deleted";
  return "modified";
}

/**
 * Pre-commit hook checks for env files.
 */
export function preCommitCheck(dir?: string): PreCommitResult {
  const checks: PreCommitResult["checks"] = [];

  if (!isGitRepo(dir)) {
    return {
      passed: true,
      checks: [
        {
          name: "git-repo",
          passed: true,
          issues: ["Not a git repository, skipping checks"],
        },
      ],
    };
  }

  // 1. Check for .env files being committed (only .env.example should be tracked)
  let stagedFiles: string[];
  try {
    const paths = execFileSync("git", ["diff", "--cached", "--name-only", "--no-relative", "--diff-filter=d", "-z"], {
      cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"],
    });
    stagedFiles = paths.split("\0").filter(Boolean);
  } catch {
    return { passed: false, checks: [{ name: "staged-files", passed: false, issues: ["Could not list staged files"] }] };
  }

  const envFileIssues: string[] = [];
  const envExampleStaged: string[] = [];

  for (const file of stagedFiles) {
    const name = basename(file);
    if (name === ".env.example" || name.endsWith(".env.example")) {
      envExampleStaged.push(file);
    } else if (name.startsWith(".env") || name.startsWith(".env.")) {
      // .env, .env.local, .env.production, etc.
      envFileIssues.push(`Secret env file staged for commit: ${file}`);
    }
  }

  checks.push({
    name: "no-env-files-staged",
    passed: envFileIssues.length === 0,
    issues: envFileIssues,
  });

  // 2. Check .env.example for actual secret values
  const secretIssues: string[] = [];
  for (const file of envExampleStaged) {
    let content: string;
    try {
      content = execFileSync("git", ["cat-file", "blob", `:${file}`], {
        cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      secretIssues.push(`Could not read staged example: ${file}`);
      continue;
    }

    const { entries } = parseEnv(content);
    for (const entry of entries) {
      if (entry.empty) continue;
      const detection = detectSecretByValue(entry.value);
      if (detection.isSecret) {
        secretIssues.push(
          `${file}: ${entry.key} contains a potential secret (${detection.reason || "secret pattern detected"})`
        );
      }
    }
  }

  checks.push({
    name: "no-secrets-in-example",
    passed: secretIssues.length === 0,
    issues: secretIssues,
  });

  // 3. Check if .env is in .gitignore
  const gitignoreIssues: string[] = [];
  const gitignorePath = resolve(dir || process.cwd(), ".gitignore");
  let gitignoreContent: string | undefined;
  try {
    gitignoreContent = readFileSync(gitignorePath, "utf-8");
  } catch {
    gitignoreIssues.push(".gitignore not found — .env may not be ignored");
  }

  if (gitignoreContent !== undefined) {
    const lines = gitignoreContent.split(/\r?\n/);
    const ignoresEnv = lines.some((line) => {
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) return false;
      return (
        trimmed === ".env" ||
        trimmed === ".env*" ||
        trimmed === "*.env" ||
        trimmed === ".env.*"
      );
    });
    if (!ignoresEnv) {
      gitignoreIssues.push(
        ".env is not listed in .gitignore — secrets may be committed accidentally"
      );
    }
  }

  checks.push({
    name: "env-in-gitignore",
    passed: gitignoreIssues.length === 0,
    issues: gitignoreIssues,
  });

  const passed = checks.every((c) => c.passed);
  return { passed, checks };
}

// ---------------------------------------------------------------------------
// Format functions
// ---------------------------------------------------------------------------

/**
 * Format a GitEnvResult for terminal display.
 */
export function formatGitDiff(
  result: GitEnvResult,
  opts?: { noColor?: boolean; json?: boolean }
): string {
  if (opts?.json) {
    const data = {
      isRepo: result.isRepo,
      envFile: result.envFile,
      status: result.status,
      diff: result.diff
        ? {
            missing: result.diff.missing.map((e) => e.key),
            extra: result.diff.extra.map((e) => e.key),
            changed: result.diff.changed.map((c) => c.key),
            identical: result.diff.identical.map((e) => e.key),
            summary: result.diff.summary,
          }
        : null,
    };
    return JSON.stringify(data, null, 2);
  }

  const useColor = shouldUseColor(opts?.noColor);
  const lines: string[] = [];

  lines.push(colorize("envpeek git", "bold", useColor));
  lines.push("");
  lines.push(colorize(`File: ${result.envFile}`, "dim", useColor));
  lines.push(colorize("─".repeat(40), "dim", useColor));
  lines.push("");

  if (!result.isRepo) {
    lines.push(colorize("⚠ Not a git repository", "yellow", useColor));
    return lines.join("\n");
  }

  // Status badge
  const statusLabels: Record<string, { label: string; color: string }> = {
    untracked: { label: "untracked (not in git)", color: "cyan" },
    committed: { label: "committed (matches HEAD)", color: "green" },
    modified: { label: "modified (differs from HEAD)", color: "yellow" },
    deleted: { label: "deleted (in HEAD but missing locally)", color: "red" },
    "not-found": { label: "not found", color: "dim" },
  };

  const statusInfo = statusLabels[result.status] || statusLabels["not-found"];
  lines.push(colorize(`Status: ${statusInfo.label}`, statusInfo.color, useColor));
  lines.push("");

  // Show diff summary if available
  if (result.diff) {
    const { summary } = result.diff;
    const parts: string[] = [];
    if (summary.missing > 0) parts.push(colorize(`${summary.missing} missing`, "red", useColor));
    if (summary.extra > 0) parts.push(colorize(`${summary.extra} extra`, "cyan", useColor));
    if (summary.changed > 0) parts.push(colorize(`${summary.changed} changed`, "yellow", useColor));
    if (summary.identical > 0) parts.push(colorize(`${summary.identical} identical`, "dim", useColor));

    if (parts.length === 0) {
      lines.push(colorize("  (no variables found)", "dim", useColor));
    } else {
      lines.push(colorize("Diff against HEAD:", "bold", useColor));
      lines.push("  " + parts.join(" • "));

      // Detail missing keys
      if (result.diff.missing.length > 0) {
        lines.push("");
        lines.push(colorize(`  Missing in local:`, "red", useColor));
        for (const entry of result.diff.missing) {
          lines.push(`    ${colorize("-", "red", useColor)} ${entry.key}`);
        }
      }

      // Detail extra keys
      if (result.diff.extra.length > 0) {
        lines.push("");
        lines.push(colorize(`  Extra in local:`, "cyan", useColor));
        for (const entry of result.diff.extra) {
          lines.push(`    ${colorize("+", "cyan", useColor)} ${entry.key}`);
        }
      }

      // Detail changed keys
      if (result.diff.changed.length > 0) {
        lines.push("");
        lines.push(colorize(`  Changed:`, "yellow", useColor));
        for (const ch of result.diff.changed) {
          lines.push(`    ${colorize("~", "yellow", useColor)} ${ch.key}`);
        }
      }
    }
  }

  lines.push("");
  lines.push(colorize("─".repeat(40), "dim", useColor));

  return lines.join("\n");
}

/**
 * Format git history entries for terminal display.
 */
export function formatHistory(
  entries: GitHistoryEntry[],
  file: string,
  opts?: { noColor?: boolean; json?: boolean }
): string {
  if (opts?.json) {
    return JSON.stringify({ file, entries }, null, 2);
  }

  const useColor = shouldUseColor(opts?.noColor);
  const lines: string[] = [];

  lines.push(colorize("envpeek history", "bold", useColor));
  lines.push("");
  lines.push(colorize(`File: ${file}`, "dim", useColor));
  lines.push(colorize("─".repeat(40), "dim", useColor));
  lines.push("");

  if (entries.length === 0) {
    lines.push(colorize("  (no history found)", "dim", useColor));
  } else {
    for (const entry of entries) {
      const opColor =
        entry.operation === "added" ? "green" : entry.operation === "deleted" ? "red" : "yellow";
      const opSymbol =
        entry.operation === "added" ? "+" : entry.operation === "deleted" ? "-" : "~";

      const hash = colorize(entry.commit, "dim", useColor);
      const date = colorize(entry.date.slice(0, 10), "dim", useColor);
      const op = colorize(opSymbol, opColor, useColor);
      const msg = entry.message;

      lines.push(`${op} ${hash} ${date}  ${msg}`);
      lines.push(`  ${colorize(entry.author, "dim", useColor)}`);
    }
  }

  lines.push("");
  lines.push(colorize("─".repeat(40), "dim", useColor));
  lines.push(colorize(`${entries.length} commit${entries.length !== 1 ? "s" : ""}`, "dim", useColor));

  return lines.join("\n");
}

/**
 * Format pre-commit check results for terminal display.
 */
export function formatPreCommit(
  result: PreCommitResult,
  opts?: { noColor?: boolean; json?: boolean }
): string {
  if (opts?.json) {
    return JSON.stringify(result, null, 2);
  }

  const useColor = shouldUseColor(opts?.noColor);
  const lines: string[] = [];

  lines.push(colorize("envpeek pre-commit", "bold", useColor));
  lines.push("");
  lines.push(colorize("─".repeat(40), "dim", useColor));
  lines.push("");

  for (const check of result.checks) {
    const icon = check.passed
      ? colorize("✓", "green", useColor)
      : colorize("✗", "red", useColor);
    const name = check.passed
      ? colorize(check.name, "green", useColor)
      : colorize(check.name, "red", useColor);

    lines.push(`${icon} ${name}`);

    for (const issue of check.issues) {
      lines.push(`    ${colorize("→", "dim", useColor)} ${issue}`);
    }
  }

  lines.push("");
  lines.push(colorize("─".repeat(40), "dim", useColor));

  if (result.passed) {
    lines.push(colorize("✓ All checks passed", "green", useColor));
  } else {
    const failedCount = result.checks.filter((c) => !c.passed).length;
    lines.push(
      colorize(
        `✗ ${failedCount} check${failedCount !== 1 ? "s" : ""} failed`,
        "red",
        useColor
      )
    );
  }

  return lines.join("\n");
}
