import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecognitionInput } from "mantra-engine";
import { createAppControllerHarness } from "./testSupport/appControllerHarness";
import { emptyState, MockWebSocket, rememberPairedDevice, resetAppControllerMocks, speech, tts, wake, whisper } from "./testSupport/appControllerMocks";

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
import AppController from "@/components/app/AppController";

describe("AppController - voice and connection lifecycle", () => {
  let container: HTMLDivElement;
  let root: Root;
  const { mount, connect, toggle, say, enterPairingCode } =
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

  it("propagates voice settings to recognition, wake listening, and saved preferences", async () => {
    await mount();
    await toggle("Listen for wake word");
    const firstDetector = wake.instances[0];
    const phrase = container.querySelector<HTMLSelectElement>("#wake-phrase")!;
    await act(async () => {
      phrase.value = "computer";
      phrase.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(firstDetector.stop).toHaveBeenCalled();
    expect(wake.instances).toHaveLength(2);
    expect(wake.instances[1].start).toHaveBeenCalledOnce();
    expect(container.querySelector(".voice-status")?.textContent).toContain("Preparing");

    const language = container.querySelector<HTMLSelectElement>("#speech-language")!;
    await act(async () => {
      language.value = "en-US";
      language.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(speech.initialize).toHaveBeenCalledTimes(2);
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!))
      .toMatchObject({ wakePhrase: "computer", language: "en-US" });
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
    await connect();
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(wake.instances).toHaveLength(1);
    const detector = wake.instances[0];
    expect(detector.start).toHaveBeenCalledOnce();
    await act(async () => MockWebSocket.instances[0].open(false));
    await act(async () => {
      const code = container.querySelector<HTMLInputElement>("dialog #pairing-code")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(code, "123456");
      code.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector<HTMLFormElement>("dialog form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    const connectedSocket = MockWebSocket.instances[0];
    await act(async () => connectedSocket.open(false));
    expect(container.querySelector(".topbar-status")?.textContent).toContain("connecting");
    await act(async () => connectedSocket.receive({ type: "state", state: emptyState }));
    expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");
    await toggle("Listen for wake word");
    expect(detector.stop).toHaveBeenCalled();
    await act(async () => container.querySelectorAll<HTMLButtonElement>(".endpoint-control button")[1].click());
    expect(container.querySelector(".topbar-status")?.textContent).toContain("disconnected");
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!)).toMatchObject({ autoListen: true });
    await act(async () => root.unmount());
    const connectionsBeforeRestart = MockWebSocket.instances.length;
    root = createRoot(container);
    await mount();
    expect(MockWebSocket.instances.length).toBeGreaterThan(connectionsBeforeRestart);
    expect(wake.instances).toHaveLength(2);
  });

  it("connects on load only when this browser is already paired", async () => {
    await mount();
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(container.querySelector(".topbar-status")?.textContent).toContain("disconnected");
  });

  it("connects automatically without changing the wake-word preference", async () => {
    await rememberPairedDevice();
    await mount();
    const connections = MockWebSocket.instances.length;
    expect(connections).toBeGreaterThan(0);
    expect(wake.instances).toHaveLength(0);
    await toggle("Auto-start listening");
    expect(wake.instances).toHaveLength(1);
    expect(MockWebSocket.instances).toHaveLength(connections);
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!)).toMatchObject({ autoListen: true });
    await toggle("Auto-start listening");
    expect(JSON.parse(window.localStorage.getItem("mantra-fe-preferences")!)).toMatchObject({ autoListen: false });
  });

  it("retries an unavailable Live connection and waits for a new snapshot", async () => {
    vi.useFakeTimers();
    try {
      await mount();
      await connect();
      const initialCount = MockWebSocket.instances.length;
      const first = MockWebSocket.instances.at(-1)!;
      await act(async () => first.close());
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(MockWebSocket.instances).toHaveLength(initialCount + 1);
      const second = MockWebSocket.instances.at(-1)!;
      await act(async () => second.open(false));
      await enterPairingCode();
      expect(container.querySelector(".topbar-status")?.textContent).toContain("connecting");
      await act(async () => second.receive({ type: "state", state: emptyState }));
      expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");
      await act(async () => second.close());
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(MockWebSocket.instances).toHaveLength(initialCount + 2);
      await act(async () => MockWebSocket.instances.at(-1)!.open());
      expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers empty wake captures without duplicate recognition sessions", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ autoListen: true }));
    await mount();
    const connections = MockWebSocket.instances.length;
    const detector = wake.instances[0];
    await act(async () => { detector.wake?.(); detector.wake?.(); });
    expect(speech.start).toHaveBeenCalledOnce();
    expect(speech.start).toHaveBeenCalledWith({ initialSilenceTimeoutMs: 8000 });
    await act(async () => speech.status?.({ state: "ready" }));
    expect(detector.start).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("needs attention");
    await act(async () => detector.wake?.());
    expect(speech.start).toHaveBeenCalledTimes(2);
    expect(MockWebSocket.instances).toHaveLength(connections);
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

  it("reconnects through DawSocket when the user selects Reconnect", async () => {
    await mount();
    await say("play");
    const connections = MockWebSocket.instances.length;
    const reconnect = container.querySelector<HTMLButtonElement>(".endpoint-control button")!;

    await act(async () => reconnect.click());

    const nextSocket = MockWebSocket.instances.at(-1)!;
    expect(MockWebSocket.instances).toHaveLength(connections + 1);
    await act(async () => nextSocket.open());
    expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");
  });

  it("pairs automatically once and reconnects on startup without an address or PIN", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({
      engineUrl: "ws://192.168.1.2:4321", autoConnect: false, rememberDevice: false
    }));
    await act(async () => root.render(createElement(AppController)));
    await connect();
    const initial = MockWebSocket.instances.at(-1)!;
    expect(initial.url).toBe("ws://localhost:39031");
    expect(container.querySelector("#engine-url")).toBeNull();
    await act(async () => initial.open());

    const pairing = container.querySelector<HTMLInputElement>("dialog #pairing-code")!;
    const setCode = async (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(pairing, value);
      pairing.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const submit = async () => act(async () => pairing.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    const count = MockWebSocket.instances.length;
    await setCode("123");
    await submit();
    expect(MockWebSocket.instances).toHaveLength(count);
    expect(initial.authRequests).toHaveLength(0);
    await setCode("123456");
    await submit();
    expect(initial.authRequests[0]).toMatchObject({ type: "pair_request", code: "123456", remember: true });
    expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");

    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(createElement(AppController)));
    const reconnected = MockWebSocket.instances.at(-1)!;
    await act(async () => reconnected.open());
    expect(reconnected.authRequests[0]).toMatchObject({ type: "device_auth" });
    expect(reconnected.authRequests[0]).not.toHaveProperty("code");
    expect(container.querySelector(".topbar-status")?.textContent).toContain("connected");
  });

  it("keeps the pairing popup open with the rejection and reconnects on Try again", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ autoConnect: true, rememberDevice: false }));
    await mount();
    await connect();
    const first = MockWebSocket.instances.at(-1)!;
    await act(async () => first.open(false));
    expect(container.querySelector<HTMLDialogElement>("dialog")?.open).toBe(true);
    first.authError = "invalid_code";
    await enterPairingCode();
    expect(first.authRequests[0]).toMatchObject({ type: "pair_request", code: "123456" });
    expect(container.querySelector(".pairing-error")?.textContent).toContain("rejected the pairing code");
    expect(container.querySelector("dialog #pairing-code")).toBeNull();

    const tryAgain = Array.from(container.querySelectorAll<HTMLButtonElement>("dialog button"))
      .find((button) => button.textContent === "Try again")!;
    await act(async () => tryAgain.click());
    const retry = MockWebSocket.instances.at(-1)!;
    expect(retry).not.toBe(first);
    await act(async () => retry.open(false));
    expect(container.querySelector(".pairing-error")).toBeNull();
    expect(container.querySelector("dialog #pairing-code")).not.toBeNull();
  });

});
