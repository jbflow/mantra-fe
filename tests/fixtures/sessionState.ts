import type { DawSessionState } from "../../src/domains/websocket";

/** A consistent Live snapshot with one track ("Drums") holding one device ("Compressor"), both selected. */
export const validSessionState = () => ({
  session_id: "session",
  entities: [
    { id: "t1", type: "track", name: "Drums", parent_id: "session", index: 0 },
    { id: "d1", type: "device", name: "Compressor", parent_id: "t1", index: 0 },
    { id: "s1", type: "scene", name: "Intro", parent_id: "session", index: 0 }
  ],
  visible_track_ids: ["t1"],
  tracks: [{ index: 0, name: "Drums", mute: false, solo: false, arm: false, volume: 0.8, devices: ["Compressor"], clips: [null] }],
  return_tracks: [],
  master: { volume: 0.9 },
  scenes: [{ index: 0, name: "Intro" }],
  selected_track: "Drums",
  selected_device: "Compressor",
  selected_track_id: "t1",
  selected_device_id: "d1",
  tempo: 120,
  time_signature: "4/4",
  is_playing: false,
  record_mode: false,
  loop: false
}) as DawSessionState;
