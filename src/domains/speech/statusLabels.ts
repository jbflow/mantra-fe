import type { RecognitionEngineId, RecognitionState } from "./SpeechRecognitionEngine";

export type VoiceStatus = "idle" | "preparing" | "wake" | "recording" | "processing" | "error";

export const describeVoiceStatus = (status: VoiceStatus, wakePhrase: string) => {
  switch (status) {
    case "wake": return `Wake word: ${wakePhrase}`;
    case "preparing": return "Preparing wake-word listening";
    case "recording": return "Listening for a command";
    case "processing": return "Sending command";
    case "error": return "Voice input needs attention";
    default: return "Press to speak";
  }
};

type RecognitionDescription = {
  engine: RecognitionEngineId;
  status: RecognitionState;
  modelLabel: string | undefined;
  progress: number;
  device: string;
};

const describeWhisper = ({ status, modelLabel, progress, device }: RecognitionDescription) => {
  switch (status) {
    case "loading": return `Loading ${modelLabel ?? "Whisper"} model (${progress}%)`;
    case "ready": return `Local Whisper ready${device ? ` (${device})` : ""}`;
    case "listening": return "Listening with local Whisper";
    case "transcribing": return "Transcribing locally…";
    default: return "Local Whisper needs attention";
  }
};

const describeBrowser = (status: RecognitionState) => {
  switch (status) {
    case "ready": return "Browser speech recognition ready";
    case "listening": return "Listening with browser speech recognition";
    case "transcribing": return "Finishing browser speech recognition";
    case "error": return "Browser speech recognition needs attention";
    default: return "Preparing browser speech recognition";
  }
};

export const describeRecognitionStatus = (description: RecognitionDescription) =>
  description.engine === "whisper" ? describeWhisper(description) : describeBrowser(description.status);
