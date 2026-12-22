import SelectField from "@/components/shared/SelectField";
import type { WakePhrase } from "@/domains/preferences";
import type { RecognitionEngineId, WhisperModelId } from "@/domains/speech/SpeechRecognitionEngine";
import { ENGINE_OPTIONS, LANGUAGE_OPTIONS, WAKE_PHRASE_OPTIONS, WHISPER_MODEL_OPTIONS } from "./options";

type Props = {
  wakePhrase: WakePhrase;
  language: string;
  recognitionEngine: RecognitionEngineId;
  whisperModel: WhisperModelId;
  statusLabel: string;
  liveInput: boolean;
  onWakePhraseChange: (value: WakePhrase) => void;
  onLanguageChange: (value: string) => void;
  onRecognitionEngineChange: (value: string) => void;
  onWhisperModelChange: (value: string) => void;
};

export default function SpeechSettings({
  wakePhrase, language, recognitionEngine, whisperModel, statusLabel, liveInput,
  onWakePhraseChange, onLanguageChange, onRecognitionEngineChange, onWhisperModelChange
}: Props) {
  return (
    <>
      <SelectField id="wake-phrase" label="Wake word" value={wakePhrase} options={WAKE_PHRASE_OPTIONS} onChange={onWakePhraseChange} />
      <SelectField id="speech-language" label="Speech language" value={language} options={LANGUAGE_OPTIONS} onChange={onLanguageChange} />
      <SelectField
        id="speech-engine"
        label="Recognition engine"
        value={recognitionEngine}
        options={ENGINE_OPTIONS}
        onChange={onRecognitionEngineChange}
        tip="Browser uses the browser's Web Speech API. Local Whisper runs on this device and downloads its model from Hugging Face."
      />
      {recognitionEngine === "whisper" && (
        <SelectField id="whisper-model" label="Whisper model" value={whisperModel} options={WHISPER_MODEL_OPTIONS} onChange={onWhisperModelChange} />
      )}
      <p className="quiet-copy" role="status" aria-live={liveInput ? "polite" : "off"}>{statusLabel}</p>
    </>
  );
}
