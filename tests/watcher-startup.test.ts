import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchEnv, type WatchHandle } from "../src/watcher.js";

const native = vi.hoisted(() => ({
  deliver: undefined as (() => void) | undefined,
  failStat: false,
}));

// Keep a real file watcher, but deliberately drop its notifications to model the
// macOS startup race (nodejs/node#52601). Other watcher integration tests use
// unmodified fs.watch; this deterministic regression doesn't rely on OS timing.
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    statSync: (...args: Parameters<typeof fs.statSync>) => {
      if (native.failStat) throw new Error("Simulated metadata race");
      return Reflect.apply(fs.statSync, fs, args);
    },
    watch: (file: string, listener: () => void) => {
      native.deliver = listener;
      return fs.watch(file, () => {});
    },
  };
});

describe("watch startup reconciliation", () => {
  let tempDir: string;
  let envFile: string;
  let handle: WatchHandle | undefined;
  let writes: string[];
  let originalWrite: typeof process.stdout.write;

  beforeEach(() => {
    vi.useFakeTimers();
    tempDir = mkdtempSync(join(tmpdir(), "envpeek-startup-"));
    envFile = join(tempDir, ".env");
    writeFileSync(envFile, "PORT=3000\n");
    writes = [];
    originalWrite = process.stdout.write;
    process.stdout.write = ((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
  });

  afterEach(() => {
    handle?.stop();
    handle = undefined;
    native.deliver = undefined;
    native.failStat = false;
    process.stdout.write = originalWrite;
    vi.useRealTimers();
    rmSync(tempDir, { recursive: true, force: true });
  });

  function start() {
    handle = watchEnv({ file: envFile, interval: 50, clear: false, noColor: true });
    expect(writes.join("")).toContain("3000");
    expect(native.deliver).toBeTypeOf("function");
    writes.length = 0;
  }

  function renders() {
    return writes.filter((chunk) => chunk.includes("Watching")).length;
  }

  it("reconciles a real startup write whose initial notification is lost, without duplicate output", () => {
    start();
    writeFileSync(envFile, "PORT=4000\n");
    vi.advanceTimersByTime(50);
    expect(writes.join("")).toContain("4000");
    expect(renders()).toBe(1);

    // Simulate the notification arriving late after reconciliation.
    native.deliver!();
    vi.advanceTimersByTime(50);
    expect(renders()).toBe(1);

    // The replay allowance is consumed, not a permanent suppression policy.
    native.deliver!();
    vi.advanceTimersByTime(50);
    expect(renders()).toBe(2);

    // A later same-content save/touch changes the actual file metadata and
    // should still redraw the normal native watcher (including last-reload).
    const mtime = statSync(envFile).mtimeMs / 1_000 + 10;
    utimesSync(envFile, mtime, mtime);
    native.deliver!();
    vi.advanceTimersByTime(50);
    expect(renders()).toBe(3);

    // Ordinary native notifications are not deduplicated globally either.
    native.deliver!();
    vi.advanceTimersByTime(50);
    expect(renders()).toBe(4);

    // Native notifications must remain active and use the configured debounce.
    writeFileSync(envFile, "PORT=5000\n");
    native.deliver!();
    vi.advanceTimersByTime(49);
    expect(writes.join("")).not.toContain("5000");
    vi.advanceTimersByTime(1);
    expect(writes.join("")).toContain("5000");
    expect(renders()).toBe(5);
  });

  it("still displays a successful read if metadata disappears before stat", () => {
    native.failStat = true;
    start();
    writeFileSync(envFile, "PORT=4000\n");
    vi.advanceTimersByTime(50);
    expect(writes.join("")).toContain("4000");
    expect(writes.join("")).not.toContain("Error reading");
    expect(renders()).toBe(1);
  });

  it("does not interrupt a pending native debounce at the startup boundary", () => {
    start();
    vi.advanceTimersByTime(20);
    writeFileSync(envFile, "PORT=4000\n");
    native.deliver!();
    vi.advanceTimersByTime(30);
    expect(renders()).toBe(0);
    vi.advanceTimersByTime(20);
    expect(writes.join("")).toContain("4000");
    expect(renders()).toBe(1);
  });

  it("does not rerender an unchanged startup snapshot", () => {
    start();
    vi.advanceTimersByTime(50);
    expect(renders()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels startup reconciliation and pending native render on stop", () => {
    const initialSignalHandlers = process.listenerCount("SIGINT");
    start();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    writeFileSync(envFile, "PORT=4000\n");
    native.deliver!();
    handle!.stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(process.listenerCount("SIGINT")).toBe(initialSignalHandlers);
    vi.advanceTimersByTime(1000);
    expect(renders()).toBe(0);
  });
});
