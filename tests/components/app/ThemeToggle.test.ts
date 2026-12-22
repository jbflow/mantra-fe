import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ThemeToggle from "@/components/app/ThemeToggle";

describe("ThemeToggle", () => {
  let container: HTMLDivElement;
  let root: Root;
  let values: Map<string, string>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    values = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value)
    });
    document.documentElement.className = "dark";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const button = () => container.querySelector<HTMLButtonElement>("button.theme-toggle")!;

  it("names the action it will perform and rotates 180 degrees per click", async () => {
    await act(async () => root.render(createElement(ThemeToggle)));
    expect(button().getAttribute("aria-label")).toBe("Switch to light theme");

    await act(async () => button().click());
    expect(button().getAttribute("aria-label")).toBe("Switch to dark theme");
    expect(button().style.transform).toBe("rotate(180deg)");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(values.get("theme")).toBe("light");

    await act(async () => button().click());
    expect(button().getAttribute("aria-label")).toBe("Switch to light theme");
    expect(button().style.transform).toBe("rotate(360deg)");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(values.get("theme")).toBe("dark");
  });

  it("starts from the stored light choice after mount", async () => {
    values.set("theme", "light");
    await act(async () => root.render(createElement(ThemeToggle)));
    expect(button().getAttribute("aria-label")).toBe("Switch to dark theme");
  });
});
