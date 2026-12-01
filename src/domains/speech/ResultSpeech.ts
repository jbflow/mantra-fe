import type { Intent, TargetRef } from "musical-intent-protocol";

/**
 * Builds short spoken confirmations for command results, the way TLKBCK's ConfirmationParser
 * turned a confirmation message back into something `useSpeechSynthesis` could say aloud.
 */

type ActionPayload = { action: string; target?: TargetRef; [key: string]: unknown };

const ACTION_PHRASES: Record<string, string> = {
  play: "Playing",
  stop: "Stopped",
  record: "Recording",
  toggle_record: "Recording toggled",
  mute: "Muted",
  unmute: "Unmuted",
  solo: "Soloed",
  unsolo: "Unsoloed",
  arm_track: "Armed",
  disarm_track: "Disarmed",
  select_track: "Selected",
  rename_track: "Renamed",
  duplicate_track: "Duplicated",
  remove_track: "Removed",
  create_track: "Created",
  load_device: "Loaded",
  select_device: "Selected device",
  rename_device: "Renamed device",
  delete_device: "Deleted device",
  trigger_scene: "Launched scene",
  trigger_clip: "Launched clip",
  set_tempo: "Tempo set",
  set_time_signature: "Time signature set",
  locate: "Moved playhead",
  metronome_on: "Metronome on",
  metronome_off: "Metronome off",
  loop_on: "Loop on",
  loop_off: "Loop off",
  set_loop: "Loop set",
  undo: "Undone",
  redo: "Redone",
  increase: "Increased",
  decrease: "Decreased",
  set: "Set"
};

const describeTarget = (target?: TargetRef): string => {
  if (!target) return "";
  const name = target.track_name ?? target.role_detail ?? target.role_category ?? target.role;
  return name ? ` ${name}` : "";
};

const errorMessage = (details: unknown): string => {
  if (details && typeof details === "object" && "message" in details) {
    const message = (details as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "Command failed";
};

/** A short phrase to speak for one executed intent's result, or an empty string if nothing should be said. */
export const describeResult = (intent: Intent | undefined, status: "ok" | "error", details: unknown): string => {
  if (status === "error") return errorMessage(details);
  if (!intent) return "Done";
  const payload = intent.intent as ActionPayload;
  const phrase = ACTION_PHRASES[payload.action] ?? payload.action.replace(/_/g, " ");
  return `${phrase}${describeTarget(payload.target)}`;
};
