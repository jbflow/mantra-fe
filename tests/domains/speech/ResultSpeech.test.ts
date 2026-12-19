import type { Intent } from "musical-intent-protocol";
import { describe, expect, it } from "vitest";
import { describeResult } from "@/domains/speech/ResultSpeech";

describe("describeResult", () => {
  it("describes a track action with its target name", () => {
    const intent: Intent = { domain: "structure", intent: { action: "mute", target: { role: "bass" } } };
    expect(describeResult(intent, "ok", undefined)).toBe("Muted bass");
  });

  it("describes a transport action with no target", () => {
    const intent: Intent = { domain: "transport", intent: { action: "play" } };
    expect(describeResult(intent, "ok", undefined)).toBe("Playing");
  });

  it("prefers the track_name over a role when both are present", () => {
    const intent: Intent = {
      domain: "structure",
      intent: { action: "select_track", target: { role: "bass", track_name: "Low End" } }
    };
    expect(describeResult(intent, "ok", undefined)).toBe("Selected Low End");
  });

  it("includes the clip and track in detailed feedback", () => {
    const intent: Intent = {
      domain: "performance",
      intent: { action: "trigger_clip", target: { track_name: "Drums" }, clip_name: "Verse" }
    };
    expect(describeResult(intent, "ok", undefined, "detailed")).toBe("Launched clip Verse on Drums");
    expect(describeResult(intent, "ok", undefined, "minimal")).toBe("Launched clip");
  });

  it("falls back to a readable version of an unmapped action", () => {
    const intent: Intent = { domain: "time_point", intent: { action: "set_series", series: [60, 62] } };
    expect(describeResult(intent, "ok", undefined)).toBe("set series");
  });

  it("speaks the error message on failure", () => {
    const intent: Intent = { domain: "structure", intent: { action: "mute", target: { role: "bass" } } };
    expect(describeResult(intent, "error", { message: "Target track not found" }, "minimal")).toBe("Target track not found");
  });

  it("falls back to a generic message when an error has no details", () => {
    const intent: Intent = { domain: "transport", intent: { action: "play" } };
    expect(describeResult(intent, "error", undefined, "minimal")).toBe("Command failed");
  });

  it("says Done when no matching intent was recorded for the result", () => {
    expect(describeResult(undefined, "ok", undefined)).toBe("Done");
  });
});
