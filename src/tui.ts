import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "./parser.js";
import { maskValue } from "./masker.js";
import { filterEntries } from "./filter.js";
import type { EnvEntry } from "./types.js";

export interface TuiOptions {
  file?: string;
  show?: boolean;
  noColor?: boolean;
}

/** Internal state for the TUI, exported for testability. */
export interface TuiState {
  items: EnvEntry[];
  selectedIndex: number;
  filterText: string;
  isFiltering: boolean;
  showSecrets: boolean;
  revealedKeys: Set<string>;
  showHelp: boolean;
}

export function createInitialState(entries: EnvEntry[], show = false): TuiState {
  return {
    items: entries,
    selectedIndex: 0,
    filterText: "",
    isFiltering: false,
    showSecrets: show,
    revealedKeys: new Set(),
    showHelp: false,
  };
}

/** Get filtered list based on current filter text. */
export function getFilteredItems(state: TuiState): EnvEntry[] {
  if (!state.filterText) return state.items;
  return filterEntries(state.items, { filter: state.filterText });
}

/** Clamp selected index to valid range. */
export function clampSelection(state: TuiState, filtered: EnvEntry[]): void {
  if (filtered.length === 0) {
    state.selectedIndex = 0;
    return;
  }
  if (state.selectedIndex >= filtered.length) {
    state.selectedIndex = filtered.length - 1;
  }
  if (state.selectedIndex < 0) {
    state.selectedIndex = 0;
  }
}

// --- Color helpers (mirror formatter.ts patterns) ---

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
    inverse: "\x1b[7m",
    reset: "\x1b[0m",
  };
  const c = codes[color] || "";
  return c + text + codes.reset;
}

// --- Rendering ---

export interface RenderContext {
  state: TuiState;
  filePath: string;
  useColor: boolean;
  termWidth: number;
  termHeight: number;
}

