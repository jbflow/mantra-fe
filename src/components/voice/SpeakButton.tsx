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
      <svg className="speak-button-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <rect x="9" y="2" width="6" height="12" rx="3" fill="currentColor" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </button>
  );
}
