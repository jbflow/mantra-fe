import { describe, expect, it, vi } from "vitest";
import type { ParseResult } from "mantra-engine";
import { interpretCommand } from "@/domains/session/interpretCommand";

const ready = { socketOpen: true, hasSession: true, snapshotFailed: false };
const play: ParseResult = { intents: [{ domain: "transport", intent: { action: "play" } }] };
const engineReturning = (result: ParseResult) => ({ parseText: vi.fn(() => result) });

describe("interpretCommand", () => {
  it("returns the engine result for a ready session", () => {
    const engine = engineReturning(play);
    expect(interpretCommand(engine, "play", ready)).toEqual({ ok: true, result: play });
    expect(engine.parseText).toHaveBeenCalledWith("play");
  });

  it("uses an already parsed result without calling the engine", () => {
    const engine = engineReturning({ intents: [] });
    expect(interpretCommand(engine, "play", ready, play)).toEqual({ ok: true, result: play });
    expect(engine.parseText).not.toHaveBeenCalled();
  });

  it("rejects empty text", () => {
    expect(interpretCommand(engineReturning(play), "  ", ready))
      .toEqual({ ok: false, message: "Workflow text action is empty." });
  });

  it.each([
    [{ socketOpen: false, hasSession: false, snapshotFailed: false }, "Ableton Live is disconnected. Connect and retry the command."],
    [{ socketOpen: true, hasSession: false, snapshotFailed: true }, "Unable to synchronize Ableton session state."],
    [{ socketOpen: true, hasSession: false, snapshotFailed: false }, "Waiting for a fresh Ableton session snapshot. Please retry the command."]
  ])("explains why a session is not ready (%#)", (readiness, message) => {
    const engine = engineReturning(play);
    expect(interpretCommand(engine, "play", readiness)).toEqual({ ok: false, message });
    expect(engine.parseText).not.toHaveBeenCalled();
  });

  it("joins clarifications and errors, hinting when a track role is missing", () => {
    expect(interpretCommand(engineReturning({ intents: [], clarifications: ["Which track?", "Which device?"] }), "mute", ready))
      .toEqual({ ok: false, message: "Which track? Which device?" });
    expect(interpretCommand(engineReturning({ intents: [], errors: ['Unrecognized intent: "create track"'] }), "create track", ready))
      .toEqual({ ok: false, message: 'Unrecognized intent: "create track". Which track role? For example: create MIDI bass track.' });
    expect(interpretCommand(engineReturning({ intents: [], errors: ["a", "b"] }), "x", ready))
      .toEqual({ ok: false, message: "a; b" });
  });

  it("rejects results without intents and converts engine exceptions", () => {
    expect(interpretCommand(engineReturning({ intents: [] }), "x", ready))
      .toEqual({ ok: false, message: "No actionable command recognized." });
    const throwing = { parseText: () => { throw new Error("boom"); } };
    expect(interpretCommand(throwing, "x", ready)).toEqual({ ok: false, message: "boom" });
    const nonError = { parseText: () => { throw "bad"; } };
    expect(interpretCommand(nonError, "x", ready)).toEqual({ ok: false, message: "Unable to interpret command" });
  });
});
