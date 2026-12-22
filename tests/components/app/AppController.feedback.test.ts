import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecognitionInput } from "mantra-engine";
import { createAppControllerHarness } from "./testSupport/appControllerHarness";
import { MockWebSocket, resetAppControllerMocks, speech, tts, wake, whisper } from "./testSupport/appControllerMocks";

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

describe("AppController - feedback and accessibility", () => {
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
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ feedbackDelivery: "web-speech", feedbackLevel: "minimal" }));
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
    expect(level.value).toBe("none");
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
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ feedbackLevel: "minimal" }));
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
    const region = container.querySelector("[aria-atomic=true]")!;
    expect(region.textContent).toBe("Live rejected it");
    expect(tts.speak).not.toHaveBeenCalled();
    expect(container.querySelector(".error-banner")?.getAttribute("role")).toBe("alert");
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
    expect(container.querySelector("[aria-atomic=true]")?.textContent).toBe("");
  });

  it("does not speak repeated application errors", async () => {
    window.localStorage.setItem("mantra-fe-preferences", JSON.stringify({ feedbackDelivery: "web-speech" }));
    await mount();
    await typeCommand("nonsense foo");
    await typeCommand("nonsense foo");
    expect(container.querySelector(".error-banner")?.textContent).toContain("Unrecognized intent");
    expect(tts.speak).not.toHaveBeenCalled();
  });

});
