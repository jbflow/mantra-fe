type Props = { isRecording: boolean; disabled: boolean; onClick: () => void };

export default function SpeakButton({ isRecording, disabled, onClick }: Props) {
  return (
    <button
      className={`speak-button ${isRecording ? "speak-button-active" : ""}`}
      type="button"
      aria-label={isRecording ? "Stop speaking" : "Press to speak"}
      aria-pressed={isRecording}
      onClick={onClick}
      disabled={disabled}
    >
      <span className="speak-button-core" aria-hidden="true">{isRecording ? "■" : "●"}</span>
      <span>{isRecording ? "Stop capture" : "Press to speak"}</span>
    </button>
  );
}
