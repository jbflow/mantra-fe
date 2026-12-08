import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppController from "./AppController";
import type { RecognitionInput } from "mantra-engine";

const speech = vi.hoisted(() => ({
  final: undefined as ((input: RecognitionInput) => void) | undefined,
  status: undefined as ((status: { state: "ready" | "listening" | "error" }) => void) | undefined,
  error: undefined as ((error: Error) => void) | undefined,
  initialize: vi.fn(async () => undefined),
  start: vi.fn(async (_options?: { initialSilenceTimeoutMs?: number }) => undefined),
}));
const wake = vi.hoisted(() => ({
  instances: [] as Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; wake?: () => void; error?: (error: Error) => void }>,
}));
const tts = vi.hoisted(() => ({ speak: vi.fn() }));
const emptyState = {
  session_id: "session", entities: [], tracks: [], return_tracks: [], master: { volume: 0 }, scenes: [],
  selected_track: null, selected_device: null, selected_track_id: null, selected_device_id: null,
  tempo: 120, time_signature: "4/4",
  is_playing: false, record_mode: false, loop: false,
};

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
    dispose() {}
  },
}));

vi.mock("@/domains/speech/WakeWordDetector", () => ({
  WakeWordDetector: class {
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
  WhisperRecognitionService: class {},
}));

vi.mock("@/domains/speech/TtsService", () => ({
  TtsService: class {
    speak(text: string) { tts.speak(text); }
    cancel() {}
  },
}));

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  readyState = 0;
  send = vi.fn();
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners: Record<string, Array<(event: { data?: string }) => void>> = {};

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: { data?: string }) => void) {
    (this.listeners[type] ??= []).push(listener);
  }

  open(snapshot = true) {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
    this.emit("open");
    if (snapshot) this.receive({ type: "state", state: emptyState });
  }

  receive(message: { type: string; state?: object | null; [key: string]: unknown }) {
    if (message.type === "state" && message.state) {
      const state = message.state as {
        session_id?: string;
        entities?: Array<{ id: string; type: string; name: string; parent_id: string; index: number }>;
        tracks?: Array<{ index: number; name: string; devices: string[] }>;
        selected_track?: string | null;
        selected_device?: string | null;
        selected_track_id?: string | null;
        selected_device_id?: string | null;
        visible_track_ids?: string[];
      };
      const entities = state.entities ?? state.tracks?.flatMap((track) => [
        { id: `track-${track.index}`, type: "track", name: track.name, parent_id: "session", index: track.index },
        ...track.devices.map((name, index) => ({
          id: `device-${track.index}-${index}`, type: "device", name, parent_id: `track-${track.index}`, index,
        })),
      ]) ?? [];
      message = {
        ...message,
        state: {
          session_id: "session",
          selected_track_id: entities.find((entity) => entity.type === "track" && entity.name === state.selected_track)?.id ?? null,
          selected_device_id: entities.find((entity) => entity.type === "device" && entity.name === state.selected_device)?.id ?? null,
          visible_track_ids: entities.filter((entity) => entity.type === "track").map((entity) => entity.id),
          ...state,
          entities,
        },
      };
    }
    const data = JSON.stringify(message);
    this.onmessage?.({ data });
    this.emit("message", data);
  }

  receiveRaw(data: string) {
    this.onmessage?.({ data });
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code: 1000, reason: "closed" });
    this.emit("close");
  }

  private emit(type: string, data?: string) {
    for (const listener of this.listeners[type] ?? []) listener({ data });
  }
}

