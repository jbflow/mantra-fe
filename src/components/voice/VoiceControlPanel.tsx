import ToggleField from "@/components/shared/ToggleField";
import type { WakePhrase } from "@/domains/preferences";
import type { FeedbackDelivery, FeedbackLevel } from "@/domains/speech/FeedbackService";
import type { VoiceStatus } from "@/domains/speech/statusLabels";
import type { RecognitionEngineId, WhisperModelId } from "@/domains/speech/SpeechRecognitionEngine";
import FeedbackSettings from "./FeedbackSettings";
import SpeakButton from "./SpeakButton";
import SpeechSettings from "./SpeechSettings";
import TypedCommandForm from "./TypedCommandForm";

type Props = {
  wakePhrase: WakePhrase;
  language: string;
  recognitionEngine: RecognitionEngineId;
  whisperModel: WhisperModelId;
  recognitionStatusLabel: string;
  voiceStatus: VoiceStatus;
  voiceStatusLabel: string;
  isRecording: boolean;
  speakDisabled: boolean;
  wakeEnabled: boolean;
  autoListen: boolean;
  continuousListening: boolean;
  feedbackLevel: FeedbackLevel;
  feedbackDelivery: FeedbackDelivery;
  speechOutputSupported: boolean;
  partialTranscript: string;
  finalTranscript: string;
  typedCommand: string;
  onWakePhraseChange: (value: WakePhrase) => void;
  onLanguageChange: (value: string) => void;
  onRecognitionEngineChange: (value: string) => void;
  onWhisperModelChange: (value: string) => void;
  onSpeak: () => void;
  onWakeEnabledChange: (value: boolean) => void;
  onAutoListenChange: (value: boolean) => void;
  onContinuousListeningChange: (value: boolean) => void;
  onFeedbackLevelChange: (value: FeedbackLevel) => void;
  onFeedbackDeliveryChange: (value: FeedbackDelivery) => void;
  onTypedCommandChange: (value: string) => void;
  onTypedCommandSubmit: () => void;
};

export default function VoiceControlPanel({
  wakePhrase, language, recognitionEngine, whisperModel, recognitionStatusLabel,
  voiceStatus, voiceStatusLabel, isRecording, speakDisabled, wakeEnabled, autoListen, continuousListening,
  feedbackLevel, feedbackDelivery, speechOutputSupported, partialTranscript, finalTranscript, typedCommand,
  onWakePhraseChange, onLanguageChange, onRecognitionEngineChange, onWhisperModelChange, onSpeak,
  onWakeEnabledChange, onAutoListenChange, onContinuousListeningChange, onFeedbackLevelChange,
  onFeedbackDeliveryChange, onTypedCommandChange, onTypedCommandSubmit
}: Props) {
  const liveInput = feedbackLevel !== "none" && feedbackDelivery === "aria";
  return (
    <section className="control-section voice-section" aria-labelledby="voice-heading">
      <div className="section-title-row">
        <div>
          <p className="eyebrow">01 / INPUT</p>
          <h2 id="voice-heading">Voice control</h2>
        </div>
        <span className={`voice-indicator voice-${voiceStatus}`} aria-hidden="true" />
      </div>

      <SpeechSettings
        wakePhrase={wakePhrase}
        language={language}
        recognitionEngine={recognitionEngine}
        whisperModel={whisperModel}
        statusLabel={recognitionStatusLabel}
        liveInput={liveInput}
        onWakePhraseChange={onWakePhraseChange}
        onLanguageChange={onLanguageChange}
        onRecognitionEngineChange={onRecognitionEngineChange}
        onWhisperModelChange={onWhisperModelChange}
      />
      <SpeakButton isRecording={isRecording} disabled={speakDisabled} onClick={onSpeak} />
      <p className="voice-status" role="status" aria-live={liveInput ? "polite" : "off"}>{voiceStatusLabel}</p>
      <div className="toggle-group">
        <ToggleField label="Listen for wake word" checked={wakeEnabled} onChange={onWakeEnabledChange} />
        <ToggleField
          label="Auto-start listening"
          checked={autoListen}
          onChange={onAutoListenChange}
          tip="Automatically enable wake-word listening on startup."
        />
        <ToggleField
          label="Keep listening"
          checked={continuousListening}
          onChange={onContinuousListeningChange}
          tip="Continue listening after each command."
        />
      </div>
      <FeedbackSettings
        feedbackLevel={feedbackLevel}
        feedbackDelivery={feedbackDelivery}
        speechOutputSupported={speechOutputSupported}
        onFeedbackLevelChange={onFeedbackLevelChange}
        onFeedbackDeliveryChange={onFeedbackDeliveryChange}
      />
      <div className="transcript-box" aria-live={liveInput ? "polite" : "off"} aria-atomic="false">
        <span className="eyebrow">TRANSCRIPT</span>
        <p>{partialTranscript || finalTranscript || "Spoken commands appear here."}</p>
      </div>
      <TypedCommandForm value={typedCommand} onChange={onTypedCommandChange} onSubmit={onTypedCommandSubmit} />
    </section>
  );
}
