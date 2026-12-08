/**
 * Service for playing audio cues for voice UI feedback.
 */
export class AudioCueService {
  private enabled = true;

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
  }

  async playListeningStart() {
    if (!this.enabled) return;
    this.playSound("/sounds/start_sound.mp3");
  }

  async playListeningStop() {
    if (!this.enabled) return;
    this.playSound("/sounds/stop_sound.mp3");
  }

  async playReady() {
    if (!this.enabled) return;
    this.playSound("/sounds/start_sound.mp3");
  }

  async playError() {
    if (!this.enabled) return;
    this.playSound("/sounds/stop_sound.mp3");
  }

  private playSound(url: string) {
    try {
      const audio = new Audio(url);
      audio.volume = 0.5;
      void audio.play();
    } catch (error) {
      console.warn(`Failed to play sound ${url}:`, error);
    }
  }

  dispose() {
    // No cleanup needed
  }
}
