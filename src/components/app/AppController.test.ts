import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppController from "./AppController";
import type { RecognitionInput } from "mantra-engine";
import type { Workflow, WorkflowAction } from "@/domains/workflows";

const speech = vi.hoisted(() => ({
  final: undefined as ((input: RecognitionInput) => void) | undefined,
  status: undefined as ((status: { state: "ready" | "listening" | "error" }) => void) | undefined,
  error: undefined as ((error: Error) => void) | undefined,
  initialize: vi.fn(async () => undefined),
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  start: vi.fn(async (_options?: { initialSilenceTimeoutMs?: number }) => undefined),
  dispose: vi.fn(),
}));
const whisper = vi.hoisted(() => ({
  status: undefined as ((status: { state: "ready" | "loading"; progress?: number; device?: string }) => void) | undefined,
  initialize: vi.fn(async () => undefined),
  dispose: vi.fn(),
}));
const wake = vi.hoisted(() => ({
  instances: [] as Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; wake?: () => void; error?: (error: Error) => void }>,
}));
const tts = vi.hoisted(() => ({ speak: vi.fn(), cancel: vi.fn(), supported: true }));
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
    speech.dispose.mockClear();
    whisper.status = undefined;
    whisper.initialize.mockClear();
    whisper.dispose.mockClear();
    wake.instances = [];
    tts.speak.mockClear();
    tts.cancel.mockClear();
    tts.supported = true;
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

  it("propagates voice settings to recognition, wake listening, and saved preferences", async () => {
    await mount();
    await toggle("Listen for wake word");
    const firstDetector = wake.instances[0];
    const phrase = container.querySelector<HTMLSelectElement>("#wake-phrase")!;
    await act(async () => {
      phrase.value = "jarvis";
      phrase.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(firstDetector.stop).toHaveBeenCalled();
    expect(wake.instances).toHaveLength(2);
    expect(wake.instances[1].start).toHaveBeenCalledOnce();
    expect(container.querySelector(".voice-status")?.textContent).toContain("Preparing");

    const language = container.querySelector<HTMLSelectElement>("#speech-language")!;
    await act(async () => {
      language.value = "en-GB";
      language.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(speech.initialize).toHaveBeenCalledTimes(2);
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!))
      .toMatchObject({ wakePhrase: "jarvis", language: "en-GB" });
  });

  it("switches recognition engines and preserves model selection and loading state", async () => {
    await mount();
    const engine = container.querySelector<HTMLSelectElement>("#speech-engine")!;
    await act(async () => {
      engine.value = "whisper";
      engine.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(speech.dispose).toHaveBeenCalledOnce();
    expect(whisper.initialize).toHaveBeenCalledOnce();
    expect(container.querySelector<HTMLSelectElement>("#whisper-model")?.value).toBe("Xenova/whisper-small.en");
    expect(container.querySelector<HTMLButtonElement>(".speak-button")?.disabled).toBe(true);
    expect(container.textContent).toContain("Loading Small (English) model");
    await act(async () => whisper.status?.({ state: "ready", device: "cpu" }));
    expect(container.textContent).toContain("Local Whisper ready (cpu)");
    expect(container.querySelector<HTMLButtonElement>(".speak-button")?.disabled).toBe(false);
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!))
      .toMatchObject({ recognitionEngine: "whisper", whisperModel: "Xenova/whisper-small.en" });
    await act(async () => {
      engine.value = "web-speech";
      engine.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(whisper.dispose).toHaveBeenCalledOnce();
    expect(speech.initialize).toHaveBeenCalledTimes(2);
    expect(container.querySelector("#whisper-model")).toBeNull();
  });

  it("connects MIDI inputs, learns a key, and starts capture from the mapped note", async () => {
    const first = { name: "Keyboard", onmidimessage: null as ((event: { data: Uint8Array }) => void) | null };
    const second = { name: "Controller", onmidimessage: null as ((event: { data: Uint8Array }) => void) | null };
    const requestMIDIAccess = vi.fn(async () => ({
      inputs: new Map([["first", first], ["second", second]]),
      outputs: new Map([["output", { name: "Ableton" }]]),
    }));
    vi.stubGlobal("navigator", { requestMIDIAccess });
    await mount();
    const enable = container.querySelector<HTMLButtonElement>(".device-section .button-full")!;
    await act(async () => enable.click());
    expect(requestMIDIAccess).toHaveBeenCalledOnce();
    expect(container.querySelector(".connection-label")?.textContent).toBe("READY");
    expect(first.onmidimessage).not.toBeNull();
    expect(container.textContent).toContain("1 MIDI output available");

    const input = container.querySelector<HTMLSelectElement>("#midi-input")!;
    await act(async () => {
      input.value = "Controller";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(first.onmidimessage).toBeNull();
    expect(second.onmidimessage).not.toBeNull();
    const learn = container.querySelector<HTMLButtonElement>(".midi-map-row button")!;
    await act(async () => learn.click());
    expect(learn.getAttribute("aria-pressed")).toBe("true");
    await act(async () => second.onmidimessage?.({ data: new Uint8Array([0x90, 72, 100]) }));
    expect(container.querySelector(".mapped-note")?.textContent).toBe("MIDI note 72");
    expect(learn.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector(".activity-list")?.textContent).toContain("mapped to MIDI note 72");
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!).midiNote).toBe(72);
    await act(async () => second.onmidimessage?.({ data: new Uint8Array([0x90, 72, 100]) }));
    expect(speech.start).toHaveBeenCalledOnce();
    await act(async () => enable.click());
    expect(requestMIDIAccess).toHaveBeenCalledTimes(2);
  });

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
      expect(container.querySelector('.error-banner')?.textContent).toContain("retrying");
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
    expect(container.querySelector('.error-banner')?.textContent).toContain("not-allowed");
    expect(detector.stop).toHaveBeenCalled();
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!).autoListen).toBe(true);
  });

  it("reports a denied microphone request without retrying wake capture", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ autoListen: true }));
    speech.start.mockRejectedValueOnce(new Error("Microphone permission denied"));
    await mount();
    const detector = wake.instances[0];
    await act(async () => detector.wake?.());
    expect(container.querySelector('.error-banner')?.textContent).toContain("Microphone permission denied");
    expect(detector.stop).toHaveBeenCalled();
    expect(speech.start).toHaveBeenCalledOnce();
  });

  it("reports an unavailable recognition service and stops wake listening", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ autoListen: true }));
    speech.initialize.mockRejectedValueOnce(new Error("Speech service unavailable"));
    await mount();
    expect(container.querySelector('.error-banner')?.textContent).toContain("Speech service unavailable");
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

  it("uses the same engine path for workflow text actions", async () => {
    window.localStorage.setItem("mantra-fe-workflows", JSON.stringify([{
      id: "workflow",
      trigger: "my command",
      enabled: true,
      actions: [{ id: "action", type: "text", text: "add a reverb onto the bass track" }],
    }]));
    await mount();
    const socket = await say("my command");
    expect(workflowEnvelope(socket!)).toMatchObject({
      version: "0.3", source: "ui", domain: "structure",
      intent: { action: "load_device", target: { role: "bass" }, device: "reverb", kind: "effect" },
    });
    await completeStep(socket!);
    expect(container.textContent).toContain("Workflow completed: my command");
  });

  function saveWorkflow(actions: WorkflowAction[], enabled = true) {
    const workflow: Workflow = { id: "workflow", trigger: "my command", enabled, actions };
    window.localStorage.setItem("mantra-fe-workflows", JSON.stringify([workflow]));
  }

  function workflowEnvelope(socket: MockWebSocket, index = -1) {
    const request = JSON.parse(socket.send.mock.calls.at(index)![0]);
    expect(request.type).toBe("intent");
    expect(request.source).toBe("ui");
    expect(request.payload).toHaveLength(1);
    expect(request.payload[0].id).toEqual(expect.any(String));
    expect(request.payload[0].timestamp).toEqual(expect.any(Number));
    return request.payload[0];
  }

  async function completeStep(socket: MockWebSocket, state: object = emptyState) {
    const id = workflowEnvelope(socket).id;
    await act(async () => {
      socket.receive({ type: "ack", ids: [id], status: "accepted" });
      socket.receive({ type: "result", id, status: "ok" });
      socket.receive({ type: "state", state });
    });
  }

  it("waits for the matching result and refreshed context between ordered text actions and intents", async () => {
    saveWorkflow([
      { id: "select", type: "text", text: "select track Bass" },
      { id: "arm", type: "text", text: "arm it" },
      { id: "transport", type: "text", text: "set tempo to 120 and play" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    const bass = { id: "bass", type: "track", name: "Bass", parent_id: "session", index: 0 };
    const state = {
      ...emptyState, entities: [bass], visible_track_ids: ["bass"],
      tracks: [{ index: 0, name: "Bass", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] }],
      selected_track: "Bass", selected_track_id: "bass",
    };
    const select = workflowEnvelope(socket!, 0);
    expect(select).toMatchObject({
      version: "0.3", source: "ui", domain: "structure",
      intent: { action: "select_track", target: { track_name: "Bass" } },
    });
    await act(async () => socket!.receive({ type: "ack", ids: [select.id], status: "accepted" }));
    await act(async () => socket!.receive({ type: "state", state: emptyState }));
    await act(async () => socket!.receive({ type: "result", id: "unrelated", status: "ok" }));
    expect(socket!.send).toHaveBeenCalledTimes(1);
    await act(async () => socket!.receive({ type: "result", id: select.id, status: "ok" }));
    expect(socket!.send).toHaveBeenCalledTimes(1);
    await act(async () => socket!.receive({ type: "state", state }));
    expect(workflowEnvelope(socket!, 1)).toMatchObject({
      domain: "structure", intent: { action: "arm_track", target: { track_name: "Bass" } },
    });
    await act(async () => socket!.receive({ type: "result", id: select.id, status: "ok" }));
    expect(socket!.send).toHaveBeenCalledTimes(2);
    await completeStep(socket!, state);
    expect(workflowEnvelope(socket!, 2)).toMatchObject({
      domain: "transport", intent: { action: "set_tempo", bpm: 120 },
    });
    await completeStep(socket!, state);
    expect(workflowEnvelope(socket!, 3)).toMatchObject({
      domain: "transport", intent: { action: "play" },
    });
    await completeStep(socket!, state);
    expect(new Set(socket!.send.mock.calls.map((_, index) => workflowEnvelope(socket!, index).id)).size).toBe(4);
    expect(container.textContent).toContain("Workflow completed: my command");
  });

  it("waits for the initial Live snapshot when connecting to run a workflow", async () => {
    saveWorkflow([{ id: "play", type: "text", text: "play" }]);
    await mount();
    await act(async () => speech.final?.({ provider: "web-speech", segments: [{ transcript: "my command" }] }));
    const socket = MockWebSocket.instances.at(-1)!;
    await act(async () => socket.open(false));
    expect(socket.send).not.toHaveBeenCalled();
    await act(async () => socket.receive({ type: "state", state: emptyState }));
    expect(socket.send).toHaveBeenCalledOnce();
    await completeStep(socket);
  });

  it("runs mixed text and MIDI actions in order using the configured output and channel", async () => {
    const send = vi.fn();
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({
      inputs: new Map(), outputs: new Map([["out", { name: "Ableton", send }]]),
    })) });
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "note", type: "midi", port: "Ableton", message: "note_on", channel: 2, data: 60, value: 100 },
      { id: "program", type: "midi", port: "Ableton", message: "program_change", channel: 16, data: 7, value: 0 },
      { id: "stop", type: "text", text: "stop" },
    ]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const socket = await say("my command");
    expect(send).not.toHaveBeenCalled();
    await completeStep(socket!);
    expect(send.mock.calls).toEqual([[[0x91, 60, 100]], [[0xcf, 7]]]);
    expect(workflowEnvelope(socket!, 1)).toMatchObject({
      domain: "transport", intent: { action: "stop" },
    });
    await completeStep(socket!);
  });

  it("runs MIDI-only workflows without an Ableton connection", async () => {
    const send = vi.fn();
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({
      inputs: new Map(), outputs: new Map([["out", { name: "Ableton", send }]]),
    })) });
    saveWorkflow([{ id: "cc", type: "midi", port: "Ableton", message: "control_change", channel: 1, data: 12, value: 127 }]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    await typeCommand("my command");
    expect(send).toHaveBeenCalledWith([0xb0, 12, 127]);
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it("does not execute disabled or unrecognised workflows", async () => {
    saveWorkflow([{ id: "play", type: "text", text: "play" }], false);
    await mount();
    const socket = await typeCommand("my command");
    expect(socket!.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unrecognized intent");
  });

  it("stops on an invalid text action without dispatching later actions", async () => {
    saveWorkflow([
      { id: "bad", type: "text", text: "nonsense foo" },
      { id: "play", type: "text", text: "play" },
    ]);
    await mount();
    const socket = await say("my command");
    expect(socket!.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unrecognized intent");
  });

  it("rejects a missing MIDI output before executing preceding actions", async () => {
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({ inputs: new Map(), outputs: new Map() })) });
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "midi", type: "midi", port: "Missing", message: "note_off", channel: 1, data: 60, value: 0 },
    ]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const socket = await say("my command");
    expect(socket!.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain('MIDI output "Missing" not found');
  });

  it("rejects an already-disconnected MIDI output before executing preceding actions", async () => {
    const port = { name: "Ableton", state: "disconnected", send: vi.fn() };
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({
      inputs: new Map(), outputs: new Map([["out", port]]),
    })) });
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "note", type: "midi", port: "Ableton", message: "note_on", channel: 1, data: 60, value: 100 },
    ]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const socket = await typeCommand("my command");
    expect(socket!.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain('MIDI output "Ableton" is disconnected');
  });

  it("stops after an execution failure and reports partial execution", async () => {
    saveWorkflow([
      { id: "play", type: "text", text: "play and stop" },
      { id: "tempo", type: "text", text: "set tempo to 120" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    await act(async () => {
      const id = workflowEnvelope(socket!).id;
      socket!.receive({ type: "ack", ids: [id], status: "accepted" });
      socket!.receive({ type: "result", id, status: "error", details: { message: "Live rejected it" } });
      socket!.receive({ type: "state", state: emptyState });
    });
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Live rejected it");
    expect(container.querySelector('.error-banner')?.textContent).toContain("Earlier actions may have completed");
  });

  it("stops on a failure after earlier intents completed and can run again", async () => {
    saveWorkflow([
      { id: "transport", type: "text", text: "play and stop" },
      { id: "tempo", type: "text", text: "set tempo to 120" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    await completeStep(socket!);
    const failed = workflowEnvelope(socket!).id;
    await act(async () => {
      socket!.receive({ type: "ack", ids: [failed], status: "accepted" });
      socket!.receive({ type: "result", id: failed, status: "error", details: "rejected" });
      socket!.receive({ type: "state", state: emptyState });
    });
    expect(socket!.send).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.error-banner')?.textContent).toContain("rejected");
    await typeCommand("my command");
    expect(socket!.send).toHaveBeenCalledTimes(3);
    expect(workflowEnvelope(socket!).id).not.toBe(failed);
    await completeStep(socket!);
    await completeStep(socket!);
    await completeStep(socket!);
    expect(socket!.send).toHaveBeenCalledTimes(5);
  });

  it("does not start a workflow using a snapshot from before a previous command completed", async () => {
    saveWorkflow([{ id: "stop", type: "text", text: "stop" }]);
    await mount();
    const socket = await typeCommand("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["ordinary"], status: "accepted" });
      socket!.receive({ type: "result", id: "ordinary", status: "ok" });
    });
    await typeCommand("my command");
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.error-banner')?.textContent).toContain("still running");
    await act(async () => socket!.receive({ type: "state", state: emptyState }));
    await typeCommand("my command");
    expect(socket!.send).toHaveBeenCalledTimes(2);
    await completeStep(socket!);
  });

  it("rejects an acknowledgement belonging to an earlier workflow step", async () => {
    saveWorkflow([{ id: "transport", type: "text", text: "play and stop" }]);
    await mount();
    const socket = await typeCommand("my command");
    const earlier = workflowEnvelope(socket!).id;
    await completeStep(socket!);
    expect(workflowEnvelope(socket!).id).not.toBe(earlier);
    await act(async () => {
      socket!.receive({ type: "ack", ids: [earlier], status: "accepted" });
      socket!.receive({ type: "result", id: earlier, status: "ok" });
      socket!.receive({ type: "state", state: emptyState });
    });
    expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
    expect(socket!.send).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Invalid workflow acknowledgement");
  });

  it("rejects a changed Live session or invalid snapshot during a workflow", async () => {
    saveWorkflow([{ id: "transport", type: "text", text: "play and stop" }]);
    await mount();
    const socket = await typeCommand("my command");
    const id = workflowEnvelope(socket!).id;
    await act(async () => {
      socket!.receive({ type: "ack", ids: [id], status: "accepted" });
      socket!.receive({ type: "result", id, status: "ok" });
      socket!.receive({ type: "state", state: { ...emptyState, session_id: "other-session" } });
    });
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
    expect(container.querySelector('.error-banner')?.textContent).toContain("session changed");
  });

  it("does not continue on a malformed post-result snapshot", async () => {
    saveWorkflow([{ id: "transport", type: "text", text: "play and stop" }]);
    await mount();
    const socket = await typeCommand("my command");
    const id = workflowEnvelope(socket!).id;
    await act(async () => {
      socket!.receive({ type: "ack", ids: [id], status: "accepted" });
      socket!.receive({ type: "result", id, status: "ok" });
      socket!.receive({ type: "state", state: { ...emptyState, tempo: "invalid" } });
    });
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unable to synchronize");
  });

  it("rejects a malformed result instead of treating it as success", async () => {
    saveWorkflow([{ id: "transport", type: "text", text: "play and stop" }]);
    await mount();
    const socket = await typeCommand("my command");
    const id = workflowEnvelope(socket!).id;
    await act(async () => {
      socket!.receive({ type: "ack", ids: [id], status: "accepted" });
      socket!.receive({ type: "result", id, status: "pending" });
      socket!.receive({ type: "state", state: emptyState });
    });
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Invalid workflow result");
  });

  it("rejects a protocol error and allows a later command to run", async () => {
    saveWorkflow([{ id: "play", type: "text", text: "play" }]);
    await mount();
    const socket = await typeCommand("my command");
    await act(async () => socket!.receive({ type: "error", code: "BAD_REQUEST", message: "Rejected" }));
    expect(container.querySelector('.error-banner')?.textContent).toContain("BAD_REQUEST: Rejected");
    await typeCommand("stop");
    expect(socket!.send).toHaveBeenCalledTimes(2);
  });

  it("does not allow another command to interleave with a running workflow", async () => {
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "stop", type: "text", text: "stop" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    await typeCommand("set tempo to 100");
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.error-banner')?.textContent).toContain("workflow is still running");
    await completeStep(socket!);
    await completeStep(socket!);
    expect(socket!.send).toHaveBeenCalledTimes(2);
  });

  it("stops and disconnects on an invalid workflow acknowledgement", async () => {
    saveWorkflow([{ id: "play", type: "text", text: "play" }]);
    await mount();
    const socket = await typeCommand("my command");
    await act(async () => socket!.receive({ type: "ack", ids: [], status: "accepted" }));
    expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Invalid workflow acknowledgement");
  });

  it("stops a workflow on disconnect without dispatching remaining actions", async () => {
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "stop", type: "text", text: "stop" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    await act(async () => socket!.close());
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.error-banner')?.textContent).toContain("connection lost during workflow");
  });

  it("reports the actual send failure and does not continue the workflow", async () => {
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "stop", type: "text", text: "stop" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    socket!.send.mockImplementationOnce(() => { throw new Error("Send failed"); });
    await completeStep(socket!);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Send failed");
    expect(container.querySelector('.error-banner')?.textContent).toContain("Earlier actions may have completed");
  });

  it("stops on MIDI send errors instead of dispatching subsequent text", async () => {
    const send = vi.fn(() => { throw new Error("MIDI disconnected"); });
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({
      inputs: new Map(), outputs: new Map([["out", { name: "Ableton", send }]]),
    })) });
    saveWorkflow([
      { id: "note", type: "midi", port: "Ableton", message: "note_off", channel: 3, data: 60, value: 0 },
      { id: "play", type: "text", text: "play" },
    ]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const socket = await typeCommand("my command");
    expect(send).toHaveBeenCalledWith([0x82, 60, 0]);
    expect(socket!.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain("MIDI disconnected");
  });

  it("stops if an output disconnects after MIDI preflight", async () => {
    const port = { name: "Ableton", state: "connected", send: vi.fn() };
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({
      inputs: new Map(), outputs: new Map([["out", port]]),
    })) });
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "note", type: "midi", port: "Ableton", message: "note_on", channel: 1, data: 60, value: 100 },
      { id: "stop", type: "text", text: "stop" },
    ]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const socket = await typeCommand("my command");
    port.state = "disconnected";
    await completeStep(socket!);
    expect(port.send).not.toHaveBeenCalled();
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.error-banner')?.textContent).toContain("disconnected");
  });

  it.each(["acknowledgement", "snapshot"])("times out waiting for a workflow %s", async (missing) => {
    vi.useFakeTimers();
    try {
      saveWorkflow([{ id: "transport", type: "text", text: "play and stop" }]);
      await mount();
      const socket = await typeCommand("my command");
      const id = workflowEnvelope(socket!).id;
      if (missing === "snapshot") {
        await act(async () => {
          socket!.receive({ type: "ack", ids: [id], status: "accepted" });
          socket!.receive({ type: "result", id, status: "ok" });
        });
      }
      await act(async () => vi.advanceTimersByTimeAsync(15000));
      expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
      expect(socket!.send).toHaveBeenCalledTimes(1);
      expect(container.querySelector('.error-banner')?.textContent).toContain("timed out");
      await act(async () => vi.advanceTimersByTimeAsync(30000));
      expect(socket!.send).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cleans up the timeout after successful execution", async () => {
    vi.useFakeTimers();
    try {
      saveWorkflow([{ id: "play", type: "text", text: "play" }]);
      await mount();
      const socket = await typeCommand("my command");
      await completeStep(socket!);
      await act(async () => vi.advanceTimersByTimeAsync(20000));
      expect(socket!.readyState).toBe(MockWebSocket.OPEN);
      expect(socket!.send).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain("Workflow completed: my command");
    } finally {
      vi.useRealTimers();
    }
  });

  it("cleans up the timeout after a failed execution", async () => {
    vi.useFakeTimers();
    try {
      saveWorkflow([{ id: "play", type: "text", text: "play" }]);
      await mount();
      const socket = await typeCommand("my command");
      const id = workflowEnvelope(socket!).id;
      await act(async () => {
        socket!.receive({ type: "ack", ids: [id], status: "accepted" });
        socket!.receive({ type: "result", id, status: "error", details: "rejected" });
        socket!.receive({ type: "state", state: emptyState });
      });
      await act(async () => vi.advanceTimersByTimeAsync(20000));
      expect(socket!.readyState).toBe(MockWebSocket.OPEN);
      expect(container.querySelector('.error-banner')?.textContent).toContain("rejected");
      expect(container.querySelector('.error-banner')?.textContent).not.toContain("timed out");
    } finally {
      vi.useRealTimers();
    }
  });

  it("times out and disconnects when the workflow result never arrives", async () => {
    vi.useFakeTimers();
    try {
      saveWorkflow([{ id: "play", type: "text", text: "play" }]);
      await mount();
      const socket = await typeCommand("my command");
      await act(async () => socket!.receive({ type: "ack", ids: [workflowEnvelope(socket!).id], status: "accepted" }));
      await act(async () => vi.advanceTimersByTimeAsync(15000));
      expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
      expect(container.querySelector('.error-banner')?.textContent).toContain("timed out");
    } finally {
      vi.useRealTimers();
    }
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
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unrecognized intent");
  });

  it("reports socket send failures", async () => {
    await mount();
    const socket = await say("play");
    socket!.send.mockImplementationOnce(() => { throw new Error("Send failed"); });
    await say("stop");
    expect(container.querySelector('.error-banner')?.textContent).toContain("Send failed");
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

  it("does not speak a command result by default", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["one"], status: "accepted" });
      socket!.receive({ type: "result", id: "one", status: "ok" });
    });
    expect(tts.speak).not.toHaveBeenCalled();
  });

  it("speaks the error message when a result fails", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ feedbackDelivery: "web-speech" }));
    await mount();
    const socket = await say("mute bass");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["one"], status: "accepted" });
      socket!.receive({ type: "result", id: "one", status: "error", details: { message: "Target track not found" } });
    });
    expect(tts.speak).toHaveBeenCalledWith("Target track not found");
  });

  it("stops speaking results when delivery is off", async () => {
    await mount();
    const delivery = container.querySelector<HTMLSelectElement>("#feedback-delivery")!;
    await act(async () => {
      delivery.value = "off";
      delivery.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["one"], status: "accepted" });
      socket!.receive({ type: "result", id: "one", status: "ok" });
    });
    expect(tts.speak).not.toHaveBeenCalled();
  });

  it("persists independent feedback settings and migrates the old speech toggle", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ speakResponses: false }));
    await mount();
    const level = container.querySelector<HTMLSelectElement>("#feedback-level")!;
    const delivery = container.querySelector<HTMLSelectElement>("#feedback-delivery")!;
    expect(level.value).toBe("minimal");
    expect(delivery.value).toBe("off");
    await act(async () => {
      level.value = "detailed";
      level.dispatchEvent(new Event("change", { bubbles: true }));
      delivery.value = "aria";
      delivery.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!))
      .toMatchObject({ feedbackLevel: "detailed", feedbackDelivery: "aria" });
    await act(async () => root.unmount());
    root = createRoot(container);
    await mount();
    expect(container.querySelector<HTMLSelectElement>("#feedback-level")?.value).toBe("detailed");
    expect(container.querySelector<HTMLSelectElement>("#feedback-delivery")?.value).toBe("aria");
    expect(container.querySelector(".transcript-box")?.getAttribute("aria-live")).toBe("polite");
    expect(container.querySelector(".activity-list")?.hasAttribute("aria-live")).not.toBe(true);
  });

  it("changes verbosity and delivery immediately without affecting command execution", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ feedbackDelivery: "web-speech" }));
    await mount();
    const socket = await say("mute bass");
    const level = container.querySelector<HTMLSelectElement>("#feedback-level")!;
    const delivery = container.querySelector<HTMLSelectElement>("#feedback-delivery")!;
    tts.speak.mockClear();
    await act(async () => {
      level.value = "detailed";
      level.dispatchEvent(new Event("change", { bubbles: true }));
      socket!.receive({ type: "ack", ids: ["one"], status: "accepted" });
    });
    await act(async () => socket!.receive({ type: "result", id: "one", status: "ok" }));
    expect(tts.speak).toHaveBeenCalledWith("Muted bass");
    await act(async () => {
      delivery.value = "off";
      delivery.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(tts.cancel).toHaveBeenCalled();
    expect(container.querySelector(".transcript-box")?.getAttribute("aria-live")).toBe("off");
    tts.speak.mockClear();
    const next = await say("play");
    await act(async () => {
      next!.receive({ type: "ack", ids: ["two"], status: "accepted" });
      next!.receive({ type: "result", id: "two", status: "ok" });
    });
    expect(tts.speak).not.toHaveBeenCalled();
    expect(JSON.parse(next!.send.mock.calls.at(-1)![0]).payload[0].intent.action).toBe("play");
  });

  it("shows a useful message when browser speech is unavailable", async () => {
    tts.supported = false;
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ feedbackDelivery: "web-speech" }));
    await mount();
    expect(container.textContent).toContain("browser's voice is unavailable");
  });

  it("announces results and errors through ARIA without browser speech or duplicate live regions", async () => {
    await mount();
    const socket = await say("play");
    const delivery = container.querySelector<HTMLSelectElement>("#feedback-delivery")!;
    await act(async () => {
      delivery.value = "aria";
      delivery.dispatchEvent(new Event("change", { bubbles: true }));
    });
    tts.speak.mockClear();
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["one"], status: "accepted" });
      socket!.receive({ type: "result", id: "one", status: "error", details: { message: "Live rejected it" } });
      await new Promise((resolve) => setTimeout(resolve, 70));
    });
    const region = container.querySelector(".visually-hidden[role=status]")!;
    expect(region.textContent).toBe("Live rejected it");
    expect(tts.speak).not.toHaveBeenCalled();
    expect(container.querySelector(".error-banner")?.getAttribute("role")).toBe("group");
    expect(container.querySelector(".topbar-status")?.hasAttribute("aria-live")).toBe(false);
    expect(container.querySelector(".activity-list")?.hasAttribute("aria-live")).toBe(false);
  });

  it("silences error and connection feedback when level is none", async () => {
    await mount();
    const level = container.querySelector<HTMLSelectElement>("#feedback-level")!;
    await act(async () => {
      level.value = "none";
      level.dispatchEvent(new Event("change", { bubbles: true }));
    });
    tts.speak.mockClear();
    const socket = await say("play");
    await act(async () => socket!.receive({ type: "error", code: "BAD_REQUEST", message: "Rejected" }));
    expect(container.querySelector(".error-banner")?.textContent).toContain("Rejected");
    expect(tts.speak).not.toHaveBeenCalled();
    expect(container.querySelector(".visually-hidden[role=status]")?.textContent).toBe("");
  });

  it("does not speak repeated application errors", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ feedbackDelivery: "web-speech" }));
    await mount();
    await typeCommand("nonsense foo");
    await typeCommand("nonsense foo");
    expect(container.querySelector(".error-banner")?.textContent).toContain("Unrecognized intent");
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
    expect(container.querySelector('.error-banner')?.textContent ?? "").not.toContain("Unable to synchronize");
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
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unable to synchronize");
    const sent = socket!.send.mock.calls.length;
    await typeCommand("play");
    expect(socket!.send).toHaveBeenCalledTimes(sent);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unable to synchronize");
    await act(async () => socket!.receive({ type: "state", state }));
    expect(container.textContent).toContain("120 BPM");
    expect(container.querySelector('.error-banner')).toBeNull();
    await act(async () => socket!.receiveRaw("{"));
    await typeCommand("play");
    expect(socket!.send).toHaveBeenCalledTimes(sent);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unable to synchronize");
  });

  it("rejects commands until a valid initial snapshot arrives and after reconnect", async () => {
    await mount();
    await act(async () => speech.final?.({ provider: "web-speech", segments: [{ transcript: "play" }] }));
    const socket = MockWebSocket.instances.at(-1)!;
    await act(async () => socket.open(false));
    expect(socket.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain("fresh Ableton session snapshot");
    await typeCommand("stop");
    expect(socket.send).not.toHaveBeenCalled();
    await act(async () => socket.receive({ type: "state", state: { tracks: [] } }));
    await typeCommand("play");
    expect(socket.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unable to synchronize");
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
