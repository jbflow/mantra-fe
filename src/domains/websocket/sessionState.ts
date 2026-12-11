import type { DawSessionState } from "./MessageTypes";

/** Structural and referential validation of a `state` snapshot from the DAW. */
export const isSessionState = (value: unknown): value is DawSessionState => {
  if (!value || typeof value !== "object") return false;
  const state = value as Record<string, unknown>;
  if (!(typeof state.session_id === "string" && state.session_id.length > 0 && Array.isArray(state.entities) &&
    state.entities.every((entity: unknown) => {
      if (!entity || typeof entity !== "object") return false;
      const item = entity as Record<string, unknown>;
      return typeof item.id === "string" && typeof item.type === "string" &&
        typeof item.name === "string" && typeof item.parent_id === "string" && typeof item.index === "number";
    }) &&
    Array.isArray(state.visible_track_ids) &&
    state.visible_track_ids.every((id: unknown) => typeof id === "string") &&
    Array.isArray(state.tracks) && state.tracks.every((track: unknown) => {
      if (!track || typeof track !== "object") return false;
      const item = track as Record<string, unknown>;
      return typeof item.name === "string" && typeof item.index === "number" &&
        typeof item.mute === "boolean" && typeof item.solo === "boolean" && typeof item.arm === "boolean" &&
        (item.volume === null || typeof item.volume === "number" || typeof item.volume === "string") &&
        Array.isArray(item.devices) && item.devices.every((device: unknown) => typeof device === "string") &&
        Array.isArray(item.clips) && item.clips.every((clip: unknown) => clip === null || typeof clip === "string");
    }) &&
    Array.isArray(state.scenes) && state.scenes.every((scene: unknown) => {
      if (!scene || typeof scene !== "object") return false;
      const item = scene as Record<string, unknown>;
      return typeof item.index === "number" && typeof item.name === "string";
    }) && Array.isArray(state.return_tracks) &&
    !!state.master && typeof state.master === "object" &&
    typeof state.tempo === "number" && typeof state.time_signature === "string" &&
    typeof state.is_playing === "boolean" && typeof state.record_mode === "boolean" &&
    typeof state.loop === "boolean" &&
    (state.selected_track === null || typeof state.selected_track === "string") &&
    (state.selected_device === null || typeof state.selected_device === "string"))) return false;
  const entities = state.entities as DawSessionState["entities"];
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  if (!(state.visible_track_ids as string[]).every((id) =>
    byId.get(id)?.type === "track")) return false;
  const selected = (id: unknown, name: unknown, type: string) => {
    if (id === null && name === null) return true;
    if (typeof id !== "string" || typeof name !== "string") return false;
    const entity = byId.get(id);
    return entity?.type === type && entity.name === name;
  };
  if (!selected(state.selected_track_id, state.selected_track, "track") ||
    !selected(state.selected_device_id, state.selected_device, "device")) return false;
  for (const [id, type] of [[state.selected_scene_id, "scene"], [state.selected_clip_id, "clip"]] as const) {
    if (id !== undefined && id !== null && (typeof id !== "string" || byId.get(id)?.type !== type)) return false;
  }
  if (state.selected_clip_slot_id !== undefined && state.selected_clip_slot_id !== null &&
      (typeof state.selected_clip_slot_id !== "string" ||
       byId.get(state.selected_clip_slot_id)?.type !== "clip_slot")) return false;
  if (state.selected_device_id === null) return true;
  let parent = typeof state.selected_device_id === "string" ? byId.get(state.selected_device_id)?.parent_id : undefined;
  const visited = new Set<string>();
  while (parent && parent !== state.selected_track_id && parent !== state.session_id) {
    if (visited.has(parent)) return false;
    visited.add(parent);
    parent = byId.get(parent)?.parent_id;
  }
  return parent === state.selected_track_id && typeof parent === "string";
};
