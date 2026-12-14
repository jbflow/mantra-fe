import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecognitionInput } from "mantra-engine";
import { createAppControllerHarness } from "./testSupport/appControllerHarness";
import { emptyState, MockWebSocket, resetAppControllerMocks, speech, tts, wake, whisper } from "./testSupport/appControllerMocks";

vi.mock("@/domains/speech/RecognitionService", () => ({
  RecognitionService: class {
    on(event: string, handler: (input: RecognitionInput | { state: "ready" | "listening" | "error" } | Error) => void) {
      if (event === "final") speech.final = handler;
      if (event === "status") speech.status = handler;
      if (event === "error") speech.error = handler;
    }
    off() {}
    initialize() { return speech.initialize(); }
    start(options?: { initialSilenceTimeoutMs?: number }) { return speech.start(options); }
    stop() {}
    dispose() { speech.dispose(); }
  },
}));

vi.mock("@/domains/speech/WakeWordDetector", () => ({
  WakeWordDetector: class {
    static waitForPendingStartup() { return Promise.resolve(); }
    start = vi.fn();
    stop = vi.fn();
    wake?: () => void;
    error?: (error: Error) => void;
    constructor() { wake.instances.push(this); }
    on(event: string, handler: () => void) {
      if (event === "wake") this.wake = handler;
      if (event === "error") this.error = handler;
    }
    off(event: string) {
      if (event === "wake") this.wake = undefined;
      if (event === "error") this.error = undefined;
    }
  },
}));

vi.mock("@/domains/speech/WhisperRecognitionService", () => ({
  WhisperRecognitionService: class {
    on(event: string, handler: typeof whisper.status) {
      if (event === "status") whisper.status = handler;
    }
    off() {}
    initialize() { return whisper.initialize(); }
    dispose() { whisper.dispose(); }
  },
}));

vi.mock("@/domains/speech/TtsService", () => ({
  TtsService: class {
    get supported() { return tts.supported; }
    on() {}
    off() {}
    speak(text: string) { tts.speak(text); }
    cancel() { tts.cancel(); }
  },
}));

