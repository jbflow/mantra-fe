import { TinyEmitter } from '@/domains/shared/TinyEmitter';

type WakeEvents = { wake: string; ready: undefined; error: Error };

type BumblebeeListen = {
  (event: 'hotword', callback: (hotword: string) => void): void;
  (event: 'error', callback: (error: Error) => void): void;
  (event: 'analyser', callback: () => void): void;
};

type BumblebeeInstance = {
  addHotword: (name: string) => void;
  setHotword: (name: string | null) => void;
  setSensitivity: (sensitivity: number) => void;
  setWorkersPath: (path: string) => void;
  start: () => void;
  stop: () => void;
  on: BumblebeeListen;
  off: BumblebeeListen;
};

type WakeOptions = {
  hotword?: string;
  sensitivity?: number;
};

const AVAILABLE_HOTWORDS = [
  'bumblebee',
  'computer',
  'jarvis',
  'alexa',
  'hey_google',
  'hey_siri',
  'ok_google',
  'grasshopper',
  'hey_edison',
  'porcupine',
  'terminator'
];

// Bumblebee shares its audio processor and cannot cancel a pending microphone request.
let previousStartup: Promise<void> = Promise.resolve();

/**
 * Hotword detector using Bumblebee (audio-based wake-word detection).
 * No transcription needed — detects hotwords directly from audio stream.
 */
export class WakeWordDetector {
  private emitter = new TinyEmitter<WakeEvents>();
  private bumblebee: BumblebeeInstance | null = null;
  private initPromise: Promise<void> | null = null;
  private startPending = false;
  private startupCompletion: Promise<void> | null = null;
  private startupId = 0;
  private startingAudio = false;
  private finishStartup: (() => void) | null = null;
  private active = false;
  private hotword: string;
  private sensitivity: number;

  static waitForPendingStartup() {
    return previousStartup;
  }

  constructor(opts: WakeOptions = {}) {
    this.hotword = opts.hotword ?? 'bumblebee';
    this.sensitivity = opts.sensitivity ?? 0.5;
  }

  on = this.emitter.on;
  off = this.emitter.off;

  setHotword(word: string) {
    if (!AVAILABLE_HOTWORDS.includes(word)) {
      throw new Error(`Invalid hotword: ${word}`);
    }
    this.hotword = word;
    if (this.bumblebee) {
      this.bumblebee.setHotword(word);
    }
  }

  setSensitivity(sensitivity: number) {
    if (sensitivity < 0 || sensitivity > 1) {
      throw new Error('Sensitivity must be between 0 and 1');
    }
    this.sensitivity = sensitivity;
  }

  start() {
    if (typeof window === 'undefined') return;
    if (this.active) return;
    this.active = true;
    if (this.startPending) return;
    this.startPending = true;
    const startupId = ++this.startupId;
    const previous = previousStartup;
    let release!: () => void;
    previousStartup = new Promise<void>((resolve) => { release = resolve; });
    const completion = previousStartup;
    this.startupCompletion = completion;
    void (async () => {
      try {
        await previous;
        if (!this.active) return;
        await this.ensureInitialized();
        if (!this.active) return;
        await new Promise<void>((resolve, reject) => {
          this.startingAudio = true;
          this.finishStartup = resolve;
          try {
            this.bumblebee!.start();
          } catch (cause) {
            this.startingAudio = false;
            this.finishStartup = null;
            reject(cause);
          }
        });
      } catch (cause) {
        if (this.active) {
          this.active = false;
          this.emitter.emit('error', cause instanceof Error ? cause : new Error('Failed to start hotword detection'));
        }
      } finally {
        if (this.startupId === startupId) this.startPending = false;
        if (this.startupCompletion === completion) this.startupCompletion = null;
        release();
      }
    })();
  }

  stop() {
    this.active = false;
    if (this.startingAudio) return;
    try {
      this.bumblebee?.stop();
    } catch (cause) {
      return cause instanceof Error ? cause : new Error('Failed to stop hotword detection');
    }
  }

  stopAndWait() {
    const error = this.stop();
    if (error) return Promise.reject(error);
    return this.startupCompletion ?? Promise.resolve();
  }

  /** Fake call used in tests. */
  trigger(hotword: string = this.hotword) {
    this.emitter.emit('wake', hotword);
  }

  private ensureInitialized(): Promise<void> {
    if (this.bumblebee) return Promise.resolve();
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.initialize().finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }

  private async initialize(): Promise<void> {
    try {
      const { default: Bumblebee } = await import('bumblebee-hotword');
      const bb = new Bumblebee() as BumblebeeInstance;

      bb.setWorkersPath('/bumblebee-workers');
      bb.setSensitivity(this.sensitivity);

      AVAILABLE_HOTWORDS.forEach((word) => {
        bb.addHotword(word);
      });

      bb.setHotword(this.hotword);

      const handleHotword = (detected: string) => {
        if (this.active) {
          this.emitter.emit('wake', detected);
        }
      };

      const handleError = (err: Error) => {
        const wasActive = this.active;
        this.active = false;
        if (wasActive || this.startingAudio) bb.stop();
        this.startingAudio = false;
        this.startPending = false;
        this.finishStartup?.();
        this.finishStartup = null;
        if (wasActive) this.emitter.emit('error', err instanceof Error ? err : new Error(String(err)));
      };

      bb.on('hotword', handleHotword);
      bb.on('error', handleError);
      bb.on('analyser', () => {
        this.startingAudio = false;
        this.startPending = false;
        if (this.active) this.emitter.emit('ready', undefined);
        else bb.stop();
        this.finishStartup?.();
        this.finishStartup = null;
      });

      this.bumblebee = bb;
    } catch (cause) {
      throw cause instanceof Error ? cause : new Error('Failed to initialize Bumblebee');
    }
  }
}
