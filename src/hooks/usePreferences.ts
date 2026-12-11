import { useCallback, useEffect, useState } from "react";
import { DEFAULT_PREFERENCES, parsePreferences, PREFERENCES_STORAGE_KEY, type Preferences } from "@/domains/preferences";
import { getStorage } from "@/domains/shared/storage";

/** Preferences persisted to localStorage; `hydrated` is false until the stored values have been applied. */
export const usePreferences = () => {
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const storage = getStorage();
    try {
      setPreferences({ ...DEFAULT_PREFERENCES, ...parsePreferences(storage.getItem(PREFERENCES_STORAGE_KEY)) });
    } catch {
      storage.removeItem(PREFERENCES_STORAGE_KEY);
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated) getStorage().setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
  }, [hydrated, preferences]);

  const update = useCallback((patch: Partial<Preferences>) => {
    setPreferences((current) => ({ ...current, ...patch }));
  }, []);

  return { preferences, hydrated, update };
};