/** Render the full TUI frame and return as a string. Exported for testing. */
export function renderTui(ctx: RenderContext): string {
  const { state, filePath, useColor, termWidth, termHeight } = ctx;
  const filtered = getFilteredItems(state);
  clampSelection(state, filtered);

  const lines: string[] = [];
  const w = Math.max(termWidth, 40);

  // Top border
  const titleText = ` envpeek interactive `;
  const fileText = ` ${filePath} `;
  const innerWidth = w - 2; // minus left/right border chars
  const titlePadLen = innerWidth - titleText.length - fileText.length;
  const titleLine =
    "┌─" +
    colorize(titleText, "bold", useColor) +
    "─".repeat(Math.max(0, titlePadLen > 4 ? titlePadLen - 4 : 0)) +
    "──" +
    colorize(fileText, "dim", useColor) +
    "─".repeat(Math.max(0, titlePadLen > 4 ? 4 : Math.max(0, titlePadLen))) +
    "┐";
  lines.push(titleLine);

  // Filter line
  if (state.isFiltering) {
    const filterContent = ` 🔍 Filter: ${state.filterText}_`;
    const padded = padLine(filterContent, innerWidth, useColor);
    lines.push("│ " + padded + " │");
  } else if (state.filterText) {
    const filterContent = ` 🔍 Filter: ${state.filterText}`;
    const padded = padLine(filterContent, innerWidth, useColor);
    lines.push("│ " + padded + " │");
  } else {
    const filterContent = ` 🔍 Filter: (none)`;
    const padded = padLine(filterContent, innerWidth, useColor);
    lines.push("│ " + padded + " │");
  }

  // Blank line
  lines.push("│ " + " ".repeat(innerWidth) + " │");

  // Secret warning banner
  if (state.showSecrets) {
    const warn = " ⚠  Secrets are REVEALED — be careful!";
    const padded = padLine(colorize(warn, "yellow", useColor), innerWidth, useColor);
    lines.push("│ " + padded + " │");
  }

  // Help overlay
  if (state.showHelp) {
    lines.push(renderHelpOverlay(innerWidth, useColor));
  } else {
    // Entry list
    const maxVisibleRows = Math.max(1, termHeight - 8); // reserve space for borders + footer
    const startIdx = Math.max(0, state.selectedIndex - Math.floor(maxVisibleRows / 2));
    const visibleItems = filtered.slice(startIdx, startIdx + maxVisibleRows);

    // Determine key column width
    let maxKeyLen = 0;
    for (const e of state.items) {
      if (e.key.length > maxKeyLen) maxKeyLen = e.key.length;
    }
    maxKeyLen = Math.min(maxKeyLen, 30);
    const keyColWidth = Math.max(maxKeyLen + 2, 14);

    if (filtered.length === 0) {
      const msg = state.filterText ? "  (no matches for filter)" : "  (no variables)";
      const padded = padLine(colorize(msg, "dim", useColor), innerWidth, useColor);
      lines.push("│ " + padded + " │");
    } else {
      for (let vi = 0; vi < visibleItems.length; vi++) {
        const entry = visibleItems[vi];
        const actualIdx = startIdx + vi;
        const isSelected = actualIdx === state.selectedIndex;
        const isRevealed = state.revealedKeys.has(entry.key);
        const showVal = state.showSecrets || isRevealed;

        const indicator = isSelected ? "> " : "  ";
        const lock = entry.sensitive ? "🔒 " : "   ";

        const paddedKey = entry.key.padEnd(keyColWidth, " ");

        let valueStr: string;
        if (entry.empty) {
          valueStr = colorize("<empty>", "dim", useColor);
        } else if (showVal) {
          valueStr = colorize(truncate(entry.value, 50), "cyan", useColor);
        } else if (entry.sensitive) {
          valueStr = colorize(maskValue(entry.value, entry.key), "yellow", useColor);
        } else {
          valueStr = colorize(truncate(entry.value, 50), "cyan", useColor);
        }

        const content = `${indicator}${lock}${paddedKey} ${valueStr}`;
        const line = isSelected
          ? colorize(content, "inverse", useColor)
          : content;
        const padded = padLine(line, innerWidth, useColor);
        lines.push("│ " + padded + " │");
      }
    }

    // Scroll indicator
    if (filtered.length > maxVisibleRows) {
      const scrollInfo = `  ${state.selectedIndex + 1}/${filtered.length}`;
      const padded = padLine(colorize(scrollInfo, "dim", useColor), innerWidth, useColor);
      lines.push("│ " + padded + " │");
    }
  }

  // Blank line + separator
  lines.push("│ " + " ".repeat(innerWidth) + " │");
  lines.push("│ " + colorize("─".repeat(innerWidth), "dim", useColor) + " │");

  // Footer help bar
  const footer = " ↑↓ navigate  / filter  s show  q quit  ? help";
  const footerPadded = padLine(colorize(footer, "dim", useColor), innerWidth, useColor);
  lines.push("│ " + footerPadded + " │");

  // Bottom border
  lines.push("└" + "─".repeat(innerWidth) + "┘");

  return lines.join("\n");
}

function renderHelpOverlay(innerWidth: number, useColor: boolean): string {
  const lines: string[] = [];
  const helpItems = [
    ["↑ / k", "Move selection up"],
    ["↓ / j", "Move selection down"],
    ["Enter", "Toggle reveal selected value"],
    ["/", "Enter filter / search mode"],
    ["Esc", "Exit filter mode or close help"],
    ["s", "Toggle show/hide ALL secrets"],
    ["q / Ctrl+C", "Quit"],
    ["?", "Toggle this help overlay"],
  ];

  lines.push("│ " + colorize(" ── Keyboard shortcuts ──", "bold", useColor).padEnd(innerWidth) + " │");
  for (const [key, desc] of helpItems) {
    const row = `   ${colorize(key.padEnd(16, " "), "cyan", useColor)} ${desc}`;
    lines.push("│ " + padLine(row, innerWidth, useColor) + " │");
  }
  lines.push("│ " + colorize(" ─────────────────────────", "dim", useColor).padEnd(innerWidth) + " │");
  lines.push("│ " + padLine(colorize("   Press ? or Esc to close", "dim", useColor), innerWidth, useColor) + " │");
  return lines.join("\n");
}

