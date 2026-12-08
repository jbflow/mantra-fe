/**
 * Service for playing audio cues for voice UI feedback.
 */
export class AudioCueService {
  private enabled = true;
  private startAudio: HTMLAudioElement | null = null;
  private stopAudio: HTMLAudioElement | null = null;

  constructor() {
    if (typeof window !== "undefined") {
      this.startAudio = new Audio("/sounds/start_sound.mp3");
      this.startAudio.volume = 0.5;
      this.stopAudio = new Audio("/sounds/stop_sound.mp3");
      this.stopAudio.volume = 0.5;
    }
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
  }

  async playListeningStart() {
    if (!this.enabled || !this.startAudio) return;
    this.startAudio.currentTime = 0;
    void this.startAudio.play().catch(() => {});
  }

  async playListeningStop() {
    if (!this.enabled || !this.stopAudio) return;
    this.stopAudio.currentTime = 0;
    void this.stopAudio.play().catch(() => {});
  }

  async playReady() {
    if (!this.enabled || !this.startAudio) return;
    this.startAudio.currentTime = 0;
    void this.startAudio.play().catch(() => {});
  }

  async playError() {
    if (!this.enabled || !this.stopAudio) return;
    this.stopAudio.currentTime = 0;
    void this.stopAudio.play().catch(() => {});
  }

  dispose() {
    if (this.startAudio) {
      this.startAudio.pause();
      this.startAudio = null;
    }
    if (this.stopAudio) {
      this.stopAudio.pause();
      this.stopAudio = null;
    }
  }
}
