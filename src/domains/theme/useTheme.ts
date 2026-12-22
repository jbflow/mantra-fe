import { useCallback, useEffect, useState } from "react";
import { applyThemeClass, readStoredTheme, toggledTheme, writeStoredTheme, type Theme } from "./theme";

/**
 * The first render uses the dark default to match the server output. The stored theme is read after mount.
 * The inline head script has already set the `dark` class, so the page never flashes the wrong theme.
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>("dark");

  useEffect(() => {
    setThemeState(readStoredTheme());
  }, []);

  const setTheme = useCallback((next: Theme) => {
    writeStoredTheme(next);
    applyThemeClass(next);
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => setTheme(toggledTheme(theme)), [setTheme, theme]);

  return { theme, toggleTheme };
}
