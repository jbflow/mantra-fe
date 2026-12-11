export type ActivityKind = "sent" | "received" | "error" | "midi";
export type ActivityItem = { id: string; label: string; time: string; kind: ActivityKind };

/** How domain services surface status to the user; implemented by the UI layer. */
export type Report = {
  /** Shows an error. `announced` marks it as already spoken so feedback is not duplicated. */
  error: (message: string, announced?: boolean) => void;
  /** Clears the error; with a message, only if that exact message is the current one. */
  clearError: (onlyIfMessage?: string) => void;
  activity: (label: string, kind: ActivityKind) => void;
  /** Shows an error and records it in the activity feed. */
  fail: (message: string) => void;
};

export const makeActivity = (label: string, kind: ActivityKind): ActivityItem => ({
  id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
  label,
  time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
  kind
});
