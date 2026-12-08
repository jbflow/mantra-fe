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
  const track = target.track_name ?? target.role_detail ?? target.role_category ?? target.role;
  if (target.clip_name) return ` ${target.clip_name}${track ? ` on ${track}` : ""}`;
  const name = target.scene_name ?? track;
  return name ? ` ${name}` : "";
};

const errorMessage = (details: unknown): string => {
  if (details && typeof details === "object" && "message" in details) {
    const message = (details as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  if (typeof details === "string" && details.trim()) return details;
  return "Command failed";
};

/** A short phrase to speak for one executed intent's result, or an empty string if nothing should be said. */
export const describeResult = (intent: Intent | undefined, status: "ok" | "error", details: unknown, level: "minimal" | "detailed" = "detailed"): string => {
  if (status === "error") {
    const message = errorMessage(details);
    if (level === "minimal" || !intent) return message;
    const action = intent.intent.action;
    const phrase = ACTION_PHRASES[action] ?? action.replace(/_/g, " ");
    const description = describeResult(intent, "ok", undefined, "detailed");
    const attempt = `${action.replace(/_/g, " ")}${description.slice(phrase.length)}`;
    return `Could not ${attempt}${message === "Command failed" ? "" : `: ${message}`}`;
  }
  if (!intent) return "Done";
  const payload = intent.intent as ActionPayload;
  const phrase = ACTION_PHRASES[payload.action] ?? payload.action.replace(/_/g, " ");
  if (level === "minimal") return phrase;
  if (intent.domain === "parameters") {
    const { target, amount, unit } = intent.intent;
    const parameter = target.parameter_name ? ` ${target.parameter_name}` : " parameter";
    const device = target.device_name ? ` on ${target.device_name}` : "";
    const track = describeTarget(target);
    return `${phrase}${parameter}${device}${track ? ` on${track}` : ""} ${amount}${unit ? ` ${unit}` : ""}`;
  }
  const device = typeof payload.device === "string" ? ` ${payload.device}` :
    typeof payload.device_name === "string" ? ` ${payload.device_name}` : "";
  const namedItem = typeof payload.clip_name === "string" ? ` ${payload.clip_name}` :
    typeof payload.scene_name === "string" ? ` ${payload.scene_name}` : "";
  const target = describeTarget(namedItem && payload.target
    ? { ...payload.target, clip_name: undefined, scene_name: undefined }
    : payload.target);
  const role = !target && typeof payload.role === "string" ? ` ${payload.role} track` : "";
  const tempo = typeof payload.bpm === "number" ? ` to ${payload.bpm} BPM` : "";
  return `${phrase}${device}${namedItem}${(device || namedItem) && target ? ` on${target}` : target}${role}${tempo}`;
};
