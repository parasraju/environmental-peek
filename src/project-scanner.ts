import { readdirSync, statSync, readFileSync, existsSync } from "node:fs";
import { resolve, relative, join } from "node:path";
import { parseEnv } from "./parser.js";
import { maskValue } from "./masker.js";
import type { EnvEntry } from "./types.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface EnvFileEntry {
  filePath: string;
  resolvedPath: string;
  entries: EnvEntry[];
  warnings: string[];
  size: number;
  modified: Date;
}

export interface KeyConflict {
  key: string;
  occurrences: Array<{
    file: string;
    value: string;
    sensitive: boolean;
  }>;
}

export interface ProjectScanResult {
  rootDir: string;
  files: EnvFileEntry[];
  summary: {
    totalFiles: number;
    totalVariables: number;
    totalSensitive: number;
    totalEmpty: number;
    uniqueKeys: string[];
    conflicts: KeyConflict[];
  };
}

export interface ScanProjectOptions {
  recursive?: boolean;
  includeHidden?: boolean;
  patterns?: string[];
  maxDepth?: number;
  gitignore?: boolean;
}

// ── Constants ──────────────────────────────────────────────────────────────

const DEFAULT_PATTERNS = [
  ".env",
  ".env.*",
];

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".nuxt",
  "coverage",
  "__pycache__",
  ".cache",
]);

// ── Helpers ────────────────────────────────────────────────────────────────

function matchesPattern(fileName: string, patterns: string[]): boolean {
  for (const pattern of patterns) {
    if (pattern === fileName) return true;
    // Support simple glob: ".env.*" matches ".env.local", ".env.production", etc.
    if (pattern.includes("*")) {
      const prefix = pattern.slice(0, pattern.indexOf("*"));
      const suffix = pattern.slice(pattern.indexOf("*") + 1);
      if (fileName.startsWith(prefix) && fileName.endsWith(suffix)) {
        // Ensure the wildcard actually matched at least one character
        const endIdx = suffix.length === 0 ? fileName.length : fileName.length - suffix.length;
        const middle = fileName.slice(prefix.length, endIdx);
        if (middle.length > 0) return true;
      }
    }
  }
  return false;
}

function isHiddenDir(name: string): boolean {
  return name.startsWith(".") && name !== "." && name !== "..";
}

function loadGitignorePatterns(dir: string): string[] | null {
  const gitignorePath = join(dir, ".gitignore");
  if (!existsSync(gitignorePath)) return null;
  try {
    const content = readFileSync(gitignorePath, "utf-8");
    const patterns: string[] = [];
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) continue;
      patterns.push(trimmed);
    }
    return patterns;
  } catch {
    return null;
  }
}

function matchesGitignore(name: string, patterns: string[]): boolean {
  for (const pattern of patterns) {
    // Simple matching: if pattern matches the directory/file name
    if (pattern.endsWith("/")) {
      // Directory-only pattern
      const dirName = pattern.slice(0, -1);
      if (name === dirName) return true;
    } else {
      if (name === pattern) return true;
      // Simple wildcard: "dist*" matches "dist", "dist-build", etc.
      if (pattern.includes("*")) {
        const prefix = pattern.slice(0, pattern.indexOf("*"));
        const suffix = pattern.slice(pattern.indexOf("*") + 1);
        if (name.startsWith(prefix) && name.endsWith(suffix)) return true;
      }
    }
  }
  return false;
}

// ── Scanner ────────────────────────────────────────────────────────────────