/** Pad or truncate a (potentially ANSI-colored) string to a visible width. */
function padLine(content: string, targetWidth: number, _useColor: boolean): string {
  const visible = stripAnsi(content).length;
  if (visible >= targetWidth) {
    // Truncate to target width while preserving ANSI codes as best we can
    return truncateAnsi(content, Math.max(0, targetWidth));
  }
  return content + " ".repeat(targetWidth - visible);
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

function truncateAnsi(s: string, maxVisible: number): string {
  let visible = 0;
  let result = "";
  let i = 0;
  while (i < s.length && visible < maxVisible) {
    if (s[i] === "\x1b") {
      // consume full escape sequence
      const end = s.indexOf("m", i);
      if (end !== -1) {
        result += s.slice(i, end + 1);
        i = end + 1;
      } else {
        result += s[i];
        i++;
      }
    } else {
      result += s[i];
      visible++;
      i++;
    }
  }
  // Append reset to avoid bleed
  result += "\x1b[0m";
  return result;
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, Math.max(0, max - 3)) + "...";
}

// --- Key handling ---

export type KeyAction =
  | { type: "moveUp" }
  | { type: "moveDown" }
  | { type: "toggleReveal" }
  | { type: "enterFilter" }
  | { type: "exitFilter" }
  | { type: "quit" }
  | { type: "toggleShowAll" }
  | { type: "toggleHelp" }
  | { type: "filterChar"; char: string }
  | { type: "filterBackspace" }
  | { type: "none" };

export function interpretKey(
  key: { name?: string; ctrl?: boolean; sequence?: string },
  state: TuiState,
): KeyAction {
  // Ctrl+C always quits
  if (key.ctrl && key.name === "c") return { type: "quit" };

  // In filter mode, most keys go to filter text
  if (state.isFiltering) {
    if (key.name === "escape") return { type: "exitFilter" };
    if (key.name === "return" || key.name === "enter") return { type: "exitFilter" };
    if (key.name === "backspace") return { type: "filterBackspace" };
    if (key.sequence && !key.ctrl && key.name !== "up" && key.name !== "down") {
      return { type: "filterChar", char: key.sequence };
    }
    return { type: "none" };
  }

  // Normal mode
  if (key.name === "up" || key.name === "k") return { type: "moveUp" };
  if (key.name === "down" || key.name === "j") return { type: "moveDown" };
  if (key.name === "return" || key.name === "enter") return { type: "toggleReveal" };
  if (key.sequence === "/") return { type: "enterFilter" };
  if (key.name === "escape") return { type: "quit" };
  if (key.sequence === "q" || key.sequence === "Q") return { type: "quit" };
  if (key.sequence === "s" || key.sequence === "S") return { type: "toggleShowAll" };
  if (key.sequence === "?") return { type: "toggleHelp" };

  return { type: "none" };
}

export function applyAction(state: TuiState, action: KeyAction): boolean {
  const filtered = getFilteredItems(state);

  switch (action.type) {
    case "moveUp":
      if (state.selectedIndex > 0) state.selectedIndex--;
      break;
    case "moveDown":
      if (state.selectedIndex < filtered.length - 1) state.selectedIndex++;
      break;
    case "toggleReveal": {
      const entry = filtered[state.selectedIndex];
      if (entry) {
        if (state.revealedKeys.has(entry.key)) {
          state.revealedKeys.delete(entry.key);
        } else {
          state.revealedKeys.add(entry.key);
        }
      }
      break;
    }
    case "enterFilter":
      state.isFiltering = true;
      state.showHelp = false;
      break;
    case "exitFilter":
      state.isFiltering = false;
      state.selectedIndex = 0;
      break;
    case "quit":
      return true; // signal quit
    case "toggleShowAll":
      state.showSecrets = !state.showSecrets;
      break;
    case "toggleHelp":
      state.showHelp = !state.showHelp;
      break;
    case "filterChar":
      state.filterText += action.char;
      state.selectedIndex = 0;
      break;
    case "filterBackspace":
      state.filterText = state.filterText.slice(0, -1);
      state.selectedIndex = 0;
      break;
    case "none":
      break;
  }
  return false;
}

