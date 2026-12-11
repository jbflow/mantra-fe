import type { ParseResult } from "mantra-engine";
import { LIVE_DISCONNECTED, SNAPSHOT_PENDING, SYNC_FAILED } from "./messages";

export type SessionReadiness = { socketOpen: boolean; hasSession: boolean; snapshotFailed: boolean };
export type Interpretation = { ok: true; result: ParseResult } | { ok: false; message: string };

const MISSING_TRACK_ROLE = /^Unrecognized intent: "(?:create|add|new)\s+(?:(?:a|an)\s+)?(?:(?:midi|audio)\s+)?track"$/i;

const notReadyMessage = ({ socketOpen, hasSession, snapshotFailed }: SessionReadiness) => {
  if (!socketOpen) return LIVE_DISCONNECTED;
  if (hasSession) return null;
  return snapshotFailed ? SYNC_FAILED : SNAPSHOT_PENDING;
};

/** Turns command text into actionable intents, or explains why it cannot be run against the current session. */
export const interpretCommand = (
  engine: { parseText: (text: string) => ParseResult },
  text: string,
  readiness: SessionReadiness,
  parsed?: ParseResult
): Interpretation => {
  if (!text.trim()) return { ok: false, message: "Workflow text action is empty." };
  const unavailable = notReadyMessage(readiness);
  if (unavailable) return { ok: false, message: unavailable };
  try {
    const result = parsed ?? engine.parseText(text);
    if (result.clarifications?.length) return { ok: false, message: result.clarifications.join(" ") };
    if (result.errors?.length) {
      const hint = result.errors.some((issue) => MISSING_TRACK_ROLE.test(issue))
        ? ". Which track role? For example: create MIDI bass track."
        : "";
      return { ok: false, message: `${result.errors.join("; ")}${hint}` };
    }
    if (result.intents.length === 0) return { ok: false, message: "No actionable command recognized." };
    return { ok: true, result };
  } catch (cause) {
    return { ok: false, message: cause instanceof Error ? cause.message : "Unable to interpret command" };
  }
};