export function scanProject(
  rootDir?: string,
  options?: ScanProjectOptions,
): ProjectScanResult {
  const root = resolve(rootDir ?? process.cwd());
  const opts: Required<ScanProjectOptions> = {
    recursive: options?.recursive ?? true,
    includeHidden: options?.includeHidden ?? false,
    patterns: options?.patterns ?? DEFAULT_PATTERNS,
    maxDepth: options?.maxDepth ?? 10,
    gitignore: options?.gitignore ?? true,
  };

  const files: EnvFileEntry[] = [];
  collectFiles(root, root, opts, 0, files);

  // Build summary
  const allKeys = new Set<string>();
  // Track key → Map<file, rawValue> for conflict detection (use raw values for comparison)
  const keyRawValues = new Map<string, Array<{ file: string; rawValue: string; displayValue: string; sensitive: boolean }>>();

  let totalVariables = 0;
  let totalSensitive = 0;
  let totalEmpty = 0;

  for (const file of files) {
    for (const entry of file.entries) {
      allKeys.add(entry.key);
      totalVariables++;
      if (entry.sensitive) totalSensitive++;
      if (entry.empty) totalEmpty++;

      const displayValue = entry.sensitive ? maskValue(entry.value, entry.key) : entry.value;
      const list = keyRawValues.get(entry.key);
      const record = { file: file.filePath, rawValue: entry.value, displayValue, sensitive: entry.sensitive };
      if (list) {
        list.push(record);
      } else {
        keyRawValues.set(entry.key, [record]);
      }
    }
  }

  // Detect conflicts: same key with different raw values across files
  const conflicts: KeyConflict[] = [];
  for (const [key, records] of keyRawValues) {
    if (records.length < 2) continue;
    // Compare raw values so masked secrets that differ are still detected
    const uniqueRawValues = new Set(records.map((r) => r.rawValue));
    if (uniqueRawValues.size > 1) {
      conflicts.push({
        key,
        occurrences: records.map((r) => ({
          file: r.file,
          value: r.displayValue,
          sensitive: r.sensitive,
        })),
      });
    }
  }

  return {
    rootDir: root,
    files,
    summary: {
      totalFiles: files.length,
      totalVariables,
      totalSensitive,
      totalEmpty,
      uniqueKeys: [...allKeys].sort(),
      conflicts,
    },
  };
}

function collectFiles(
  dir: string,
  root: string,
  opts: Required<ScanProjectOptions>,
  depth: number,
  files: EnvFileEntry[],
): void {
  if (depth > opts.maxDepth) return;

  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true }) as import("node:fs").Dirent[];
  } catch {
    return;
  }

  // Load .gitignore patterns if at root and gitignore support is on
  let gitignorePatterns: string[] | null = null;
  if (opts.gitignore && dir === root) {
    gitignorePatterns = loadGitignorePatterns(dir);
  }

  for (const entry of entries) {
    const name = entry.name;

    // Skip hidden dirs/files unless includeHidden
    if (!opts.includeHidden) {
      if (isHiddenDir(name) && entry.isDirectory()) continue;
      // Also skip known skip dirs regardless
      if (entry.isDirectory() && SKIP_DIRS.has(name)) continue;
    }

    // Apply .gitignore patterns at root level
    if (gitignorePatterns && dir === root && matchesGitignore(name, gitignorePatterns)) {
      continue;
    }

    if (entry.isDirectory()) {
      if (opts.recursive) {
        collectFiles(join(dir, name), root, opts, depth + 1, files);
      }
      continue;
    }

    if (!entry.isFile()) continue;

    if (matchesPattern(name, opts.patterns)) {
      const fullPath = join(dir, name);
      const relPath = relative(root, fullPath) || name;

      try {
        const stat = statSync(fullPath);
        const content = readFileSync(fullPath, "utf-8");
        const { entries: parsedEntries, warnings } = parseEnv(content);

        files.push({
          filePath: relPath.replace(/\\/g, "/"),
          resolvedPath: resolve(fullPath),
          entries: parsedEntries,
          warnings,
          size: stat.size,
          modified: stat.mtime,
        });
      } catch {
        // Skip files that can't be read
      }
    }
  }
}

// ── Formatter ──────────────────────────────────────────────────────────────

function shouldUseColor(noColor: boolean): boolean {
  if (noColor) return false;
  if (process.env.NO_COLOR !== undefined) return false;
  if (process.env.FORCE_COLOR !== undefined) return true;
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
    gray: "\x1b[90m",
    reset: "\x1b[0m",
  };
  const c = codes[color] || "";
  return c + text + codes.reset;
}

