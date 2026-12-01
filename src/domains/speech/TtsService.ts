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
  constructor(){
    
  }

  on  = this.emitter.on;
  off = this.emitter.off;

  /** Whether speech synthesis is actually available in this environment. */
  get supported() {
    return this.synth !== undefined && typeof SpeechSynthesisUtterance !== 'undefined';
  }

  speak(text: string, opts: Partial<SpeechSynthesisUtterance> = {}) {
    if (!this.supported || !text) return;
    const utt = new SpeechSynthesisUtterance(text);
    Object.assign(utt, opts);
    utt.onstart = () => this.emitter.emit('start', undefined);
    utt.onend   = () => this.emitter.emit('end', undefined);
    utt.onerror = (event) => this.emitter.emit('error', new Error(event.error));
    this.synth!.speak(utt);
  }

  cancel() { this.synth?.cancel(); }
}
