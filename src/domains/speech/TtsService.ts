import { TinyEmitter } from '@/domains/shared/TinyEmitter';

type TtsEvents = {
  start: undefined;
  end: undefined;
  error: Error;
};

/**
 * Tiny Text‑to‑Speech helper around `speechSynthesis`.
 */
export class TtsService {
  private synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  private emitter = new TinyEmitter<TtsEvents>();
  private generation = 0;

  on  = this.emitter.on;
  off = this.emitter.off;

  /** Whether speech synthesis is actually available in this environment. */
  get supported() {
    return typeof this.synth?.speak === 'function' && typeof SpeechSynthesisUtterance === 'function';
  }

  speak(text: string, opts: Partial<SpeechSynthesisUtterance> = {}) {
    if (!this.supported || !this.synth || !text) return;
    const generation = this.generation;
    try {
      const utt = new SpeechSynthesisUtterance(text);
      Object.assign(utt, opts);
      utt.onstart = () => { if (generation === this.generation) this.emitter.emit('start', undefined); };
      utt.onend = () => { if (generation === this.generation) this.emitter.emit('end', undefined); };
      utt.onerror = (event) => { if (generation === this.generation) this.emitter.emit('error', new Error(event.error)); };
      this.synth.speak(utt);
    } catch (cause) {
      this.emitter.emit('error', cause instanceof Error ? cause : new Error('Unable to speak feedback'));
    }
  }

  cancel() {
    this.generation++;
    try {
      this.synth?.cancel();
    } catch (cause) {
      this.emitter.emit('error', cause instanceof Error ? cause : new Error('Unable to cancel speech feedback'));
    }
  }
}
