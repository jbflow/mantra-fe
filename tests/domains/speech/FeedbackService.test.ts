import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Intent } from "musical-intent-protocol";
import { FeedbackService, type FeedbackDelivery, type FeedbackLevel } from "@/domains/speech/FeedbackService";
import { TtsService } from "@/domains/speech/TtsService";
import * as resultSpeech from "@/domains/speech/ResultSpeech";

const intent: Intent = { domain: "structure", intent: { action: "mute", target: { track_name: "Bass" } } };

describe("feedback delivery", () => {
  let region: HTMLDivElement;
  let service: FeedbackService;
  let speak: ReturnType<typeof vi.fn>;
  let cancel: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    speak = vi.fn();
    cancel = vi.fn();
    vi.stubGlobal("speechSynthesis", { speak, cancel });
    vi.stubGlobal("SpeechSynthesisUtterance", class {
      constructor(public text: string) {}
    });
    region = document.createElement("div");
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    document.body.append(region);
    service = new FeedbackService(new TtsService(), region);
  });

  afterEach(() => {
    service.clear();
    region.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  for (const level of ["none", "minimal", "detailed"] as FeedbackLevel[]) {
    for (const delivery of ["off", "aria", "web-speech"] as FeedbackDelivery[]) {
      it(`${level} / ${delivery}`, () => {
        service.configure(level, delivery);
        const describe = vi.spyOn(resultSpeech, "describeResult");
        service.emit({ type: "result", intent, status: "ok", details: undefined });
        vi.advanceTimersByTime(50);
        const text = level === "minimal" ? "Muted" : "Muted Bass";
        const enabled = level !== "none" && delivery !== "off";
        expect(describe).toHaveBeenCalledTimes(enabled ? 1 : 0);
        expect(region.textContent).toBe(enabled && delivery === "aria" ? text : "");
        expect(speak).toHaveBeenCalledTimes(enabled && delivery === "web-speech" ? 1 : 0);
        if (enabled && delivery === "web-speech") expect(speak.mock.calls[0][0].text).toBe(text);
      });
    }
  }

  it("clears queued ARIA and browser speech when settings change", () => {
    service.configure("detailed", "aria");
    service.emit({ type: "result", intent, status: "ok", details: undefined });
    service.emit({ type: "error", message: "Device not found" });
    vi.advanceTimersByTime(50);
    expect(region.textContent).toBe("Muted Bass");
    service.configure("detailed", "web-speech");
    expect(region.textContent).toBe("");
    vi.runAllTimers();
    expect(region.textContent).toBe("");
    service.emit({ type: "error", message: "Device not found" });
    expect(speak).not.toHaveBeenCalled();
    service.emit({ type: "result", intent, status: "ok", details: undefined });
    expect(speak.mock.calls[0][0].text).toBe("Muted Bass");
    service.configure("none", "web-speech");
    expect(cancel).toHaveBeenCalledTimes(3);
    service.emit({ type: "error", message: "Another error" });
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it("queues repeated announcements and clears pending timers on disposal", () => {
    service.configure("minimal", "aria");
    service.emit({ type: "result", intent, status: "ok", details: undefined });
    service.emit({ type: "result", intent, status: "ok", details: undefined });
    vi.advanceTimersByTime(50);
    expect(region.textContent).toBe("Muted");
    vi.advanceTimersByTime(1200);
    expect(region.textContent).toBe("");
    vi.advanceTimersByTime(50);
    expect(region.textContent).toBe("Muted");
    service.emit({ type: "error", message: "Failure" });
    service.clear();
    vi.runAllTimers();
    expect(region.textContent).toBe("");
  });

  it("does not fall back to ARIA when browser speech is unsupported", () => {
    vi.stubGlobal("speechSynthesis", undefined);
    service = new FeedbackService(new TtsService(), region);
    service.configure("minimal", "web-speech");
    service.emit({ type: "result", intent, status: "ok", details: undefined });
    vi.runAllTimers();
    expect(speak).not.toHaveBeenCalled();
    expect(region.textContent).toBe("");
  });

  it("speaks only matched command results, not infrastructure notifications", () => {
    const parameter: Intent = { domain: "parameters", intent: { action: "set", target: { track_name: "Bass", device_name: "Filter", parameter_name: "Cutoff" }, amount: 200, unit: "hz" } };
    service.configure("minimal", "web-speech");
    service.emit({ type: "result", intent: parameter, status: "error", details: "Not found" });
    const first = speak.mock.calls[0][0] as SpeechSynthesisUtterance;
    first.onend?.({} as SpeechSynthesisEvent);
    expect(speak.mock.calls[0][0].text).toBe("Not found");
    service.configure("detailed", "web-speech");
    service.emit({ type: "result", intent: parameter, status: "ok", details: undefined });
    const second = speak.mock.calls[1][0] as SpeechSynthesisUtterance;
    second.onend?.({} as SpeechSynthesisEvent);
    service.emit({ type: "result", intent: parameter, status: "error", details: "Not found" });
    service.emit({ type: "connection", status: "reconnecting" });
    service.emit({ type: "error", message: "Microphone error" });
    service.emit({ type: "result", status: "error", details: "Unknown response" });
    expect(speak.mock.calls.map(([utterance]) => utterance.text)).toEqual([
      "Not found", "Set Cutoff on Filter on Bass 200 hz",
      "Could not set Cutoff on Filter on Bass 200 hz: Not found",
    ]);
  });

  it("announces a failed connection in ARIA at minimal and detailed levels", () => {
    service.configure("minimal", "aria");
    service.emit({ type: "connection", status: "failed" });
    vi.advanceTimersByTime(50);
    expect(region.textContent).toBe("Ableton connection failed");
    service.configure("detailed", "aria");
    service.emit({ type: "connection", status: "failed" });
    vi.advanceTimersByTime(50);
    expect(region.textContent).toBe("Could not connect to Ableton Live");
  });

  it("retains ARIA announcements for connection and application errors", () => {
    service.configure("minimal", "aria");
    service.emit({ type: "connection", status: "connected" });
    service.emit({ type: "error", message: "Microphone error" });
    vi.advanceTimersByTime(50);
    expect(region.textContent).toBe("Ableton connected");
    vi.advanceTimersByTime(1250);
    expect(region.textContent).toBe("Microphone error");
    expect(speak).not.toHaveBeenCalled();
  });
});
