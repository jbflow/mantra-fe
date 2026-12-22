import { describe, expect, it } from "vitest";
import { markTourSeen, shouldShowTour, TOUR_SEEN_STORAGE_KEY } from "@/domains/tour/tourState";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); }
  };
}

const throwingStorage = {
  getItem: () => { throw new Error("blocked"); },
  setItem: () => { throw new Error("blocked"); }
};

describe("first-visit tour", () => {
  it("shows the tour when nothing has been stored", () => {
    expect(shouldShowTour(memoryStorage())).toBe(true);
  });

  it("stops showing the tour once it has been marked seen", () => {
    const storage = memoryStorage();
    markTourSeen(storage);
    expect(storage.getItem(TOUR_SEEN_STORAGE_KEY)).toBe("true");
    expect(shouldShowTour(storage)).toBe(false);
  });

  it("keeps the tour hidden for a stored seen flag from a previous visit", () => {
    expect(shouldShowTour(memoryStorage({ [TOUR_SEEN_STORAGE_KEY]: "true" }))).toBe(false);
  });

  it("falls back to showing the tour when storage is blocked, without throwing", () => {
    expect(shouldShowTour(throwingStorage)).toBe(true);
    expect(() => markTourSeen(throwingStorage)).not.toThrow();
  });

  it("does nothing when no storage is available", () => {
    expect(shouldShowTour(undefined)).toBe(true);
    expect(() => markTourSeen(undefined)).not.toThrow();
  });
});
