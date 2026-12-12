import type { FeedbackDelivery, FeedbackLevel } from "@/domains/speech/FeedbackService";
import {
  WHISPER_MODELS,
  type RecognitionEngineId,
  type WhisperModelId
} from "@/domains/speech/SpeechRecognitionEngine";

export const PREFERENCES_STORAGE_KEY = "mantra-fe-preferences";

export const WAKE_PHRASES = ["bumblebee", "computer", "jarvis"] as const;
export type WakePhrase = (typeof WAKE_PHRASES)[number];

export type Preferences = {
  wakePhrase: WakePhrase;
  language: string;
  recognitionEngine: RecognitionEngineId;
  whisperModel: WhisperModelId;
  engineUrl: string;
  pairingToken: string;
  midiNote: number;
  feedbackLevel: FeedbackLevel;
  feedbackDelivery: FeedbackDelivery;
  autoConnect: boolean;
  autoListen: boolean;
  continuousListening: boolean;
};

export const DEFAULT_PREFERENCES: Preferences = {
  wakePhrase: "bumblebee",
  language: "en-US",
  recognitionEngine: "web-speech",
  whisperModel: WHISPER_MODELS[0].id,
  engineUrl: "ws://localhost:39031",
  pairingToken: "",
  midiNote: 60,
  feedbackLevel: "minimal",
  feedbackDelivery: "off",
  autoConnect: false,
  autoListen: false,
  continuousListening: false
};

const FEEDBACK_LEVELS: readonly FeedbackLevel[] = ["none", "minimal", "detailed"];
const FEEDBACK_DELIVERIES: readonly FeedbackDelivery[] = ["off", "aria", "web-speech"];
const RECOGNITION_ENGINES: readonly RecognitionEngineId[] = ["web-speech", "whisper"];

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined =>
  allowed.find((candidate) => candidate === value);

const nonEmptyString = (value: unknown) => (typeof value === "string" && value ? value : undefined);
const boolean = (value: unknown) => (typeof value === "boolean" ? value : undefined);

/** Parses stored preferences, keeping only valid fields. Throws on malformed JSON. */
export const parsePreferences = (serialized: string | null): Partial<Preferences> => {
  const raw = JSON.parse(serialized ?? "null") as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object") return {};
  const feedbackDelivery = oneOf(FEEDBACK_DELIVERIES, raw.feedbackDelivery) ??
    (typeof raw.speakResponses === "boolean" ? (raw.speakResponses ? "web-speech" : "off") : undefined);
  const parsed: Partial<Preferences> = {
    wakePhrase: oneOf(WAKE_PHRASES, raw.wakePhrase),
    language: nonEmptyString(raw.language),
    recognitionEngine: oneOf(RECOGNITION_ENGINES, raw.recognitionEngine),
    whisperModel: WHISPER_MODELS.find((model) => model.id === raw.whisperModel)?.id,
    engineUrl: nonEmptyString(raw.engineUrl),
    pairingToken: typeof raw.pairingToken === "string" ? raw.pairingToken : undefined,
    midiNote: typeof raw.midiNote === "number" ? raw.midiNote : undefined,
    feedbackLevel: oneOf(FEEDBACK_LEVELS, raw.feedbackLevel),
    feedbackDelivery,
    autoConnect: boolean(raw.autoConnect),
    autoListen: boolean(raw.autoListen),
    continuousListening: boolean(raw.continuousListening)
  };
  return Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== undefined));
};
