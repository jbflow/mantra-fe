import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  THEME_INIT_SCRIPT,
  applyThemeClass,
  readStoredTheme,
  resolveStoredTheme,
  toggledTheme,
  writeStoredTheme
} from "@/domains/theme/theme";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value)
  };
}

describe("theme store", () => {
  beforeEach(() => {
    document.documentElement.className = "";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to dark when nothing is stored", () => {
    expect(resolveStoredTheme(null)).toBe("dark");
    expect(readStoredTheme(memoryStorage())).toBe("dark");
  });

  it("reads a stored light choice and treats unknown values as light, as tao-flow-audio does", () => {
    expect(readStoredTheme(memoryStorage({ theme: "light" }))).toBe("light");
    expect(resolveStoredTheme("sepia")).toBe("light");
  });

  it("falls back to dark when storage throws", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(readStoredTheme(broken)).toBe("dark");
    expect(() => writeStoredTheme("light", broken)).not.toThrow();
  });

  it("persists the choice under the theme key", () => {
    const storage = memoryStorage();
    writeStoredTheme("light", storage);
    expect(storage.values.get("theme")).toBe("light");
    expect(readStoredTheme(storage)).toBe("light");
  });

  it("toggles between dark and light", () => {
    expect(toggledTheme("dark")).toBe("light");
    expect(toggledTheme("light")).toBe("dark");
  });

  it("sets the dark class on the html element only for dark", () => {
    applyThemeClass("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    applyThemeClass("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("applies the stored theme before paint from the inline head script", () => {
    vi.stubGlobal("localStorage", memoryStorage());
    new Function(THEME_INIT_SCRIPT)();
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    document.documentElement.className = "";
    vi.stubGlobal("localStorage", memoryStorage({ theme: "light" }));
    new Function(THEME_INIT_SCRIPT)();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
