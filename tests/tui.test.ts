import { describe, it, expect } from "vitest";
import {
  createInitialState,
  getFilteredItems,
  clampSelection,
  interpretKey,
  applyAction,
  renderTui,
  type TuiState,
  type RenderContext,
} from "../src/tui.js";
import type { EnvEntry } from "../src/types.js";

function makeEntry(
  key: string,
  value: string,
  sensitive = false,
  line = 1,
): EnvEntry {
  return {
    key,
    value,
    rawValue: value,
    sensitive,
    empty: value === "",
    line,
  };
}

const SAMPLE_ENTRIES: EnvEntry[] = [
  makeEntry("DATABASE_URL", "postgres://user:pass@localhost:5432/mydb", true, 1),
  makeEntry("PORT", "3000", false, 2),
  makeEntry("API_KEY", "sk-abcdef123456789", true, 3),
  makeEntry("NODE_ENV", "development", false, 4),
  makeEntry("DEBUG", "true", false, 5),
];

function makeCtx(state: TuiState, overrides?: Partial<RenderContext>): RenderContext {
  return {
    state,
    filePath: ".env",
    useColor: false,
    termWidth: 80,
    termHeight: 24,
    ...overrides,
  };
}

describe("tui", () => {
  describe("createInitialState", () => {
    it("creates state with defaults", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(state.items).toBe(SAMPLE_ENTRIES);
      expect(state.selectedIndex).toBe(0);
      expect(state.filterText).toBe("");
      expect(state.isFiltering).toBe(false);
      expect(state.showSecrets).toBe(false);
      expect(state.revealedKeys.size).toBe(0);
      expect(state.showHelp).toBe(false);
    });

    it("respects show option", () => {
      const state = createInitialState(SAMPLE_ENTRIES, true);
      expect(state.showSecrets).toBe(true);
    });
  });

  describe("getFilteredItems", () => {
    it("returns all items when filter is empty", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(getFilteredItems(state)).toHaveLength(5);
    });

    it("filters by key substring", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.filterText = "API";
      const filtered = getFilteredItems(state);
      expect(filtered).toHaveLength(1);
      expect(filtered[0].key).toBe("API_KEY");
    });

    it("filters case-insensitively", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.filterText = "port";
      const filtered = getFilteredItems(state);
      expect(filtered).toHaveLength(1);
      expect(filtered[0].key).toBe("PORT");
    });

    it("returns empty when no matches", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.filterText = "NONEXISTENT";
      expect(getFilteredItems(state)).toHaveLength(0);
    });
  });

  describe("clampSelection", () => {
    it("clamps to 0 when list is empty", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.selectedIndex = 5;
      clampSelection(state, []);
      expect(state.selectedIndex).toBe(0);
    });

    it("clamps to last index when too high", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.selectedIndex = 100;
      clampSelection(state, SAMPLE_ENTRIES);
      expect(state.selectedIndex).toBe(4);
    });

    it("clamps to 0 when negative", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.selectedIndex = -5;
      clampSelection(state, SAMPLE_ENTRIES);
      expect(state.selectedIndex).toBe(0);
    });

    it("does nothing when in range", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.selectedIndex = 2;
      clampSelection(state, SAMPLE_ENTRIES);
      expect(state.selectedIndex).toBe(2);
    });
  });

  describe("interpretKey", () => {
    it("returns quit for Ctrl+C", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(interpretKey({ ctrl: true, name: "c" }, state)).toEqual({ type: "quit" });
    });

    it("returns moveUp for up arrow or k", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(interpretKey({ name: "up" }, state)).toEqual({ type: "moveUp" });
      expect(interpretKey({ name: "k", sequence: "k" }, state)).toEqual({ type: "moveUp" });
    });

    it("returns moveDown for down arrow or j", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(interpretKey({ name: "down" }, state)).toEqual({ type: "moveDown" });
      expect(interpretKey({ name: "j", sequence: "j" }, state)).toEqual({ type: "moveDown" });
    });

    it("returns toggleReveal for enter", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(interpretKey({ name: "return" }, state)).toEqual({ type: "toggleReveal" });
    });

    it("returns enterFilter for /", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(interpretKey({ sequence: "/" }, state)).toEqual({ type: "enterFilter" });
    });

    it("returns quit for q", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(interpretKey({ sequence: "q" }, state)).toEqual({ type: "quit" });
      expect(interpretKey({ sequence: "Q" }, state)).toEqual({ type: "quit" });
    });

    it("returns toggleShowAll for s", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(interpretKey({ sequence: "s" }, state)).toEqual({ type: "toggleShowAll" });
    });

    it("returns toggleHelp for ?", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(interpretKey({ sequence: "?" }, state)).toEqual({ type: "toggleHelp" });
    });

    it("returns quit for escape in normal mode", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(interpretKey({ name: "escape" }, state)).toEqual({ type: "quit" });
    });

    it("returns exitFilter for escape in filter mode", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.isFiltering = true;
      expect(interpretKey({ name: "escape" }, state)).toEqual({ type: "exitFilter" });
    });

    it("returns filterChar when typing in filter mode", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.isFiltering = true;
      expect(interpretKey({ sequence: "a", name: "a" }, state)).toEqual({ type: "filterChar", char: "a" });
    });

    it("returns filterBackspace for backspace in filter mode", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.isFiltering = true;
      expect(interpretKey({ name: "backspace" }, state)).toEqual({ type: "filterBackspace" });
    });

    it("returns none for unknown key", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(interpretKey({ sequence: "x", name: "x" }, state)).toEqual({ type: "none" });
    });
  });

  describe("applyAction", () => {
    it("moves selection up", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.selectedIndex = 2;
      applyAction(state, { type: "moveUp" });
      expect(state.selectedIndex).toBe(1);
    });

    it("does not move above 0", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.selectedIndex = 0;
      applyAction(state, { type: "moveUp" });
      expect(state.selectedIndex).toBe(0);
    });

    it("moves selection down", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.selectedIndex = 0;
      applyAction(state, { type: "moveDown" });
      expect(state.selectedIndex).toBe(1);
    });

    it("does not move past last item", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.selectedIndex = 4;
      applyAction(state, { type: "moveDown" });
      expect(state.selectedIndex).toBe(4);
    });

    it("toggles reveal for selected item", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.selectedIndex = 0;
      expect(state.revealedKeys.has("DATABASE_URL")).toBe(false);
      applyAction(state, { type: "toggleReveal" });
      expect(state.revealedKeys.has("DATABASE_URL")).toBe(true);
      applyAction(state, { type: "toggleReveal" });
      expect(state.revealedKeys.has("DATABASE_URL")).toBe(false);
    });

    it("enters and exits filter mode", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      applyAction(state, { type: "enterFilter" });
      expect(state.isFiltering).toBe(true);
      expect(state.showHelp).toBe(false);
      applyAction(state, { type: "exitFilter" });
      expect(state.isFiltering).toBe(false);
    });

    it("returns true (quit signal) for quit action", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      const result = applyAction(state, { type: "quit" });
      expect(result).toBe(true);
    });

    it("toggles showSecrets", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(state.showSecrets).toBe(false);
      applyAction(state, { type: "toggleShowAll" });
      expect(state.showSecrets).toBe(true);
      applyAction(state, { type: "toggleShowAll" });
      expect(state.showSecrets).toBe(false);
    });

    it("toggles help", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      expect(state.showHelp).toBe(false);
      applyAction(state, { type: "toggleHelp" });
      expect(state.showHelp).toBe(true);
      applyAction(state, { type: "toggleHelp" });
      expect(state.showHelp).toBe(false);
    });

    it("appends characters in filter mode", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.isFiltering = true;
      applyAction(state, { type: "filterChar", char: "a" });
      applyAction(state, { type: "filterChar", char: "p" });
      applyAction(state, { type: "filterChar", char: "i" });
      expect(state.filterText).toBe("api");
    });

    it("removes last character on backspace", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.filterText = "API";
      state.isFiltering = true;
      applyAction(state, { type: "filterBackspace" });
      expect(state.filterText).toBe("AP");
    });

    it("backspace on empty filter does not throw", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.filterText = "";
      state.isFiltering = true;
      applyAction(state, { type: "filterBackspace" });
      expect(state.filterText).toBe("");
    });

    it("resets selection when filter changes", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.selectedIndex = 3;
      state.isFiltering = true;
      applyAction(state, { type: "filterChar", char: "x" });
      expect(state.selectedIndex).toBe(0);
    });
  });

  describe("renderTui", () => {
    it("renders a string containing the file name", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      const output = renderTui(makeCtx(state));
      expect(output).toContain(".env");
    });

    it("renders all entry keys", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      const output = renderTui(makeCtx(state));
      expect(output).toContain("DATABASE_URL");
      expect(output).toContain("PORT");
      expect(output).toContain("API_KEY");
      expect(output).toContain("NODE_ENV");
      expect(output).toContain("DEBUG");
    });

    it("masks sensitive values by default", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      const output = renderTui(makeCtx(state));
      expect(output).not.toContain("postgres://user:pass@localhost:5432/mydb");
      expect(output).toContain("•");
    });

    it("reveals values when showSecrets is true", () => {
      const state = createInitialState(SAMPLE_ENTRIES, true);
      const output = renderTui(makeCtx(state));
      expect(output).toContain("postgres://user:pass@localhost:5432/mydb");
    });

    it("reveals values for individually revealed keys", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.revealedKeys.add("DATABASE_URL");
      const output = renderTui(makeCtx(state));
      expect(output).toContain("postgres://user:pass@localhost:5432/mydb");
      // API_KEY should still be masked
      expect(output).not.toContain("sk-abcdef123456789");
    });

    it("shows selection indicator", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      const output = renderTui(makeCtx(state));
      // First item should be selected
      expect(output).toContain(">");
    });

    it("applies filter text", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.filterText = "PORT";
      const output = renderTui(makeCtx(state));
      expect(output).toContain("PORT");
      expect(output).toContain("Filter: PORT");
      // Other items should not be visible in list area
      expect(output).not.toContain("DATABASE_URL");
    });

    it("shows help overlay", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.showHelp = true;
      const output = renderTui(makeCtx(state));
      expect(output).toContain("Keyboard shortcuts");
      expect(output).toContain("navigate");
    });

    it("shows warning when secrets are revealed", () => {
      const state = createInitialState(SAMPLE_ENTRIES, true);
      const output = renderTui(makeCtx(state));
      expect(output).toContain("REVEALED");
    });

    it("shows empty state for no entries", () => {
      const state = createInitialState([]);
      const output = renderTui(makeCtx(state));
      expect(output).toContain("no variables");
    });

    it("shows no matches when filter excludes all", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      state.filterText = "ZZZZZ";
      const output = renderTui(makeCtx(state));
      expect(output).toContain("no matches");
    });

    it("uses ANSI codes when color is enabled", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      const output = renderTui(makeCtx(state, { useColor: true }));
      expect(output).toContain("\x1b[");
    });

    it("has no ANSI codes when color is disabled", () => {
      const state = createInitialState(SAMPLE_ENTRIES);
      const output = renderTui(makeCtx(state, { useColor: false }));
      expect(output).not.toContain("\x1b[");
    });

    it("shows empty value indicator", () => {
      const entries = [makeEntry("EMPTY_VAR", "", false, 1)];
      const state = createInitialState(entries);
      const output = renderTui(makeCtx(state));
      expect(output).toContain("<empty>");
    });
  });
});
