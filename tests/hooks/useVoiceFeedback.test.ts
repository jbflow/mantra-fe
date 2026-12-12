import { act, createElement, useCallback, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/domains/preferences";
import type { FeedbackDelivery, FeedbackEvent } from "@/domains/speech/FeedbackService";
import type { RecognitionEvents } from "@/domains/speech/SpeechRecognitionEngine";
import { useFeedback } from "@/hooks/useFeedback";
import { useVoice } from "@/hooks/useVoice";

const recognition = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  status: (state: "ready" | "listening" | "transcribing"): void => { throw new Error(`Unexpected status: ${state}`); },
  final: (text: string): void => { throw new Error(`Unexpected transcript: ${text}`); },
}));

vi.mock("@/domains/speech/RecognitionService", async () => {
  const { TinyEmitter } = await import("@/domains/shared/TinyEmitter");
  return {
    RecognitionService: class {
      private emitter = new TinyEmitter<RecognitionEvents>();
      on = this.emitter.on;
      off = this.emitter.off;
      constructor() {
        recognition.status = (state) => this.emitter.emit("status", { state });
        recognition.final = (text) => this.emitter.emit("final", {
          provider: "web-speech", segments: [{ transcript: text }],
        });
      }
      async initialize() { recognition.status("ready"); }
      async start() { recognition.start(); recognition.status("listening"); }
      stop() { recognition.stop(); recognition.status("transcribing"); }
      dispose() {}
    },
  };
});

vi.mock("@/domains/speech/WakeWordDetector", () => ({
  WakeWordDetector: class {
    static waitForPendingStartup() { return Promise.resolve(); }
    on() {}
    off() {}
    start() {}
    stop() {}
  },
}));

const processInput = vi.fn(async () => "done" as const);
const report = { error: vi.fn(), clearError: vi.fn(), activity: vi.fn(), fail: vi.fn() };
const preferences = { ...DEFAULT_PREFERENCES, continuousListening: true };
const result: FeedbackEvent = {
  type: "result",
  intent: { domain: "transport", intent: { action: "play" } },
  status: "ok",
  details: undefined,
};

let voice: ReturnType<typeof useVoice>;
let emit: (event: FeedbackEvent) => void;

function Harness({ delivery }: { delivery: FeedbackDelivery }) {
  const voiceRef = useRef<ReturnType<typeof useVoice> | null>(null);
  const pause = useCallback(() => voiceRef.current?.pauseForFeedback() ?? Promise.resolve(), []);
  const resume = useCallback(() => voiceRef.current?.resumeAfterFeedback(), []);
  const feedback = useFeedback("minimal", delivery, pause, resume);
  voice = useVoice({
    enabled: true,
    preferences,
    update: () => {},
    report,
    getLastIntent: () => undefined,
    processInput,
  });
  voiceRef.current = voice;
  emit = feedback.emit;
  return createElement("div", { ref: feedback.regionRef });
}

describe("voice feedback coordination", () => {
  let container: HTMLDivElement;
  let root: Root;
  let speak: ReturnType<typeof vi.fn>;
  let cancel: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    speak = vi.fn();
    cancel = vi.fn();
    vi.stubGlobal("speechSynthesis", { speak, cancel });
    vi.stubGlobal("SpeechSynthesisUtterance", class {
      constructor(public text: string) {}
    });
    recognition.start.mockReset();
    recognition.stop.mockReset();
    processInput.mockClear();
    report.error.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(createElement(Harness, { delivery: "web-speech" })));
    await act(async () => voice.startSpeaking());
    expect(recognition.start).toHaveBeenCalledOnce();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("waits for recognition to stop, ignores late results, then resumes after queued speech", async () => {
    await act(async () => {
      emit(result);
      emit(result);
      recognition.final("the assistant's voice");
    });
    expect(recognition.stop).toHaveBeenCalledOnce();
    expect(speak).not.toHaveBeenCalled();
    expect(processInput).not.toHaveBeenCalled();

    await act(async () => recognition.status("ready"));
    expect(speak).toHaveBeenCalledTimes(1);
    await act(async () => recognition.final("the assistant's voice"));
    expect(processInput).not.toHaveBeenCalled();
    await act(async () => speak.mock.calls[0][0].onend());
    expect(speak).toHaveBeenCalledTimes(2);
    expect(recognition.start).toHaveBeenCalledOnce();
    await act(async () => speak.mock.calls[1][0].onend());
    expect(recognition.start).toHaveBeenCalledTimes(2);
    await act(async () => recognition.final("user command"));
    expect(processInput).toHaveBeenCalledOnce();
  });

  it("resumes after synthesis errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => emit(result));
    await act(async () => recognition.status("ready"));
    await act(async () => speak.mock.calls[0][0].onerror({ error: "audio-busy" }));
    expect(recognition.start).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("cancels while recognition is stopping without processing a late final or restarting early", async () => {
    await act(async () => emit(result));
    await act(async () => root.render(createElement(Harness, { delivery: "off" })));
    await act(async () => recognition.final("late result"));
    expect(processInput).not.toHaveBeenCalled();
    expect(recognition.start).toHaveBeenCalledOnce();
    await act(async () => recognition.status("ready"));
    expect(speak).not.toHaveBeenCalled();
    expect(recognition.start).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalled();
  });

  it("cancels active speech and resumes without accepting stale synthesis callbacks", async () => {
    await act(async () => emit(result));
    await act(async () => recognition.status("ready"));
    const utterance = speak.mock.calls[0][0];
    await act(async () => root.render(createElement(Harness, { delivery: "off" })));
    expect(recognition.start).toHaveBeenCalledTimes(2);
    await act(async () => utterance.onend());
    expect(recognition.start).toHaveBeenCalledTimes(2);
  });

  it("waits for command processing before restarting if speech finishes first", async () => {
    let finish!: (value: "done") => void;
    processInput.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => {
      recognition.final("play");
      recognition.status("ready");
      emit(result);
    });
    expect(speak).toHaveBeenCalledOnce();
    await act(async () => speak.mock.calls[0][0].onend());
    expect(recognition.start).toHaveBeenCalledOnce();
    await act(async () => finish("done"));
    expect(recognition.start).toHaveBeenCalledTimes(2);
  });

  it("restarts once recognition is ready if command processing finishes first", async () => {
    await act(async () => {
      recognition.status("transcribing");
      recognition.final("play");
    });
    expect(processInput).toHaveBeenCalledOnce();
    expect(recognition.start).toHaveBeenCalledOnce();
    await act(async () => recognition.status("ready"));
    expect(recognition.start).toHaveBeenCalledTimes(2);
  });
});