describe("AppController MIP integration", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("WebSocket", MockWebSocket);
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    });
    MockWebSocket.instances = [];
    speech.final = undefined;
    speech.status = undefined;
    speech.error = undefined;
    speech.start.mockClear();
    speech.initialize.mockReset();
    speech.initialize.mockResolvedValue(undefined);
    wake.instances = [];
    tts.speak.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function mount() {
    await act(async () => root.render(createElement(AppController)));
  }

  async function toggle(label: string) {
    const input = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .find((item) => item.closest("label")?.textContent?.includes(label))!;
    await act(async () => input.click());
    return input;
  }

  it("restores independent startup preferences and respects manual overrides", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ autoConnect: true, autoListen: true }));
    await act(async () => root.render(createElement(StrictMode, null, createElement(AppController))));
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(wake.instances).toHaveLength(1);
    const detector = wake.instances[0];
    expect(detector.start).toHaveBeenCalledOnce();
    await act(async () => MockWebSocket.instances[0].open(false));
    expect(container.querySelector(".topbar-status")?.textContent).toContain("connecting");
    await act(async () => MockWebSocket.instances[0].receive({ type: "state", state: emptyState }));
    expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");
    await toggle("Listen for wake word");
    expect(detector.stop).toHaveBeenCalled();
    await act(async () => container.querySelectorAll<HTMLButtonElement>(".endpoint-control button")[1].click());
    expect(container.querySelector(".topbar-status")?.textContent).toContain("disconnected");
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!)).toMatchObject({ autoConnect: true, autoListen: true });
    await act(async () => root.unmount());
    root = createRoot(container);
    await mount();
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(wake.instances).toHaveLength(2);
  });

  it("saves either automatic preference independently", async () => {
    await mount();
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(wake.instances).toHaveLength(0);
    await toggle("Automatically enable wake-word");
    expect(wake.instances).toHaveLength(1);
    expect(MockWebSocket.instances).toHaveLength(0);
    await toggle("Auto-connect to Ableton");
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!)).toMatchObject({ autoConnect: true, autoListen: true });
    await toggle("Automatically enable wake-word");
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!)).toMatchObject({ autoConnect: true, autoListen: false });
  });

  it("retries an unavailable Live connection and waits for a new snapshot", async () => {
    vi.useFakeTimers();
    try {
      window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ autoConnect: true }));
      await mount();
      const first = MockWebSocket.instances[0];
      await act(async () => first.close());
      expect(container.querySelector('[role="alert"]')?.textContent).toContain("retrying");
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(MockWebSocket.instances).toHaveLength(2);
      const second = MockWebSocket.instances[1];
      await act(async () => second.open(false));
      expect(container.querySelector(".topbar-status")?.textContent).toContain("connecting");
      await act(async () => second.receive({ type: "state", state: emptyState }));
      expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");
      await act(async () => second.close());
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(MockWebSocket.instances).toHaveLength(3);
      await act(async () => MockWebSocket.instances[2].open());
      expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers empty wake captures without duplicate recognition sessions", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ autoListen: true }));
    await mount();
    const detector = wake.instances[0];
    await act(async () => { detector.wake?.(); detector.wake?.(); });
    expect(speech.start).toHaveBeenCalledOnce();
    expect(speech.start).toHaveBeenCalledWith({ initialSilenceTimeoutMs: 8000 });
    await act(async () => speech.status?.({ state: "ready" }));
    expect(detector.start).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("needs attention");
    await act(async () => detector.wake?.());
    expect(speech.start).toHaveBeenCalledTimes(2);
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it("stops automatic listening and reports recognition or microphone errors", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ autoListen: true }));
    await mount();
    const detector = wake.instances[0];
    await act(async () => { detector.wake?.(); speech.error?.(new Error("not-allowed")); speech.status?.({ state: "error" }); });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("not-allowed");
    expect(detector.stop).toHaveBeenCalled();
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!).autoListen).toBe(true);
  });

  it("reports a denied microphone request without retrying wake capture", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ autoListen: true }));
    speech.start.mockRejectedValueOnce(new Error("Microphone permission denied"));
    await mount();
    const detector = wake.instances[0];
    await act(async () => detector.wake?.());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Microphone permission denied");
    expect(detector.stop).toHaveBeenCalled();
    expect(speech.start).toHaveBeenCalledOnce();
  });

  it("reports an unavailable recognition service and stops wake listening", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ autoListen: true }));
    speech.initialize.mockRejectedValueOnce(new Error("Speech service unavailable"));
    await mount();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Speech service unavailable");
    const listening = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .find((item) => item.closest("label")?.textContent?.includes("Listen for wake word"));
    expect(listening?.checked).toBe(false);
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!).autoListen).toBe(true);
  });

  async function say(text: string) {
    await act(async () => speech.final?.({ provider: "web-speech", segments: [{ transcript: text }] }));
    const socket = MockWebSocket.instances.at(-1);
    if (socket?.readyState === 0) await act(async () => socket.open());
    return socket;
  }

  async function typeCommand(text: string) {
    const input = container.querySelector<HTMLInputElement>("#typed-command")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    const socket = MockWebSocket.instances.at(-1);
    if (socket?.readyState === 0) await act(async () => socket.open());
    return socket;
  }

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
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Device not found");
    await act(async () => socket!.receive({ type: "error", code: "BAD_REQUEST", message: "Missing payload" }));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("BAD_REQUEST: Missing payload");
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

  it("uses the same engine path for workflow text actions", async () => {
    window.localStorage.setItem("mantra-fe-workflows", JSON.stringify([{
      id: "workflow",
      trigger: "my command",
      enabled: true,
      actions: [{ id: "action", type: "text", text: "add a reverb onto the bass track" }],
    }]));
    await mount();
    const socket = await say("my command");
    expect(JSON.parse(socket!.send.mock.calls[0][0]).payload).toEqual([
      { domain: "structure", intent: { action: "load_device", target: { role: "bass" }, device: "reverb", kind: "effect" } },
    ]);
  });

  it("sends role-less track creation and never sends partially valid commands", async () => {
    await mount();
    const socket = await say("create a MIDI track and play");
    expect(JSON.parse(socket!.send.mock.calls[0][0]).payload).toEqual([
      { domain: "structure", intent: { action: "create_track", type: "midi" } },
      { domain: "transport", intent: { action: "play" } },
    ]);
    await say("mute bass and move it below drums");
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Unrecognized intent");
  });

  it("reports socket send failures", async () => {
    await mount();
    const socket = await say("play");
    socket!.send.mockImplementationOnce(() => { throw new Error("Send failed"); });
    await say("stop");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Send failed");
  });

  it("reconnects through DawSocket when the user selects Reconnect", async () => {
    await mount();
    await say("play");
    const reconnect = container.querySelector<HTMLButtonElement>(".endpoint-control button")!;

    await act(async () => reconnect.click());

    const nextSocket = MockWebSocket.instances.at(-1)!;
    expect(MockWebSocket.instances).toHaveLength(2);
    await act(async () => nextSocket.open());
    expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");
  });

  it("preserves a saved endpoint", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ engineUrl: "ws://localhost:4321" }));
    await mount();
    const socket = await say("play");
    expect(socket?.url).toBe("ws://localhost:4321");
  });

  it("speaks a short confirmation for each successful result by default", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["one"], status: "accepted" });
      socket!.receive({ type: "result", id: "one", status: "ok" });
    });
    expect(tts.speak).toHaveBeenCalledWith("Playing");
  });

  it("speaks the error message when a result fails", async () => {
    await mount();
    const socket = await say("mute bass");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["one"], status: "accepted" });
      socket!.receive({ type: "result", id: "one", status: "error", details: { message: "Target track not found" } });
    });
    expect(tts.speak).toHaveBeenCalledWith("Target track not found");
  });

  it("stops speaking results when Speak command results is turned off", async () => {
    await mount();
    const toggle = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .find((input) => input.closest("label")?.textContent?.includes("Speak command results"))!;
    await act(async () => toggle.click());

    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["one"], status: "accepted" });
      socket!.receive({ type: "result", id: "one", status: "ok" });
    });
    expect(tts.speak).not.toHaveBeenCalled();
  });

  it("stores and displays the session state pushed by the remote script", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({
        type: "state",
        state: {
          tracks: [{ index: 0, name: "Bass", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] }],
          return_tracks: [],
          master: { volume: 0 },
          scenes: [],
          selected_track: "Bass",
          selected_device: null,
          tempo: 120,
          time_signature: "4/4",
          is_playing: true,
          record_mode: false,
          loop: false,
        },
      });
    });
    expect(container.textContent).toContain("1 track");
    expect(container.textContent).toContain("120 BPM");
    expect(container.textContent).toContain("playing");
  });

  it("accepts a session with unavailable display values", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => socket!.receive({
      type: "state",
      state: {
        ...emptyState,
        tracks: [{ index: 0, name: "Bass", mute: false, solo: false, arm: false, volume: null, devices: [], clips: [] }],
        master: { volume: null },
      },
    }));
    expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");
    expect(container.textContent).toContain("1 track");
    expect(container.querySelector('[role="alert"]')?.textContent ?? "").not.toContain("Unable to synchronize");
  });

  it("preserves the previous target across unrelated changes and target renames", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["play"], status: "accepted" });
      socket!.receive({ type: "result", id: "play", status: "ok" });
    });
    const state = {
      session_id: "session",
      entities: [{ id: "track-1", type: "track", name: "808 Drums", parent_id: "session", index: 0 }],
      tracks: [{ index: 0, name: "808 Drums", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] }],
      return_tracks: [],
      master: { volume: 0 },
      scenes: [],
      selected_track: null,
      selected_device: null,
      tempo: 120,
      time_signature: "4/4",
      is_playing: false,
      record_mode: false,
      loop: false,
    };
    await act(async () => socket!.receive({ type: "state", state }));
    await typeCommand("mute 808 Drumz");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["mute"], status: "accepted" });
      socket!.receive({ type: "result", id: "mute", status: "ok" });
    });
    await act(async () => socket!.receive({
      type: "state",
      state: { ...state, tracks: [{ ...state.tracks[0], mute: true }] },
    }));
    await typeCommand("solo it");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["solo"], status: "accepted" });
      socket!.receive({ type: "result", id: "solo", status: "ok" });
    });
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target).toEqual({ track_name: "808 Drums" });

    await act(async () => socket!.receive({
      type: "state",
      state: {
        ...state,
        entities: [{ ...state.entities[0], name: "Kit" }],
        tracks: [{ ...state.tracks[0], name: "Kit" }],
      },
    }));
    await typeCommand("solo it");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["solo-renamed"], status: "accepted" });
      socket!.receive({ type: "result", id: "solo-renamed", status: "ok" });
    });
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target).toEqual({ track_name: "Kit" });
    await typeCommand("mute kit");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target).toEqual({ track_name: "Kit" });
  });

  it("invalidates session and prior targets on reconnect and accepts the fresh snapshot", async () => {
    await mount();
    const socket = await say("play");
    const state = {
      tracks: [{ index: 0, name: "Old Kit", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] }],
      return_tracks: [], master: { volume: 0 }, scenes: [], selected_track: null, selected_device: null,
      tempo: 120, time_signature: "4/4", is_playing: false, record_mode: false, loop: false,
    };
    await act(async () => socket!.receive({ type: "state", state }));
    await typeCommand("mute old kit");
    expect(container.textContent).toContain("1 track");
    await act(async () => container.querySelector<HTMLButtonElement>(".endpoint-control button")!.click());
    const next = MockWebSocket.instances.at(-1)!;
    expect(container.textContent).not.toContain("1 track");
    await act(async () => next.open());
    await typeCommand("solo it");
    expect(next.send).not.toHaveBeenCalled();
    await act(async () => next.receive({
      type: "state",
      state: { ...state, tracks: [{ ...state.tracks[0], name: "New Kit" }], tempo: 135 },
    }));
    expect(container.textContent).toContain("135 BPM");
    await typeCommand("mute new kit");
    expect(JSON.parse(next.send.mock.calls.at(-1)![0]).payload[0].intent.target).toEqual({ track_name: "New Kit" });
  });

  it("invalidates a replaced object even if its name is unchanged", async () => {
    await mount();
    const socket = await say("play");
    const state = {
      session_id: "session",
      entities: [{ id: "original", type: "track", name: "Kit", parent_id: "session", index: 0 }],
      tracks: [{ index: 0, name: "Kit", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] }],
      return_tracks: [], master: { volume: 0 }, scenes: [], selected_track: null, selected_device: null,
      tempo: 120, time_signature: "4/4", is_playing: false, record_mode: false, loop: false,
    };
    await act(async () => socket!.receive({ type: "state", state }));
    await typeCommand("mute kit");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["mute-kit"], status: "accepted" });
      socket!.receive({ type: "result", id: "mute-kit", status: "ok" });
    });
    await act(async () => socket!.receive({
      type: "state",
      state: { ...state, entities: [{ ...state.entities[0], id: "replacement" }] },
    }));
    const sent = socket!.send.mock.calls.length;
    await typeCommand("solo it");
    expect(socket!.send).toHaveBeenCalledTimes(sent);
    await act(async () => socket!.close());
    expect(container.textContent).not.toContain("1 track");
  });

  it("clears state and reports a synchronization error until a fresh snapshot arrives", async () => {
    await mount();
    const socket = await say("play");
    const state = {
      tracks: [], return_tracks: [], master: { volume: 0 }, scenes: [],
      selected_track: null, selected_device: null, tempo: 120, time_signature: "4/4",
      is_playing: false, record_mode: false, loop: false,
    };
    await act(async () => socket!.receive({ type: "state", state }));
    await act(async () => socket!.receive({ type: "state", state: null }));
    expect(container.textContent).not.toContain("120 BPM");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Unable to synchronize");
    const sent = socket!.send.mock.calls.length;
    await typeCommand("play");
    expect(socket!.send).toHaveBeenCalledTimes(sent);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Unable to synchronize");
    await act(async () => socket!.receive({ type: "state", state }));
    expect(container.textContent).toContain("120 BPM");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await act(async () => socket!.receiveRaw("{"));
    await typeCommand("play");
    expect(socket!.send).toHaveBeenCalledTimes(sent);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Unable to synchronize");
  });

  it("rejects commands until a valid initial snapshot arrives and after reconnect", async () => {
    await mount();
    await act(async () => speech.final?.({ provider: "web-speech", segments: [{ transcript: "play" }] }));
    const socket = MockWebSocket.instances.at(-1)!;
    await act(async () => socket.open(false));
    expect(socket.send).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("fresh Ableton session snapshot");
    await typeCommand("stop");
    expect(socket.send).not.toHaveBeenCalled();
    await act(async () => socket.receive({ type: "state", state: { tracks: [] } }));
    await typeCommand("play");
    expect(socket.send).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Unable to synchronize");
    await act(async () => socket.receive({ type: "state", state: emptyState }));
    await typeCommand("play");
    expect(socket.send).toHaveBeenCalledTimes(1);
    await act(async () => container.querySelector<HTMLButtonElement>(".endpoint-control button")!.click());
    const next = MockWebSocket.instances.at(-1)!;
    await act(async () => next.open(false));
    await typeCommand("stop");
    expect(next.send).not.toHaveBeenCalled();
    await act(async () => socket.receive({ type: "state", state: emptyState }));
    await typeCommand("stop");
    expect(next.send).not.toHaveBeenCalled();
    await act(async () => next.receive({ type: "state", state: emptyState }));
    await typeCommand("stop");
    expect(next.send).toHaveBeenCalledTimes(1);
    await act(async () => next.receive({
      type: "state",
      state: { ...emptyState, selected_track: "Missing", selected_track_id: "missing" },
    }));
    await typeCommand("stop");
    expect(next.send).toHaveBeenCalledTimes(1);
  });

  it("never substitutes the selected track after the previous target is removed", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["play"], status: "accepted" });
      socket!.receive({ type: "result", id: "play", status: "ok" });
    });
    const state = {
      ...emptyState,
      entities: [
        { id: "kit", type: "track", name: "Kit", parent_id: "session", index: 0 },
        { id: "bass", type: "track", name: "Bass", parent_id: "session", index: 1 },
        { id: "scene", type: "scene", name: "Intro", parent_id: "session", index: 0 },
      ],
      tracks: [
        { index: 0, name: "Kit", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] },
        { index: 1, name: "Bass", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] },
      ],
      selected_track: "Bass",
      selected_track_id: "bass",
    };
    await act(async () => socket!.receive({ type: "state", state }));
    await typeCommand("mute kit");
    await act(async () => socket!.receive({
      type: "state",
      state: { ...state, entities: state.entities.map((entity) => entity.id === "scene" ? { ...entity, name: "Verse" } : entity) },
    }));
    await typeCommand("solo it");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target).toEqual({ track_name: "Kit" });
    await act(async () => socket!.receive({
      type: "state",
      state: { ...state, entities: state.entities.filter((entity) => entity.id !== "kit"), tracks: state.tracks.slice(1) },
    }));
    const sent = socket!.send.mock.calls.length;
    await typeCommand("solo it");
    expect(socket!.send).toHaveBeenCalledTimes(sent);
    await typeCommand("mute bass");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target).toEqual({ track_name: "Bass" });
  });

  it("uses a device selected directly in Live rather than the previous device", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["play"], status: "accepted" });
      socket!.receive({ type: "result", id: "play", status: "ok" });
    });
    const state = {
      ...emptyState,
      entities: [
        { id: "kit", type: "track", name: "Kit", parent_id: "session", index: 0 },
        { id: "compressor", type: "device", name: "Compressor", parent_id: "kit", index: 0 },
        { id: "eq", type: "device", name: "EQ Eight", parent_id: "kit", index: 1 },
      ],
      tracks: [{ index: 0, name: "Kit", mute: false, solo: false, arm: false, volume: 0,
        devices: ["Compressor", "EQ Eight"], clips: [] }],
      selected_track: "Kit", selected_track_id: "kit",
      selected_device: "Compressor", selected_device_id: "compressor",
    };
    await act(async () => socket!.receive({ type: "state", state }));
    await typeCommand("increase attack on Compressor on Kit by 5 ms");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["compressor-attack"], status: "accepted" });
      socket!.receive({ type: "result", id: "compressor-attack", status: "ok" });
    });
    await act(async () => socket!.receive({
      type: "state", state: { ...state, selected_device: "EQ Eight", selected_device_id: "eq" },
    }));
    await typeCommand("increase attack by 5 ms");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target.device_name).toBe("EQ Eight");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["eq-attack"], status: "accepted" });
      socket!.receive({ type: "result", id: "eq-attack", status: "ok" });
    });
    await act(async () => socket!.receive({
      type: "state",
      state: {
        ...state,
        entities: state.entities.map((entity) => entity.id === "compressor" ? { ...entity, name: "Glue Compressor" } : entity),
        tracks: [{ ...state.tracks[0], devices: ["Glue Compressor", "EQ Eight"] }],
        selected_device: "EQ Eight", selected_device_id: "eq",
      },
    }));
    await typeCommand("increase attack by 5 ms");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["eq-attack-after-rename"], status: "accepted" });
      socket!.receive({ type: "result", id: "eq-attack-after-rename", status: "ok" });
    });
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target.device_name).toBe("EQ Eight");
    await act(async () => socket!.receive({
      type: "state",
      state: {
        ...state, entities: state.entities.filter((entity) => entity.id !== "compressor"),
        tracks: [{ ...state.tracks[0], devices: ["EQ Eight"] }],
        selected_device: "EQ Eight", selected_device_id: "eq",
      },
    }));
    await typeCommand("solo it");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target).toEqual({ track_name: "Kit" });
    await typeCommand("increase attack by 5 ms");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target.device_name).toBe("EQ Eight");
  });

  it("does not reuse an old track target after creating a different track", async () => {
    await mount();
    const socket = await say("play");
    const state = {
      ...emptyState,
      entities: [{ id: "kit", type: "track", name: "Kit", parent_id: "session", index: 0 }],
      tracks: [{ index: 0, name: "Kit", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] }],
      selected_track: "Kit", selected_track_id: "kit",
    };
    await act(async () => socket!.receive({ type: "state", state }));
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["play"], status: "accepted" });
      socket!.receive({ type: "result", id: "play", status: "ok" });
    });
    await typeCommand("mute kit");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["mute"], status: "accepted" });
      socket!.receive({ type: "result", id: "mute", status: "ok" });
    });
    await typeCommand("create midi bass track");
    const sent = socket!.send.mock.calls.length;
    await typeCommand("solo it");
    expect(socket!.send).toHaveBeenCalledTimes(sent);
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["created"], status: "accepted" });
      socket!.receive({ type: "result", id: "created", status: "ok", details: { track_name: "Bass" } });
      socket!.receive({
        type: "state",
        state: {
          ...state,
          entities: [...state.entities, { id: "bass", type: "track", name: "Bass", parent_id: "session", index: 1 }],
          tracks: [...state.tracks, { index: 1, name: "Bass", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] }],
        },
      });
    });
    await typeCommand("solo it");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target).toEqual({ track_name: "Bass" });
  });

  it("binds numbered tracks in Live's visible order and invalidates hidden targets", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["play"], status: "accepted" });
      socket!.receive({ type: "result", id: "play", status: "ok" });
    });
    const state = {
      ...emptyState,
      entities: [
        { id: "kit", type: "track", name: "Kit", parent_id: "session", index: 0 },
        { id: "bass", type: "track", name: "Bass", parent_id: "session", index: 1 },
      ],
      visible_track_ids: ["bass", "kit"],
      tracks: [
        { index: 0, name: "Kit", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] },
        { index: 1, name: "Bass", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] },
      ],
      selected_track: "Bass", selected_track_id: "bass",
    };
    await act(async () => socket!.receive({ type: "state", state }));
    await typeCommand("mute track 2");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["mute-kit"], status: "accepted" });
      socket!.receive({ type: "result", id: "mute-kit", status: "ok" });
    });
    await typeCommand("solo it");
    expect(JSON.parse(socket!.send.mock.calls.at(-1)![0]).payload[0].intent.target).toEqual({ track_name: "Kit" });
    await act(async () => socket!.receive({ type: "state", state: { ...state, visible_track_ids: ["bass"] } }));
    const sent = socket!.send.mock.calls.length;
    await typeCommand("solo it");
    expect(socket!.send).toHaveBeenCalledTimes(sent);
  });
});
