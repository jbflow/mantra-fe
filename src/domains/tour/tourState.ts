export const TOUR_SEEN_STORAGE_KEY = "mantra-tour-seen";

type TourStorage = Pick<Storage, "getItem" | "setItem">;

export function getTourStorage(): TourStorage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The tour is shown until a dismissal or completion is stored. Blocked storage means it shows each visit. */
export function shouldShowTour(storage: TourStorage | undefined = getTourStorage()): boolean {
  try {
    return storage?.getItem(TOUR_SEEN_STORAGE_KEY) !== "true";
  } catch {
    return true;
  }
}

export function markTourSeen(storage: TourStorage | undefined = getTourStorage()): void {
  try {
    storage?.setItem(TOUR_SEEN_STORAGE_KEY, "true");
  } catch {
    // Storage can be blocked. The tour is then hidden for the rest of this visit only.
  }
}