// --- Main entry point ---

export async function launchTui(options?: TuiOptions): Promise<void> {
  const filePath = resolve(process.cwd(), options?.file ?? ".env");
  const noColor = options?.noColor ?? false;
  const showInit = options?.show ?? false;

  // Read and parse
  if (!existsSync(filePath)) {
    process.stderr.write(`Error: file not found: ${filePath}\n`);
    process.exitCode = 1;
    return;
  }

  const content = readFileSync(filePath, "utf-8");
  const { entries } = parseEnv(content);

  if (entries.length === 0) {
    process.stderr.write(`No variables found in ${filePath}\n`);
    return;
  }

  const useColor = shouldUseColor(noColor);
  const state = createInitialState(entries, showInit);

  // Terminal setup
  const stdin = process.stdin;
  const stdout = process.stdout;

  let terminated = false;

  function cleanup(): void {
    if (terminated) return;
    terminated = true;
    try {
      stdout.write("\x1b[?25h"); // show cursor
      stdout.write("\x1b[0m");   // reset colors
      stdout.write("\x1b[2J\x1b[H"); // clear screen
      if (stdin.isTTY) {
        stdin.setRawMode(false);
      }
      stdin.removeAllListeners("keypress");
    } catch {
      // best effort
    }
  }

  // Ensure terminal is restored on exit
  process.on("exit", cleanup);

  function handleSigint(): void {
    cleanup();
    process.exit(0);
  }
  process.on("SIGINT", handleSigint);

  function render(): void {
    try {
      const termWidth = stdout.columns ?? 80;
      const termHeight = stdout.rows ?? 24;
      const ctx: RenderContext = {
        state,
        filePath: options?.file ?? ".env",
        useColor,
        termWidth,
        termHeight,
      };
      const output = renderTui(ctx);
      // Move to top, clear screen, hide cursor, write
      stdout.write("\x1b[?25l"); // hide cursor
      stdout.write("\x1b[H");    // move to top-left
      stdout.write("\x1b[2J");   // clear screen
      stdout.write(output + "\n");
    } catch {
      // rendering failure is non-fatal
    }
  }

  try {
    // Setup raw mode
    if (stdin.isTTY) {
      stdin.setRawMode(true);
    }

    // Enable keypress events
    const readline = await import("node:readline");
    const rl = readline.createInterface({ input: stdin, output: stdout });
    readline.emitKeypressEvents(stdin, rl);

    // Clear screen initially
    stdout.write("\x1b[2J\x1b[H");

    // Initial render
    render();

    // Handle resize
    const onResize = (): void => {
      render();
    };
    stdout.on("resize", onResize);

    // Wait for the user to quit.
    await new Promise<void>((resolve) => {
      // Key press handler
      const onKeypress = (_chunk: string, key: { name?: string; ctrl?: boolean; sequence?: string }): void => {
        const action = interpretKey(key, state);
        const shouldQuit = applyAction(state, action);
        if (shouldQuit) {
          cleanup();
          rl.close();
          stdout.removeListener("resize", onResize);
          process.removeListener("SIGINT", handleSigint);
          resolve();
          return;
        }
        render();
      };

      stdin.on("keypress", onKeypress);
    });
  } catch {
    cleanup();
    process.removeListener("SIGINT", handleSigint);
    process.stderr.write("Failed to start interactive mode. Is stdin a TTY?\n");
    process.exitCode = 1;
  }
}