describe("AppController - command processing", () => {
  let container: HTMLDivElement;
  let root: Root;
  const { mount, say, typeCommand } =
    createAppControllerHarness(() => container, () => root);

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("WebSocket", MockWebSocket);
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    });
    resetAppControllerMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("passes ordered v0.3 intents through and displays execution details", async () => {
    await mount();
    const socket = await say("create midi bass track and add a reverb to drums");
    expect(socket?.url).toBe("ws://localhost:39031");
    expect(JSON.parse(socket!.send.mock.calls[0][0])).toEqual({
      type: "intent",
      source: "ui",
      payload: [
        { domain: "structure", intent: { action: "create_track", role: "bass", type: "midi" } },
        { domain: "structure", intent: { action: "load_device", target: { role: "drums" }, device: "reverb", kind: "effect" } },
      ],
    });

    await act(async () => {
      socket!.receive({ type: "ack", ids: ["one", "two"], status: "accepted" });
      socket!.receive({ type: "result", id: "one", status: "ok", details: { track_name: "Bass" } });
      socket!.receive({ type: "result", id: "two", status: "error", details: { message: "Device not found" } });
    });
    expect(container.textContent).toContain("Accepted 2 actions");
    expect(container.textContent).toContain('"track_name":"Bass"');
    expect(container.querySelector('.error-banner')?.textContent).toContain("Device not found");
    await act(async () => socket!.receive({ type: "error", code: "BAD_REQUEST", message: "Missing payload" }));
    expect(container.querySelector('.error-banner')?.textContent).toContain("BAD_REQUEST: Missing payload");
  });

  it("does not start another capture while a completed command is being processed", async () => {
    await mount();
    const button = container.querySelector<HTMLButtonElement>(".speak-button")!;
    await act(async () => button.click());
    expect(speech.start).toHaveBeenCalledOnce();
    await act(async () => speech.final?.({ provider: "web-speech", segments: [{ transcript: "play" }] }));
    expect(button.disabled).toBe(true);
    await act(async () => button.click());
    expect(speech.start).toHaveBeenCalledOnce();
    const socket = MockWebSocket.instances.at(-1)!;
    await act(async () => socket.open());
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(speech.start).toHaveBeenCalledTimes(2);
  });

  it("passes parameters and resolved pronouns through without rewriting them", async () => {
    await mount();
    const socket = await say("increase attack on Compressor on the bass track by 5 ms and mute bass then solo it");
    expect(JSON.parse(socket!.send.mock.calls[0][0]).payload).toEqual([
      { domain: "parameters", intent: { action: "increase", target: { role: "bass", device_name: "Compressor", parameter_name: "attack" }, amount: 5, unit: "ms" } },
      { domain: "structure", intent: { action: "mute", target: { role: "bass" } } },
      { domain: "structure", intent: { action: "solo", target: { role: "bass" } } },
    ]);
  });

  it("sends device management through typed MIP intents", async () => {
    await mount();
    const socket = await typeCommand("select device Compressor on bass");
    expect(JSON.parse(socket!.send.mock.calls[0][0]).payload).toEqual([
      { domain: "structure", intent: { action: "select_device", target: { role: "bass" }, device_name: "Compressor" } },
    ]);
  });

  it("uses the current Ableton session to resolve named tracks and selected-device parameters", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => socket!.receive({
      type: "state",
      state: {
        tracks: [
          {
            index: 0,
            name: "808 Drums",
            mute: false,
            solo: false,
            arm: false,
            volume: 0,
            devices: ["Glue Compressor"],
            clips: [],
          },
        ],
        return_tracks: [],
        master: { volume: 0 },
        scenes: [],
        selected_track: "808 Drums",
        selected_device: "Glue Compressor",
        tempo: 120,
        time_signature: "4/4",
        is_playing: false,
        record_mode: false,
        loop: false,
      },
    }));

    await typeCommand("mute 808 Drumz and increase attack by 5 milliseconds");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload).toEqual([
      { domain: "structure", intent: { action: "mute", target: { track_name: "808 Drums" } } },
      {
        domain: "parameters",
        intent: {
          action: "increase",
          target: {
            track_name: "808 Drums",
            device_name: "Glue Compressor",
            parameter_name: "attack",
          },
          amount: 5,
          unit: "ms",
        },
      },
    ]);
  });

  it("passes speech alternatives to the engine with the current Live snapshot", async () => {
    await mount();
    const socket = await say("play");
    const track = { index: 0, name: "Bass", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] };
    await act(async () => socket!.receive({
      type: "state",
      state: { ...emptyState, tracks: [track], selected_track: "Bass", selected_track_id: "bass",
        entities: [{ id: "bass", type: "track", name: "Bass", parent_id: "session", index: 0 }] },
    }));
    await act(async () => speech.final?.({
      provider: "web-speech",
      segments: [{ transcript: "mute the base", confidence: 0.99,
        alternatives: [{ transcript: "mute the bass", confidence: 0.2 }] }],
    }));
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload).toEqual([
      { domain: "structure", intent: { action: "mute", target: { track_name: "Bass" } } },
    ]);
    expect(container.querySelector(".transcript-box")?.textContent).toContain("mute the bass");
  });

  it("follows a loaded device and successful parameter adjustments, then respects Live selection", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["play"], status: "accepted" });
      socket!.receive({ type: "result", id: "play", status: "ok" });
    });
    const bass = { id: "bass", type: "track", name: "Bass", parent_id: "session", index: 0 };
    const lead = { id: "lead", type: "track", name: "Lead", parent_id: "session", index: 1 };
    const tracks = [
      { index: 0, name: "Bass", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] },
      { index: 1, name: "Lead", mute: false, solo: false, arm: false, volume: 0, devices: ["Synth"], clips: [] },
    ];
    const leadDevice = { id: "synth", type: "device", name: "Synth", parent_id: "lead", index: 0 };
    const leadCutoff = { id: "lead-cutoff", type: "parameter", name: "Cutoff", parent_id: "synth",
      index: 0, display_value: 400, is_quantized: false };
    const before = { ...emptyState, entities: [bass, lead, leadDevice, leadCutoff], tracks,
      selected_track: "Bass", selected_track_id: "bass", selected_device: null, selected_device_id: null };
    await act(async () => socket!.receive({ type: "state", state: before }));
    await typeCommand("load Serum");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0]).toMatchObject({
      domain: "structure", intent: { action: "load_device", target: { track_name: "Bass" }, device: "Serum" },
    });
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["load"], status: "accepted" });
      socket!.receive({ type: "result", id: "load", status: "ok", details: { device: "Serum" } });
    });
    const serum = { id: "serum", type: "device", name: "Serum", parent_id: "bass", index: 0 };
    const cutoff = { id: "cutoff", type: "parameter", name: "Cutoff", parent_id: "serum",
      index: 0, display_value: 1000, is_quantized: false };
    const resonance = { id: "resonance", type: "parameter", name: "Resonance", parent_id: "serum",
      index: 1, display_value: 40, is_quantized: false };
    const loaded = { ...before, entities: [...before.entities, serum, cutoff, resonance],
      tracks: [{ ...tracks[0], devices: ["Serum"] }, tracks[1]] };
    await act(async () => socket!.receive({ type: "state", state: loaded }));
    await typeCommand("turn the cutoff down");
    const first = JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0];
    expect(first.intent).toEqual({ action: "decrease",
      target: { track_name: "Bass", device_index: 0, parameter_index: 0 },
      amount: 10, relative_steps: true });
    const sent = socket!.send.mock.calls.length;
    await typeCommand("a bit more");
    expect(socket!.send).toHaveBeenCalledTimes(sent);
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["cutoff"], status: "accepted" });
      socket!.receive({ type: "result", id: "cutoff", status: "ok" });
    });
    await typeCommand("a bit more");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0]).toEqual(first);
    await typeCommand("actually, open the resonance up");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target.parameter_index).toBe(1);
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["more"], status: "accepted" });
      socket!.receive({ type: "result", id: "more", status: "ok" });
    });
    const pending = socket!.send.mock.calls.length;
    await typeCommand("a bit more");
    expect(socket!.send).toHaveBeenCalledTimes(pending);
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["resonance"], status: "accepted" });
      socket!.receive({ type: "result", id: "resonance", status: "ok" });
    });
    await typeCommand("a bit more");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target.parameter_index).toBe(1);
    const beforeDelete = socket!.send.mock.calls.length;
    await typeCommand("delete it");
    expect(socket!.send).toHaveBeenCalledTimes(beforeDelete);
    await act(async () => socket!.receive({ type: "state", state: {
      ...loaded, selected_track: "Lead", selected_track_id: "lead", selected_device: "Synth", selected_device_id: "synth",
    } }));
    await typeCommand("increase cutoff");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target).toEqual({
      track_name: "Lead", device_index: 0, parameter_index: 0,
    });
  });

  it("launches and follows Live's selected clip for subsequent deletion", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["play"], status: "accepted" });
      socket!.receive({ type: "result", id: "play", status: "ok" });
    });
    const state = {
      ...emptyState,
      entities: [
        { id: "bass", type: "track", name: "Bass", parent_id: "session", index: 0 },
        { id: "slot", type: "clip_slot", name: "Slot", parent_id: "bass", index: 0 },
        { id: "clip", type: "clip", name: "Verse", parent_id: "slot", index: 0 },
      ],
      tracks: [{ index: 0, name: "Bass", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: ["Verse"] }],
      selected_track: "Bass", selected_track_id: "bass", selected_clip_id: "clip",
    };
    await act(async () => socket!.receive({ type: "state", state }));
    await typeCommand("launch it");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload).toEqual([{
      domain: "performance", intent: { action: "trigger_clip", target: { track_name: "Bass" }, clip_name: "1" },
    }]);
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["launch-clip"], status: "accepted" });
      socket!.receive({ type: "result", id: "launch-clip", status: "ok" });
    });
    await typeCommand("delete it");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload).toEqual([{
      domain: "structure",
      intent: {
        action: "delete_clip",
        target: { track_name: "Bass", clip_name: "Verse" },
      },
    }]);
  });

  it("only resolves destructive track pronouns after the track action succeeds", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["play"], status: "accepted" });
      socket!.receive({ type: "result", id: "play", status: "ok" });
      socket!.receive({ type: "state", state: {
        ...emptyState,
        tracks: [{ index: 0, name: "Bass", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] }],
        entities: [{ id: "bass", type: "track", name: "Bass", parent_id: "session", index: 0 }],
        selected_track: "Bass", selected_track_id: "bass",
      } });
    });
    await typeCommand("mute bass");
    const sent = socket!.send.mock.calls.length;
    await typeCommand("delete it");
    expect(socket!.send).toHaveBeenCalledTimes(sent);
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["mute"], status: "accepted" });
      socket!.receive({ type: "result", id: "mute", status: "ok" });
    });
    await typeCommand("delete it");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.action).toBe("remove_track");
  });

  it("passes series values and track targets through without narrowing the intent", async () => {
    await mount();
    const socket = await typeCommand("set pitch series to 60, 62 on drums");
    expect(JSON.parse(socket!.send.mock.calls[0][0]).payload).toEqual([
      { domain: "pitch", intent: { action: "set_series", series: [60, 62], target: { role: "drums" } } },
    ]);
  });

  it("sends role-less track creation and compound moves without sending invalid commands", async () => {
    await mount();
    const socket = await say("create a MIDI track and play");
    expect(JSON.parse(socket!.send.mock.calls[0][0]).payload).toEqual([
      { domain: "structure", intent: { action: "create_track", type: "midi" } },
      { domain: "transport", intent: { action: "play" } },
    ]);
    await say("mute bass and move it below drums");
    expect(socket!.send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload).toEqual([
      { domain: "structure", intent: { action: "mute", target: { role: "bass" } } },
      {
        domain: "structure",
        intent: {
          action: "move_track",
          target: { role: "bass" },
          destination: { relative_to: { role: "drums" }, placement: "after" },
        },
      },
    ]);
    await say("mute bass and invent a track");
    expect(socket!.send).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unrecognized intent");
  });

  it("reports socket send failures", async () => {
    await mount();
    const socket = await say("play");
    socket!.send.mockImplementationOnce(() => { throw new Error("Send failed"); });
    await say("stop");
    expect(container.querySelector('.error-banner')?.textContent).toContain("Send failed");
  });

});
