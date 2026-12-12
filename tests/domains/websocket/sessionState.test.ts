import { describe, expect, it } from "vitest";
import { validSessionState } from "../../../tests/fixtures/sessionState";
import { isSessionState } from "@/domains/websocket/sessionState";

const validState = () => validSessionState();

describe("isSessionState", () => {
  it("accepts a consistent snapshot", () => {
    expect(isSessionState(validState())).toBe(true);
  });

  it("accepts a snapshot without a selection", () => {
    expect(isSessionState({
      ...validState(),
      selected_track: null,
      selected_track_id: null,
      selected_device: null,
      selected_device_id: null
    })).toBe(true);
  });

  it.each([null, "state", 1, {}, { ...validState(), session_id: "" }])("rejects non-snapshots (%#)", (value) => {
    expect(isSessionState(value)).toBe(false);
  });

  it("rejects malformed tracks", () => {
    const state = validState();
    state.tracks[0].mute = "no" as unknown as boolean;
    expect(isSessionState(state)).toBe(false);
  });

  it("rejects visible tracks that are not track entities", () => {
    expect(isSessionState({ ...validState(), visible_track_ids: ["d1"] })).toBe(false);
  });

  it("rejects a selected track whose id and name disagree", () => {
    expect(isSessionState({ ...validState(), selected_track: "Bass" })).toBe(false);
  });

  it("rejects a selected scene that is not a scene entity", () => {
    expect(isSessionState({ ...validState(), selected_scene_id: "t1" })).toBe(false);
  });

  it("rejects a selected device that is not owned by the selected track", () => {
    const state = validState();
    state.entities.push({ id: "t2", type: "track", name: "Bass", parent_id: "session", index: 1 });
    state.entities[1].parent_id = "t2";
    expect(isSessionState(state)).toBe(false);
  });

  it("rejects cyclic device ancestry", () => {
    const state = validState();
    state.entities.push({ id: "d2", type: "device", name: "Chain", parent_id: "d3", index: 1 });
    state.entities.push({ id: "d3", type: "device", name: "Loop", parent_id: "d2", index: 2 });
    state.entities[1].parent_id = "d2";
    expect(isSessionState(state)).toBe(false);
  });
});
