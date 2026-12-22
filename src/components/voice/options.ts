import type { SelectOption } from "@/components/shared/SelectField";
import { WHISPER_MODELS, type RecognitionEngineId } from "@/domains/speech/SpeechRecognitionEngine";
import type { FeedbackDelivery, FeedbackLevel } from "@/domains/speech/FeedbackService";
import type { WakePhrase } from "@/domains/preferences";

export const WAKE_PHRASE_OPTIONS: SelectOption<WakePhrase>[] = [
  { value: "jarvis", label: "Jarvis" },
  { value: "computer", label: "Computer" },
  { value: "bumblebee", label: "Bumblebee" }
];

export const LANGUAGE_OPTIONS: SelectOption<string>[] = [
  { value: "en-US", label: "English (US)" },
  { value: "en-GB", label: "English (UK)" },
  { value: "en-CA", label: "English (Canada)" },
  { value: "en-AU", label: "English (Australia)" }
];

export const ENGINE_OPTIONS: SelectOption<RecognitionEngineId>[] = [
  { value: "web-speech", label: "Browser (Web Speech API)" },
  { value: "whisper", label: "Local Whisper" }
];

export const WHISPER_MODEL_OPTIONS = WHISPER_MODELS.map((model) => ({
  value: model.id,
  label: `${model.label} · ${model.download} download · ${model.hardware}`
}));

export const FEEDBACK_LEVEL_OPTIONS: SelectOption<FeedbackLevel>[] = [
  { value: "none", label: "None" },
  { value: "minimal", label: "Minimal" },
  { value: "detailed", label: "Detailed" }
];

export const FEEDBACK_DELIVERY_OPTIONS: SelectOption<FeedbackDelivery>[] = [
  { value: "off", label: "Off" },
  { value: "aria", label: "ARIA (screen reader)" },
  { value: "web-speech", label: "Web Speech (browser voice)" }
];
