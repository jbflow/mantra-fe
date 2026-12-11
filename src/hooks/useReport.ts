import { useCallback, useMemo, useState } from "react";
import { makeActivity, type ActivityItem, type Report } from "@/domains/activity";

const MAX_ACTIVITY = 8;

export type ErrorState = { message: string | null; announced: boolean };

/** Owns the visible error and activity feed, and exposes a stable `Report` for domain services. */
export const useReport = () => {
  const [errorState, setErrorState] = useState<ErrorState>({ message: null, announced: false });
  const [activity, setActivity] = useState<ActivityItem[]>([]);

  const addActivity = useCallback((label: string, kind: ActivityItem["kind"]) => {
    setActivity((items) => [makeActivity(label, kind), ...items].slice(0, MAX_ACTIVITY));
  }, []);

  const report = useMemo<Report>(() => ({
    error: (message, announced = false) => setErrorState({ message, announced }),
    clearError: (onlyIfMessage) => setErrorState((current) =>
      onlyIfMessage !== undefined && current.message !== onlyIfMessage ? current : { message: null, announced: false }),
    activity: addActivity,
    fail: (message) => {
      setErrorState({ message, announced: false });
      addActivity(message, "error");
    }
  }), [addActivity]);

  return { report, errorState, error: errorState.message, activity };
};
