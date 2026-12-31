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

describe("AppController - Live session state", () => {
  let container: HTMLDivElement;
  let root: Root;
  const { mount, connect, say, typeCommand, enterPairingCode } =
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

  it("shows a QR code for the phone setup page and its CA fingerprint until the connection ends", async () => {
    await mount();
    const socket = await say("play");
    expect(container.querySelector(".lan-bootstrap-section")).toBeNull();
    await act(async () => {
      socket!.receive({ type: "lanBootstrap", url: "http://192.168.1.20:39039/", fingerprint: "AB:CD:EF" });
    });
    const qr = container.querySelector<HTMLImageElement>("img.lan-bootstrap-qr");
    expect(qr?.getAttribute("alt")).toContain("http://192.168.1.20:39039/");
    expect(qr?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
    expect(container.textContent).toContain("CA fingerprint: AB:CD:EF");
    await act(async () => {
      socket!.onclose?.({ code: 1006, reason: "" });
    });
    expect(container.querySelector(".lan-bootstrap-section")).toBeNull();
  });

  it("omits the fingerprint line when Live announces the setup page without one", async () => {
    await mount();
    const socket = await say("play");
    await act(async () => {
      socket!.receive({ type: "lanBootstrap", url: "http://192.168.1.20:39039/" });
    });
    expect(container.querySelector("img.lan-bootstrap-qr")).not.toBeNull();
    expect(container.textContent).not.toContain("CA fingerprint");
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
    await enterPairingCode();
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

  it("opens the first-visit tour only after the install prompt has been closed", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ rememberDevice: false }));
    await mount();
    await connect();
    const socket = MockWebSocket.instances.at(-1)!;
    await act(async () => socket.open(false));
    socket.authError = "invalid_code";
    await enterPairingCode();

    const installDialog = () => container.querySelector("#script-install-title")!.closest("dialog")!;
    expect(installDialog().open).toBe(true);
    expect(container.querySelector(".app-tour")).toBeNull();

    const close = Array.from(installDialog().querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Close")!;
    await act(async () => close.click());
    expect(installDialog().open).toBe(false);
    expect(container.querySelector(".app-tour")).not.toBeNull();
  });

  it("prompts for the Remote Script on an unpaired first visit without opening a socket", async () => {
    await mount();
    const installDialog = container.querySelector("#script-install-title")!.closest("dialog")!;
    expect(installDialog.open).toBe(true);
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(container.querySelector(".app-tour")).toBeNull();
  });

  it("tries musicmantra.local after every localhost port refuses, with no manual host field", async () => {
    await mount();
    expect(container.querySelector("#phone-host")).toBeNull();
    vi.useFakeTimers();
    await connect();
    expect(MockWebSocket.instances[0]!.url).toBe("ws://localhost:39031");
    for (let attempt = 0; attempt < 8; attempt++) {
      await act(async () => {
        MockWebSocket.instances.at(-1)!.close();
        vi.advanceTimersByTime(attempt % 8 === 7 ? 1_000 : 1);
      });
    }
    expect(MockWebSocket.instances.at(-1)!.url).toBe("ws://musicmantra.local:39031");
    vi.useRealTimers();
  });
});
