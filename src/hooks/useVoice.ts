import type { RecognitionInput } from "mantra-engine";
import type { Intent } from "musical-intent-protocol";
import type { Report } from "@/domains/activity";
import type { TranscriptLifecycle, TranscriptOutcome } from "@/domains/commands/processTranscript";
import type { Preferences } from "@/domains/preferences";
import { WHISPER_MODELS } from "@/domains/speech/SpeechRecognitionEngine";
import { describeRecognitionStatus, describeVoiceStatus } from "@/domains/speech/statusLabels";
import { useVoiceCapture } from "./useVoiceCapture";

type VoicePreferences = Pick<
  Preferences,
  "wakePhrase" | "language" | "recognitionEngine" | "whisperModel" | "continuousListening" | "autoListen"
>;

type Options = {
  /** Recognition starts only once stored preferences have been applied. */
  enabled: boolean;
  preferences: VoicePreferences;
  update: (patch: Partial<Preferences>) => void;
  report: Report;
  getLastIntent: () => Intent | undefined;
  processInput: (input: RecognitionInput, lifecycle: TranscriptLifecycle) => Promise<TranscriptOutcome>;
};

/**
 * The public voice API: delegates the capture state machine (recognition, wake-word listening and
 * feedback suspension) to `useVoiceCapture`, and adds the human-readable status presented to the user.
 */
export const useVoice = (options: Options) => {
  const { wakePhrase, recognitionEngine, whisperModel } = options.preferences;
  const capture = useVoiceCapture(options);

  return {
    isRecording: capture.isRecording,
    voiceStatus: capture.voiceStatus,
    voiceStatusLabel: describeVoiceStatus(capture.voiceStatus, wakePhrase),
    recognitionStatusLabel: describeRecognitionStatus({
      engine: recognitionEngine,
      status: capture.recognitionStatus,
      modelLabel: WHISPER_MODELS.find((model) => model.id === whisperModel)?.label,
      progress: capture.modelProgress,
      device: capture.recognitionDevice
    }),
    speakDisabled: capture.speakDisabled,
    wakeEnabled: capture.wakeEnabled,
    partialTranscript: capture.partialTranscript,
    finalTranscript: capture.finalTranscript,
    typedCommand: capture.typedCommand,
    setTypedCommand: capture.setTypedCommand,
    startSpeaking: capture.startSpeaking,
    pauseForFeedback: capture.pauseForFeedback,
    resumeAfterFeedback: capture.resumeAfterFeedback,
    toggleSpeaking: capture.toggleSpeaking,
    changeRecognitionEngine: capture.changeRecognitionEngine,
    changeWhisperModel: capture.changeWhisperModel,
    changeWakeEnabled: capture.changeWakeEnabled,
    changeAutoListen: capture.changeAutoListen,
    submitTypedCommand: capture.submitTypedCommand
  };
};