export function formatProjectScan(
  result: ProjectScanResult,
  opts?: { noColor?: boolean; json?: boolean; show?: boolean },
): string {
  const noColor = opts?.noColor ?? false;
  const useColor = shouldUseColor(noColor);
  const show = opts?.show ?? false;

  // JSON output
  if (opts?.json) {
    const output = {
      rootDir: result.rootDir,
      files: result.files.map((f) => ({
        file: f.filePath,
        size: f.size,
        variables: f.entries.map((e) => ({
          key: e.key,
          value: e.empty ? "" : show || !e.sensitive ? e.value : maskValue(e.value, e.key),
          sensitive: e.sensitive,
          empty: e.empty,
        })),
        warnings: f.warnings,
      })),
      summary: {
        totalFiles: result.summary.totalFiles,
        totalVariables: result.summary.totalVariables,
        totalSensitive: result.summary.totalSensitive,
        totalEmpty: result.summary.totalEmpty,
        uniqueKeys: result.summary.uniqueKeys,
        conflicts: result.summary.conflicts,
      },
    };
    return JSON.stringify(output, null, 2);
  }

  // Text output
  const lines: string[] = [];

  lines.push(colorize("envpeek project scan", "bold", useColor));
  lines.push("");
  lines.push(colorize(`Root: ${result.rootDir}`, "dim", useColor));
  lines.push(colorize("─".repeat(50), "dim", useColor));
  lines.push("");

  if (result.files.length === 0) {
    lines.push(colorize("  (no .env files found)", "dim", useColor));
    lines.push("");
    return lines.join("\n");
  }

  // Per-file sections
  for (const file of result.files) {
    const header = colorize(file.filePath, "bold", useColor);
    const meta = colorize(`${file.entries.length} vars, ${file.size} bytes`, "dim", useColor);
    lines.push(`  ${header}  ${meta}`);

    if (file.entries.length === 0) {
      lines.push(colorize("    (empty)", "dim", useColor));
    } else {
      // Determine max key width for alignment
      let maxKeyLen = 0;
      for (const e of file.entries) {
        if (e.key.length > maxKeyLen) maxKeyLen = e.key.length;
      }
      maxKeyLen = Math.min(maxKeyLen, 30);
      const keyCol = Math.max(maxKeyLen + 2, 16);

      for (const e of file.entries) {
        const lock = e.sensitive ? "🔒 " : "   ";
        const paddedKey = e.key.padEnd(keyCol, " ");
        let valueStr: string;
        if (e.empty) {
          valueStr = colorize("<empty>", "dim", useColor);
        } else if (e.sensitive && !show) {
          valueStr = colorize(maskValue(e.value, e.key), "yellow", useColor);
        } else {
          valueStr = colorize(e.value, "cyan", useColor);
        }
        // Truncate long values
        if (!show && valueStr.length > 50) {
          const truncated = (e.sensitive ? maskValue(e.value, e.key) : e.value).slice(0, 47) + "...";
          valueStr = e.sensitive
            ? colorize(truncated, "yellow", useColor)
            : colorize(truncated, "cyan", useColor);
        }
        lines.push(`    ${lock}${paddedKey} ${valueStr}`);
      }
    }

    if (file.warnings.length > 0) {
      for (const w of file.warnings) {
        lines.push(colorize(`    ⚠ ${w}`, "yellow", useColor));
      }
    }

    lines.push("");
  }

  // Cross-file summary
  lines.push(colorize("─".repeat(50), "dim", useColor));
  const { summary } = result;
  lines.push(
    colorize(
      `  ${summary.totalFiles} file${summary.totalFiles !== 1 ? "s" : ""} • ` +
        `${summary.totalVariables} variable${summary.totalVariables !== 1 ? "s" : ""} • ` +
        `${summary.uniqueKeys.length} unique key${summary.uniqueKeys.length !== 1 ? "s" : ""}`,
      "dim",
      useColor,
    ),
  );
  if (summary.totalSensitive > 0) {
    lines.push(colorize(`  ${summary.totalSensitive} sensitive variable${summary.totalSensitive !== 1 ? "s" : ""}`, "yellow", useColor));
  }
  if (summary.totalEmpty > 0) {
    lines.push(colorize(`  ${summary.totalEmpty} empty variable${summary.totalEmpty !== 1 ? "s" : ""}`, "dim", useColor));
  }

  // Conflicts section
  if (summary.conflicts.length > 0) {
    lines.push("");
    lines.push(colorize("  Cross-file conflicts:", "red", useColor));
    lines.push("");
    for (const conflict of summary.conflicts) {
      lines.push(colorize(`    ${conflict.key}`, "bold", useColor));
      for (const occ of conflict.occurrences) {
        const val = occ.sensitive ? colorize(occ.value, "yellow", useColor) : colorize(occ.value, "cyan", useColor);
        lines.push(`      ${occ.file}: ${val}`);
      }
    }
  }

  lines.push("");
  return lines.join("\n");
}
