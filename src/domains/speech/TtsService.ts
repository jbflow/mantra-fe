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
  private queue: Array<{ text: string; opts: Partial<SpeechSynthesisUtterance> }> = [];
  private active = false;
  private utteranceActive = false;

  constructor(private prepare?: () => Promise<void>) {}

  on  = this.emitter.on;
  off = this.emitter.off;

  /** Whether speech synthesis is actually available in this environment. */
  get supported() {
    return typeof this.synth?.speak === 'function' && typeof SpeechSynthesisUtterance === 'function';
  }

  speak(text: string, opts: Partial<SpeechSynthesisUtterance> = {}) {
    if (!this.supported || !this.synth || !text) return;
    this.queue.push({ text, opts });
    if (this.active) return;
    this.active = true;
    const generation = this.generation;
    this.emitter.emit('start', undefined);
    if (!this.prepare) {
      this.next(generation);
      return;
    }
    const fail = (cause: unknown) => {
      if (generation !== this.generation) return;
      this.emitter.emit('error', cause instanceof Error ? cause : new Error('Unable to prepare speech feedback'));
      this.queue = [];
      this.finish();
    };
    let prepared: Promise<void>;
    try {
      prepared = this.prepare();
    } catch (cause) {
      fail(cause);
      return;
    }
    void prepared.then(() => {
      if (generation === this.generation) this.next(generation);
    }).catch(fail);
  }

  private next(generation: number) {
    const item = this.queue.shift();
    if (!item || !this.synth) {
      this.finish();
      return;
    }
    try {
      const utt = new SpeechSynthesisUtterance(item.text);
      Object.assign(utt, item.opts);
      let completed = false;
      const complete = () => {
        if (completed || generation !== this.generation) return;
        completed = true;
        this.utteranceActive = false;
        this.next(generation);
      };
      utt.onend = complete;
      utt.onerror = (event) => {
        if (completed || generation !== this.generation) return;
        this.emitter.emit('error', new Error(event.error));
        complete();
      };
      this.utteranceActive = true;
      this.synth.speak(utt);
    } catch (cause) {
      this.utteranceActive = false;
      this.emitter.emit('error', cause instanceof Error ? cause : new Error('Unable to speak feedback'));
      this.next(generation);
    }
  }

  cancel() {
    const generation = this.generation;
    this.generation++;
    this.queue = [];
    try {
      this.synth?.cancel();
    } catch (cause) {
      if (this.utteranceActive) this.generation = generation;
      this.emitter.emit('error', cause instanceof Error ? cause : new Error('Unable to cancel speech feedback'));
      if (this.utteranceActive) return;
    }
    this.utteranceActive = false;
    this.finish();
  }

  private finish() {
    if (!this.active) return;
    this.active = false;
    this.emitter.emit('end', undefined);
  }
}
