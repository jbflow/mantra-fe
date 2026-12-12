import { describe, expect, it } from "vitest";
import { describeRecognitionStatus, describeVoiceStatus } from "@/domains/speech/statusLabels";

describe("describeVoiceStatus", () => {
  it.each([
    ["wake", "Wake word: jarvis"],
    ["preparing", "Preparing wake-word listening"],
    ["recording", "Listening for a command"],
    ["processing", "Sending command"],
    ["error", "Voice input needs attention"],
    ["idle", "Press to speak"]
  ] as const)("describes %s", (status, label) => {
    expect(describeVoiceStatus(status, "jarvis")).toBe(label);
  });
});

describe("describeRecognitionStatus", () => {
  const whisper = { engine: "whisper" as const, modelLabel: "Tiny", progress: 40, device: "webgpu" };
  const browser = { engine: "web-speech" as const, modelLabel: undefined, progress: 0, device: "" };

  it("describes Whisper loading with model and progress", () => {
    expect(describeRecognitionStatus({ ...whisper, status: "loading" })).toBe("Loading Tiny model (40%)");
    expect(describeRecognitionStatus({ ...whisper, modelLabel: undefined, status: "loading" })).toBe("Loading Whisper model (40%)");
  });

  it("describes the other Whisper states", () => {
    expect(describeRecognitionStatus({ ...whisper, status: "ready" })).toBe("Local Whisper ready (webgpu)");
    expect(describeRecognitionStatus({ ...whisper, device: "", status: "ready" })).toBe("Local Whisper ready");
    expect(describeRecognitionStatus({ ...whisper, status: "listening" })).toBe("Listening with local Whisper");
    expect(describeRecognitionStatus({ ...whisper, status: "transcribing" })).toBe("Transcribing locally…");
    expect(describeRecognitionStatus({ ...whisper, status: "error" })).toBe("Local Whisper needs attention");
  });

  it("describes browser recognition states", () => {
    expect(describeRecognitionStatus({ ...browser, status: "ready" })).toBe("Browser speech recognition ready");
    expect(describeRecognitionStatus({ ...browser, status: "listening" })).toBe("Listening with browser speech recognition");
    expect(describeRecognitionStatus({ ...browser, status: "transcribing" })).toBe("Finishing browser speech recognition");
    expect(describeRecognitionStatus({ ...browser, status: "error" })).toBe("Browser speech recognition needs attention");
    expect(describeRecognitionStatus({ ...browser, status: "loading" })).toBe("Preparing browser speech recognition");
  });
});
