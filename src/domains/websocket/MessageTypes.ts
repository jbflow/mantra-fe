import type { Envelope, Intent, Source } from "musical-intent-protocol";

export type DawRequest =
  | { type: "intent"; payload: Intent | Intent[] | Envelope | Envelope[]; source?: Source }
  | { type: "ping" }
  | { type: "phone_setup" | "phone_pair" };

export type PhoneSetupDetails = {
  host: string;
  port: number;
  certificate_path: string;
  qr_path: string;
  fingerprint: string;
  qr_png: string;
};

/** A track as reported in a `state` snapshot. */
export type DawTrackState = {
  index: number;
  name: string;
  mute: boolean;
  solo: boolean;
  arm: boolean;
  volume: number | string | null;
  devices: string[];
  clips: Array<string | null>;
};

export type DawEntity = {
  id: string;
  type: "track" | "device" | "chain" | "parameter" | "clip_slot" | "clip" | "scene" | "cue_point" | "take_lane" | "browser_item";
  name: string;
  parent_id: string;
  index: number;
  kind?: string;
  location?: "session" | "arrangement";
  scene_id?: string | null;
  has_clip?: boolean;
  group_id?: string | null;
  is_group?: boolean;
  is_playing?: boolean;
  is_triggered?: boolean;
  time?: number | string;
  uri?: string;
  is_folder?: boolean;
  is_loadable?: boolean;
  is_device?: boolean;
  value?: number | string;
  display_value?: number | string | null;
  is_quantized?: boolean;
  selected_note_ids?: string[];
};

/** A complete snapshot, refreshed on connection and when Live changes. */
export type DawSessionState = {
  session_id: string;
  entities: DawEntity[];
  visible_track_ids: string[];
  tracks: DawTrackState[];
  return_tracks: Array<{ index: number; name: string }>;
  master: { volume: number | string | null };
  scenes: Array<{ index: number; name: string }>;
  selected_track: string | null;
  selected_device: string | null;
  selected_track_id: string | null;
  selected_device_id: string | null;
  selected_scene_id?: string | null;
  selected_clip_slot_id?: string | null;
  selected_clip_id?: string | null;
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
  | { type: "state"; state: DawSessionState | null }
  | ({ type: "phone_setup_result"; ok: true } & PhoneSetupDetails)
  | { type: "phone_pair_result"; ok: true; code: string }
  | { type: "phone_setup_result" | "phone_pair_result"; ok: false; error: string }
  | { type: "pong" };
