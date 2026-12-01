export const DEFAULT_SILENCE_MS = 1000;
const VOICE_RMS = 0.01;

export class SilenceDetector {
  private lastVoiceAt: number | null = null;

  constructor(private readonly silenceMs = DEFAULT_SILENCE_MS) {
    if (!Number.isFinite(silenceMs) || silenceMs <= 0) {
      throw new Error('Silence threshold must be a positive number of milliseconds');
    }
  }

  reset() {
    this.lastVoiceAt = null;
  }

  get hasVoice() {
    return this.lastVoiceAt !== null;
  }

  process(samples: Float32Array, now: number): boolean {
    if (!samples.length) return false;
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    if (Math.sqrt(sum / samples.length) > VOICE_RMS) {
      this.lastVoiceAt = now;
      return false;
    }
    return this.lastVoiceAt !== null && now - this.lastVoiceAt >= this.silenceMs;
  }
}
