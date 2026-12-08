import { WHISPER_MODELS, type RecognitionEngineId, type WhisperModelId } from "@/domains/speech/SpeechRecognitionEngine";
import type { FeedbackDelivery, FeedbackLevel } from "@/domains/speech/FeedbackService";

export type VoiceStatus = "idle" | "preparing" | "wake" | "recording" | "processing" | "error";
export type WakePhrase = "bumblebee" | "computer" | "jarvis";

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
  feedbackLevel, feedbackDelivery, speechOutputSupported, partialTranscript, finalTranscript, typedCommand, onWakePhraseChange,
  onLanguageChange, onRecognitionEngineChange, onWhisperModelChange, onSpeak,
  onWakeEnabledChange, onAutoListenChange, onContinuousListeningChange, onFeedbackLevelChange, onFeedbackDeliveryChange, onTypedCommandChange,
  onTypedCommandSubmit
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

      <label className="field-label" htmlFor="wake-phrase">Wake word</label>
      <select id="wake-phrase" value={wakePhrase} onChange={(event) => onWakePhraseChange(event.target.value as WakePhrase)}>
        <option value="bumblebee">Bumblebee</option>
        <option value="computer">Computer</option>
        <option value="jarvis">Jarvis</option>
      </select>
      <label className="field-label" htmlFor="speech-language">Speech language</label>
      <select id="speech-language" value={language} onChange={(event) => onLanguageChange(event.target.value)}>
        <option value="en-US">English (US)</option>
        <option value="en-GB">English (UK)</option>
        <option value="en-CA">English (Canada)</option>
        <option value="en-AU">English (Australia)</option>
      </select>
      <label className="field-label" htmlFor="speech-engine">Speech recognition engine</label>
      <select id="speech-engine" value={recognitionEngine} onChange={(event) => onRecognitionEngineChange(event.target.value)}>
        <option value="web-speech">Browser (Web Speech API)</option>
        <option value="whisper">Local Whisper (on this device)</option>
      </select>
      {recognitionEngine === "whisper" && (
        <>
          <label className="field-label" htmlFor="whisper-model">Whisper model</label>
          <select id="whisper-model" value={whisperModel} onChange={(event) => onWhisperModelChange(event.target.value)}>
            {WHISPER_MODELS.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
          </select>
        </>
      )}
      <p className="quiet-copy" role="status" aria-live={liveInput ? "polite" : "off"}>{recognitionStatusLabel}</p>

      <button
        className={`speak-button ${isRecording ? "speak-button-active" : ""}`}
        type="button"
        aria-label={isRecording ? "Stop speaking" : "Press to speak"}
        aria-pressed={isRecording}
        onClick={onSpeak}
        disabled={speakDisabled}
      >
        <span className="speak-button-core" aria-hidden="true">{isRecording ? "■" : "●"}</span>
        <span>{isRecording ? "Stop capture" : "Press to speak"}</span>
      </button>
      <p className="voice-status" role="status" aria-live={liveInput ? "polite" : "off"}>{voiceStatusLabel}</p>
      <label className="toggle-label wake-toggle">
        <input type="checkbox" checked={wakeEnabled} onChange={(event) => onWakeEnabledChange(event.target.checked)} />
        <span>Listen for wake word</span>
      </label>
      <label className="toggle-label">
        <input type="checkbox" checked={autoListen} onChange={(event) => onAutoListenChange(event.target.checked)} />
        <span>Automatically enable wake-word listening on startup</span>
      </label>
      <label className="toggle-label">
        <input type="checkbox" checked={continuousListening} onChange={(event) => onContinuousListeningChange(event.target.checked)} />
        <span>Continue listening after each command</span>
      </label>
      <label className="field-label" htmlFor="feedback-level">Feedback level</label>
      <select id="feedback-level" value={feedbackLevel} onChange={(event) => onFeedbackLevelChange(event.target.value as FeedbackLevel)}>
        <option value="none">None</option>
        <option value="minimal">Minimal</option>
        <option value="detailed">Detailed</option>
      </select>
      <label className="field-label" htmlFor="feedback-delivery">Feedback delivery</label>
      <select id="feedback-delivery" value={feedbackDelivery} onChange={(event) => onFeedbackDeliveryChange(event.target.value as FeedbackDelivery)} aria-describedby="feedback-delivery-help">
        <option value="off">Off</option>
        <option value="aria">ARIA only (screen reader)</option>
        <option value="web-speech">Web Speech only (browser voice)</option>
      </select>
      <p id="feedback-delivery-help" className="quiet-copy">Off disables both. ARIA uses your screen reader; it may not speak when the browser is in the background. Web Speech uses the browser&apos;s built-in voice.</p>
      {feedbackDelivery === "web-speech" && !speechOutputSupported && (
        <p className="quiet-copy">The browser&apos;s voice is unavailable. Choose a screen reader or another browser for feedback.</p>
      )}
      <div className="transcript-box" aria-live={liveInput ? "polite" : "off"} aria-atomic="false">
        <span className="eyebrow">TRANSCRIPT</span>
        <p>{partialTranscript || finalTranscript || "Spoken commands appear here."}</p>
      </div>
      <form className="typed-command-form" onSubmit={(event) => {
        event.preventDefault();
        onTypedCommandSubmit();
      }}>
        <label className="field-label" htmlFor="typed-command">Type a command</label>
        <div className="typed-command-row">
          <input
            id="typed-command"
            value={typedCommand}
            onChange={(event) => onTypedCommandChange(event.target.value)}
            placeholder="play, or a workflow trigger"
          />
          <button className="button button-dark" type="submit" disabled={!typedCommand.trim()}>Run</button>
        </div>
      </form>
    </section>
  );
}
