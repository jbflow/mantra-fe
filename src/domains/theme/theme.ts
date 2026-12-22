export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "theme";

type ThemeStorage = Pick<Storage, "getItem" | "setItem">;

/** Nothing stored means dark. Any stored value other than "dark" means light, matching tao-flow-audio. */
export function resolveStoredTheme(stored: string | null): Theme {
  return stored === null || stored === "dark" ? "dark" : "light";
}

export function toggledTheme(theme: Theme): Theme {
  return theme === "dark" ? "light" : "dark";
}

export function getLocalStorage(): ThemeStorage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function readStoredTheme(storage: ThemeStorage | undefined = getLocalStorage()): Theme {
  try {
    return resolveStoredTheme(storage?.getItem(THEME_STORAGE_KEY) ?? null);
  } catch {
    return resolveStoredTheme(null);
  }
}

export function writeStoredTheme(theme: Theme, storage: ThemeStorage | undefined = getLocalStorage()): void {
  try {
    storage?.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage can be blocked (private mode, quota). The theme still applies for this visit.
  }
}

export function applyThemeClass(theme: Theme, root: HTMLElement = document.documentElement): void {
  root.classList.toggle("dark", theme === "dark");
}

/**
 * Inline <head> script that sets the `dark` class before first paint. Keep the logic in step with
 * resolveStoredTheme. Storage errors fall back to dark, the default.
 */
export const THEME_INIT_SCRIPT =
  "(function(){var t=null;try{t=localStorage.getItem('theme')}catch(e){}" +
  "if(t===null||t==='dark'){document.documentElement.classList.add('dark')}})();";
