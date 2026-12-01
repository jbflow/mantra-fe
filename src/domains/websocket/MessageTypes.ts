import type { Intent, Source } from "musical-intent-protocol";

export type DawRequest =
  | { type: "intent"; payload: Intent | Intent[]; source?: Source }
  | { type: "ping" };

/** A track as reported in a `state` snapshot. */
export type DawTrackState = {
  index: number;
  name: string;
  mute: boolean;
  solo: boolean;
  arm: boolean;
  volume: number;
  devices: string[];
  clips: Array<string | null>;
};

/** A snapshot of the current Ableton session, pushed on connect and after every executed batch. */
export type DawSessionState = {
  tracks: DawTrackState[];
  return_tracks: Array<{ index: number; name: string }>;
  master: { volume: number };
  scenes: Array<{ index: number; name: string }>;
  selected_track: string | null;
  selected_device: string | null;
  tempo: number;
  time_signature: string;
  is_playing: boolean;
  record_mode: boolean;
  loop: boolean;
};

export type DawMessage =
  | { type: "ack"; ids: string[]; status: "accepted" }
  | { type: "result"; id: string; status: "ok" | "error"; details?: unknown }
  | { type: "error"; code: "BAD_REQUEST" | "INTERNAL_ERROR"; message: string }
  | { type: "state"; state: DawSessionState }
  | { type: "pong" };
