import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWakeWord } from "@/hooks/useWakeWord";

const detector = vi.hoisted(() => ({
  instances: [] as Array<{
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    stopAndWait: ReturnType<typeof vi.fn>;
    emit: (event: "wake" | "ready" | "error", value?: unknown) => void;
  }>,
}));

vi.mock("@/domains/speech/WakeWordDetector", () => ({
  WakeWordDetector: class {
    private listeners: Record<string, Array<(value?: unknown) => void>> = {};
    start = vi.fn();
    stop = vi.fn();
    stopAndWait = vi.fn(() => Promise.resolve());
    constructor() {
      detector.instances.push({
        start: this.start,
        stop: this.stop,
        stopAndWait: this.stopAndWait,
        emit: (event, value) => this.listeners[event]?.forEach((callback) => callback(value)),
      });
    }
    on(event: string, callback: (value?: unknown) => void) {
      (this.listeners[event] ??= []).push(callback);
    }
    off(event: string, callback: (value?: unknown) => void) {
      this.listeners[event] = (this.listeners[event] ?? []).filter((listener) => listener !== callback);
    }
    static waitForPendingStartup() { return Promise.resolve(); }
  },
}));

let hook: ReturnType<typeof useWakeWord> | undefined;
let onWake: ReturnType<typeof vi.fn<() => void>>;
let onReady: ReturnType<typeof vi.fn<() => void>>;
let onAutoStart: ReturnType<typeof vi.fn<() => void>>;
let onError: ReturnType<typeof vi.fn<(cause: Error) => void>>;

function Harness(props: {
  listeningEnabled: boolean;
  available: boolean;
  isPaused: () => boolean;
  canCapture: () => boolean;
}) {
  hook = useWakeWord({
    listeningEnabled: props.listeningEnabled,
    hotword: "bumblebee",
    available: props.available,
    hasRecognition: () => true,
    isPaused: props.isPaused,
    canCapture: props.canCapture,
    onWake,
    onReady,
    onAutoStart,
    onError,
  });
  return null;
}

describe("useWakeWord", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    detector.instances = [];
    onWake = vi.fn();
    onReady = vi.fn();
    onAutoStart = vi.fn();
    onError = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const render = (props: Partial<Parameters<typeof Harness>[0]> = {}) => act(async () => root.render(createElement(Harness, {
    listeningEnabled: true,
    available: true,
    isPaused: () => false,
    canCapture: () => true,
    ...props,
  })));

  it("constructs and starts listening once enabled and available", async () => {
    await render();
    expect(detector.instances).toHaveLength(1);
    expect(detector.instances[0].start).toHaveBeenCalledOnce();
    expect(onAutoStart).toHaveBeenCalledOnce();
  });

  it("does not construct a detector while disabled or unavailable", async () => {
    await render({ listeningEnabled: false });
    expect(detector.instances).toHaveLength(0);
    await render({ available: false });
    expect(detector.instances).toHaveLength(0);
  });

  it("does not auto-start while paused", async () => {
    await render({ isPaused: () => true });
    expect(detector.instances[0].start).not.toHaveBeenCalled();
    expect(onAutoStart).not.toHaveBeenCalled();
  });

  it("does not auto-start while a capture is already underway", async () => {
    await render({ canCapture: () => false });
    expect(detector.instances[0].start).not.toHaveBeenCalled();
    expect(onAutoStart).not.toHaveBeenCalled();
  });

  it("forwards wake events and suppresses ready while paused", async () => {
    let paused = false;
    await render({ isPaused: () => paused });
    const instance = detector.instances[0];

    await act(async () => instance.emit("wake"));
    expect(onWake).toHaveBeenCalledOnce();

    paused = true;
    await act(async () => instance.emit("ready"));
    expect(onReady).not.toHaveBeenCalled();

    paused = false;
    await act(async () => instance.emit("ready"));
    expect(onReady).toHaveBeenCalledOnce();
  });

  it("forwards detector errors", async () => {
    await render();
    const error = new Error("mic unavailable");
    await act(async () => detector.instances[0].emit("error", error));
    expect(onError).toHaveBeenCalledWith(error);
  });

  it("stops listening when disabled after being enabled", async () => {
    await render();
    const instance = detector.instances[0];
    await render({ listeningEnabled: false });
    expect(instance.stop).toHaveBeenCalled();
  });

  it("exposes imperative start/stop/stopAndWait that reach the live detector", async () => {
    await render();
    const instance = detector.instances[0];
    await act(async () => hook!.start());
    expect(instance.start).toHaveBeenCalledTimes(2);
    await act(async () => hook!.stop());
    expect(instance.stop).toHaveBeenCalledOnce();
    await act(async () => { await hook!.stopAndWait(); });
    expect(instance.stopAndWait).toHaveBeenCalledOnce();
  });
});
