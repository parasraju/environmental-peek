import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { watchEnv, renderWatchHeader, renderWatchOutput, type WatchHandle } from "../src/watcher.js";

describe("watcher", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "envpeek-watcher-test-"));
  });

  afterEach(() => {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  });

  describe("renderWatchHeader", () => {
    it("includes file path and instructions", () => {
      const header = renderWatchHeader(".env", false);
      expect(header).toContain("Watching");
      expect(header).toContain(".env");
      expect(header).toContain("Ctrl+C");
    });

    it("includes timestamp when provided", () => {
      const date = new Date("2024-06-15T10:30:45");
      const header = renderWatchHeader(".env", false, date);
      expect(header).toContain("Last reload");
      expect(header).toContain("10:30:45");
    });

    it("uses ANSI codes when color is enabled", () => {
      const header = renderWatchHeader(".env", true);
      expect(header).toContain("\x1b[");
    });

    it("has no ANSI codes when color is disabled", () => {
      const header = renderWatchHeader(".env", false);
      expect(header).not.toContain("\x1b[");
    });
  });

  describe("renderWatchOutput", () => {
    it("renders peek mode as a table", () => {
      const content = "PORT=3000\nNODE_ENV=development\n";
      const output = renderWatchOutput(content, ".env", "peek", {
        show: false,
        raw: false,
        noColor: true,
        quiet: false,
      });
      expect(output).toContain("PORT");
      expect(output).toContain("3000");
      expect(output).toContain("NODE_ENV");
      expect(output).toContain("development");
    });

    it("renders check mode as validation output", () => {
      const content = "PORT=99999\n";
      const output = renderWatchOutput(content, ".env", "check", {
        show: false,
        raw: false,
        noColor: true,
        quiet: false,
      });
      expect(output).toContain("PORT");
      // Port 99999 is invalid (> 65535)
      expect(output).toContain("65535");
    });

    it("renders check mode with no issues as valid", () => {
      const content = "PORT=3000\nNODE_ENV=development\n";
      const output = renderWatchOutput(content, ".env", "check", {
        show: false,
        raw: false,
        noColor: true,
        quiet: false,
      });
      expect(output).toContain("0 errors");
    });

    it("handles empty content gracefully", () => {
      const output = renderWatchOutput("", ".env", "peek", {
        show: false,
        raw: false,
        noColor: true,
        quiet: false,
      });
      expect(output).toContain("no variables");
    });

    it("respects show option in peek mode", () => {
      const content = "API_KEY=super-secret-123\n";
      const masked = renderWatchOutput(content, ".env", "peek", {
        show: false,
        raw: false,
        noColor: true,
        quiet: false,
      });
      expect(masked).not.toContain("super-secret-123");
      expect(masked).toContain("•");

      const revealed = renderWatchOutput(content, ".env", "peek", {
        show: true,
        raw: false,
        noColor: true,
        quiet: false,
      });
      expect(revealed).toContain("super-secret-123");
    });
  });

  describe("watchEnv", () => {
    it("returns an object with a stop function", () => {
      const envFile = join(tempDir, ".env");
      writeFileSync(envFile, "PORT=3000\n");

      // Change cwd so watcher resolves relative path correctly
      const origCwd = process.cwd();
      process.chdir(tempDir);

      try {
        const handle = watchEnv({ file: envFile, interval: 50, clear: false, noColor: true });
        expect(handle).toBeDefined();
        expect(typeof handle.stop).toBe("function");
        handle.stop();
      } finally {
        process.chdir(origCwd);
      }
    });

    it("stop can be called multiple times without error", () => {
      const envFile = join(tempDir, ".env");
      writeFileSync(envFile, "PORT=3000\n");

      const origCwd = process.cwd();
      process.chdir(tempDir);

      try {
        const handle = watchEnv({ file: envFile, interval: 50, clear: false, noColor: true });
        handle.stop();
        expect(() => handle.stop()).not.toThrow();
      } finally {
        process.chdir(origCwd);
      }
    });

    it("detects file changes and triggers display", async () => {
      const envFile = join(tempDir, ".env");
      writeFileSync(envFile, "PORT=3000\n");

      const origCwd = process.cwd();
      process.chdir(tempDir);

      // Capture stdout
      const originalWrite = process.stdout.write.bind(process.stdout);
      const writes: string[] = [];
      process.stdout.write = ((chunk: string | Uint8Array) => {
        writes.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;

      let handle: WatchHandle | undefined;
      try {
        handle = watchEnv({ file: envFile, interval: 50, clear: false, noColor: true });

        // Initial render should have occurred
        const initialOutput = writes.join("");
        expect(initialOutput).toContain("PORT");

        // Modify file
        writes.length = 0;
        writeFileSync(envFile, "PORT=4000\nNODE_ENV=test\n");

        // Native fs.watch delivery and the debounce timer are asynchronous.
        // Wait for the actual new render, keeping a hard deadline for lost events.
        await expect.poll(() => writes.join(""), { timeout: 4_000, interval: 25 }).toContain("4000");
        expect(writes.join("")).toContain("NODE_ENV");
      } finally {
        handle?.stop();
        process.stdout.write = originalWrite;
        process.chdir(origCwd);
      }
    });

    it("debounces rapid changes", async () => {
      const envFile = join(tempDir, ".env");
      writeFileSync(envFile, "PORT=3000\n");

      const origCwd = process.cwd();
      process.chdir(tempDir);

      const originalWrite = process.stdout.write.bind(process.stdout);
      let renderCount = 0;
      process.stdout.write = ((_chunk: string | Uint8Array) => {
        // Count header renders (they include the timestamp marker)
        const s = String(_chunk);
        if (s.includes("Watching")) renderCount++;
        return true;
      }) as typeof process.stdout.write;

      try {
        const handle = watchEnv({ file: envFile, interval: 200, clear: false, noColor: true });

        // Initial render
        const initialRenderCount = renderCount;
        expect(initialRenderCount).toBeGreaterThanOrEqual(1);

        // Rapid fire changes
        renderCount = 0;
        writeFileSync(envFile, "PORT=3001\n");
        writeFileSync(envFile, "PORT=3002\n");
        writeFileSync(envFile, "PORT=3003\n");
        writeFileSync(envFile, "PORT=3004\n");

        // Wait for debounce to settle
        await new Promise((resolve) => setTimeout(resolve, 500));

        // Should have been debounced — far fewer renders than writes
        // (exact count depends on OS/fs, but it should be < 4 extra renders)
        expect(renderCount).toBeLessThanOrEqual(3);

        handle.stop();
      } finally {
        process.stdout.write = originalWrite;
        process.chdir(origCwd);
      }
    });

    it("follows creation, atomic replacement, and later edits", async () => {
      const target = join(tempDir, ".env");
      const writes: string[] = [];
      const originalWrite = process.stdout.write;
      process.stdout.write = ((chunk: string | Uint8Array) => {
        writes.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;
      let handle: WatchHandle | undefined;
      try {
        handle = watchEnv({ file: target, interval: 20, clear: false, noColor: true });
        expect(writes.join("")).toContain("File not found");
        const output = () => expect.poll(() => writes.join(""), { timeout: 4000 });
        writeFileSync(target, "PORT=3100");
        await output().toContain("3100");
        const replacement = join(tempDir, "replacement");
        writeFileSync(replacement, "PORT=3200");
        renameSync(replacement, target);
        await output().toContain("3200");
        writeFileSync(target, "PORT=3300");
        await output().toContain("3300");
      } finally {
        handle?.stop();
        process.stdout.write = originalWrite;
      }
    });

    it("handles file not found gracefully", () => {
      const origCwd = process.cwd();
      process.chdir(tempDir);

      const originalWrite = process.stdout.write.bind(process.stdout);
      const writes: string[] = [];
      process.stdout.write = ((chunk: string | Uint8Array) => {
        writes.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;

      try {
        const nonexistent = join(tempDir, "nonexistent.env");
        const handle = watchEnv({ file: nonexistent, interval: 50, clear: false, noColor: true });
        const output = writes.join("");
        // Should show "not found" or "Waiting" message, not crash
        expect(output).toMatch(/not found|Waiting|Error/i);
        handle.stop();
      } finally {
        process.stdout.write = originalWrite;
        process.chdir(origCwd);
      }
    });

    it("handles file deletion while watching", async () => {
      const envFile = join(tempDir, ".env");
      writeFileSync(envFile, "PORT=3000\n");

      const origCwd = process.cwd();
      process.chdir(tempDir);

      const originalWrite = process.stdout.write.bind(process.stdout);
      const writes: string[] = [];
      process.stdout.write = ((chunk: string | Uint8Array) => {
        writes.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;

      try {
        const handle = watchEnv({ file: envFile, interval: 50, clear: false, noColor: true });

        // Delete the file
        writes.length = 0;
        rmSync(envFile);

        // Wait for debounce
        await new Promise((resolve) => setTimeout(resolve, 300));

        // Should show some error message, not crash
        writes.join("");
        // It should either say "not found" or just not crash
        // The watcher may or may not fire an event for deletion depending on OS
        // We mainly ensure no exception was thrown
        handle.stop();
      } finally {
        process.stdout.write = originalWrite;
        process.chdir(origCwd);
      }
    });

    it("respects check command mode", async () => {
      const envFile = join(tempDir, ".env");
      writeFileSync(envFile, "PORT=99999\n");

      const origCwd = process.cwd();
      process.chdir(tempDir);

      const originalWrite = process.stdout.write.bind(process.stdout);
      const writes: string[] = [];
      process.stdout.write = ((chunk: string | Uint8Array) => {
        writes.push(String(chunk));
        return true;
      }) as typeof process.stdout.write;

      try {
        const handle = watchEnv({ file: envFile, interval: 50, clear: false, noColor: true, command: "check" });

        const output = writes.join("");
        expect(output).toContain("envpeek check");
        expect(output).toContain("65535");

        handle.stop();
      } finally {
        process.stdout.write = originalWrite;
        process.chdir(origCwd);
      }
    });
  });
});
