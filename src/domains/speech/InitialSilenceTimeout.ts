/**
 * Shared by the recognition engines: fires once if no voice is detected within a timeout of
 * starting a capture, so a stuck "listening" state does not require the user to speak forever.
 * Both `RecognitionService` and `WhisperRecognitionService` clear it as soon as voice is detected.
 */
export class InitialSilenceTimeout {
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** Starts (or restarts) the timeout; a `ms` of `undefined` leaves it unset. */
  start(ms: number | undefined, onTimeout: () => void) {
    this.clear();
    if (ms !== undefined) this.timer = setTimeout(onTimeout, ms);
  }

  clear() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
