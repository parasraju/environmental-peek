import { watch, existsSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { parseEnv } from "./parser.js";
import { formatTable } from "./formatter.js";
import { validateEnv, formatValidation } from "./validator.js";
import type { FSWatcher } from "node:fs";
import type { FormatOptions } from "./formatter.js";

export interface WatchOptions {
  file?: string;
  interval?: number;
  clear?: boolean;
  command?: "peek" | "check";
  noColor?: boolean;
  show?: boolean;
}

export interface WatchHandle {
  stop: () => void;
}

// --- Color helpers (shared pattern with formatter.ts / validator.ts) ---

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
    reset: "\x1b[0m",
  };
  return (codes[color] || "") + text + codes.reset;
}

function formatTimestamp(date: Date): string {
  return date.toTimeString().slice(0, 8);
}

/**
 * Render the watch-mode header line.
 * Exported for testability.
 */
export function renderWatchHeader(filePath: string, useColor: boolean, lastReload?: Date): string {
  const base = `Watching ${filePath} for changes... (Ctrl+C to stop)`;
  if (lastReload) {
    return `${base}  Last reload: ${formatTimestamp(lastReload)}`;
  }
  return colorize(base, "dim", useColor);
}

/**
 * Render the watch output for a given file content.
 * Exported for testability.
 */
export function renderWatchOutput(
  content: string,
  filePath: string,
  mode: "peek" | "check",
  formatOpts: FormatOptions,
): string {
  const { entries } = parseEnv(content);
  if (mode === "check") {
    const result = validateEnv(entries);
    return formatValidation(result, filePath, { noColor: formatOpts.noColor });
  }
  return formatTable(entries, filePath, formatOpts);
}

export function watchEnv(options?: WatchOptions): WatchHandle {
  const filePath = resolve(process.cwd(), options?.file ?? ".env");
  const interval = options?.interval ?? 300;
  const clear = options?.clear ?? true;
  const command = options?.command ?? "peek";
  const noColor = options?.noColor ?? false;
  const show = options?.show ?? false;
  const useColor = shouldUseColor(noColor);

  const formatOpts: FormatOptions = {
    show,
    raw: false,
    noColor,
    quiet: false,
  };

  let watcher: FSWatcher | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let startupTimer: ReturnType<typeof setTimeout> | null = null;
  let startupCheckPending = true;
  let lastRenderedSnapshot: string | undefined;
  let startupReplaySnapshot: string | undefined;
  let lastReload: Date | undefined;
  let stopped = false;

  // Suppress only a duplicate of a startup reconciliation, not normal writes.
  // Compare metadata and a digest rather than retaining plaintext .env contents.
  function shouldRender(snapshot: string, startup: boolean): boolean {
    if (startup) {
      if (lastRenderedSnapshot === snapshot) return false;
      startupReplaySnapshot = snapshot;
    } else {
      const replay = startupReplaySnapshot;
      startupReplaySnapshot = undefined;
      if (replay === snapshot) return false;
    }
    if (startupCheckPending) lastRenderedSnapshot = snapshot;
    return true;
  }

  function runDisplay(startup = false): void {
    try {
      if (!existsSync(filePath)) {
        if (!shouldRender("missing", startup)) return;
        // File was deleted while watching — show a notice
        if (clear) process.stdout.write("\x1b[2J\x1b[H");
        process.stdout.write(renderWatchHeader(filePath, useColor, lastReload) + "\n\n");
        process.stdout.write(colorize(`  File not found: ${filePath}`, "yellow", useColor) + "\n");
        return;
      }

      const content = readFileSync(filePath, "utf-8");
      if (startupCheckPending || startupReplaySnapshot !== undefined) {
        let metadata = "unknown";
        try {
          const stat = statSync(filePath, { bigint: true });
          metadata = `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
        } catch {
          // The file may have changed or disappeared after a successful read.
          // Metadata is supplementary; still render the content we read.
        }
        const digest = createHash("sha256").update(content).digest("hex");
        const snapshot = `content:${metadata}:${digest}`;
        if (!shouldRender(snapshot, startup)) return;
      }
      lastReload = new Date();

      if (clear) process.stdout.write("\x1b[2J\x1b[H");
      process.stdout.write(renderWatchHeader(filePath, useColor, lastReload) + "\n\n");
      const output = renderWatchOutput(content, filePath, command, formatOpts);
      process.stdout.write(output + "\n");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!shouldRender(`error:${msg}`, startup)) return;
      if (clear) process.stdout.write("\x1b[2J\x1b[H");
      process.stdout.write(renderWatchHeader(filePath, useColor, lastReload) + "\n\n");
      process.stdout.write(colorize(`  Error reading ${filePath}: ${msg}`, "red", useColor) + "\n");
    }
  }

  // Initial render
  runDisplay();

  // Watch for changes
  try {
    if (existsSync(filePath)) {
      watcher = watch(filePath, (_eventType) => {
        if (stopped) return;
        // Debounce: clear any pending timer, start a new one
        if (debounceTimer !== null) {
          clearTimeout(debounceTimer);
        }
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          runDisplay();
        }, interval);
      });

      watcher.on("error", (err) => {
        process.stderr.write(`Watcher error: ${err.message}\n`);
      });

      // macOS can miss a write immediately after fs.watch returns (Node #52601).
      // Reconcile once at the debounce boundary; don't interrupt a real pending
      // notification or start a permanent polling loop for this startup race.
      startupTimer = setTimeout(() => {
        startupTimer = null;
        if (!stopped && debounceTimer === null) runDisplay(true);
        startupCheckPending = false;
        lastRenderedSnapshot = undefined;
      }, interval);
    } else {
      // File doesn't exist yet — print notice, but we still try to show it
      process.stdout.write(colorize(`  Waiting for ${filePath} to be created...`, "dim", useColor) + "\n");
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Failed to start watcher: ${msg}\n`);
  }

  // SIGINT handler
  function onSigint(): void {
    stop();
    process.exit(0);
  }
  process.on("SIGINT", onSigint);

  function stop(): void {
    if (stopped) return;
    stopped = true;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (startupTimer !== null) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    startupCheckPending = false;
    lastRenderedSnapshot = undefined;
    startupReplaySnapshot = undefined;
    if (watcher !== null) {
      watcher.close();
      watcher = null;
    }
    process.removeListener("SIGINT", onSigint);
  }

  return { stop };
}
