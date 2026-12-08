import { TinyEmitter } from '@/domains/shared/TinyEmitter';
import type { RecognitionEvents, SpeechRecognitionEngine } from '@/domains/speech/SpeechRecognitionEngine';
import type { RecognitionSegment } from 'mantra-engine';
import { SilenceDetector } from './SilenceDetector';
import { AudioCueService } from '@/domains/audio/AudioCueService';

type SpeechRecCtor = new () => SpeechRecognition;

const MAX_UNEXPECTED_ENDS = 5;

function getSpeechRecCtor(): SpeechRecCtor | undefined {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecCtor;
    webkitSpeechRecognition?: SpeechRecCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export class RecognitionService implements SpeechRecognitionEngine {
  private rec: SpeechRecognition;
  private emitter = new TinyEmitter<RecognitionEvents>();
  private listening = false;
  private nativeActive = false;
  private stopping = false;
  private disposed = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private initialSilenceTimer: ReturnType<typeof setTimeout> | null = null;
  private emptyRestarts = 0;
  private unexpectedEnds = 0;
  private noSpeech = false;
  private carried: RecognitionSegment[] = [];
  private sessionText = '';
  private finalSegments: RecognitionSegment[] = [];
  private incomplete = false;
  private sessionHasInterim = false;
  private stream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private startRequest = 0;
  private starting = false;
  private readonly detector: SilenceDetector;
  private readonly audioCues: AudioCueService;
  private continuousListening = false;

  constructor(opts: { lang?: string; continuous?: boolean; silenceMs?: number; continuousListening?: boolean } = {}) {
    const RecCtor = getSpeechRecCtor();
    if (!RecCtor) throw new Error('Web Speech API not supported in this browser');

    this.detector = new SilenceDetector(opts.silenceMs);
    this.audioCues = new AudioCueService();
    this.continuousListening = opts.continuousListening ?? false;
    this.rec = new RecCtor();
    this.rec.lang = opts.lang ?? 'en-US';
    this.rec.continuous = opts.continuous ?? true;
    this.rec.interimResults = true;
    this.rec.maxAlternatives = 5;

    this.rec.onresult = (e: SpeechRecognitionEvent) => {
      if (!this.listening && !this.stopping) return;
      const parts: string[] = [];
      const finalSegments: RecognitionSegment[] = [];
      let hasInterim = false;
      for (let i = 0; i < e.results.length; i++) {
        const result = e.results[i];
        if (!result?.length || typeof result[0]?.transcript !== 'string') continue;
        const text = result[0].transcript.trim();
        if (text) parts.push(text);
        if (text && result.isFinal) {
          const candidates = Array.from({ length: result.length }, (_, index) => result[index])
            .filter((alternative) => alternative && typeof alternative.transcript === 'string')
            .map((alternative) => ({
              transcript: alternative.transcript,
              ...(Number.isFinite(alternative.confidence) ? { confidence: alternative.confidence } : {}),
            }));
          finalSegments.push({ ...candidates[0], alternatives: candidates.slice(1) });
        }
        if (text && !result.isFinal) hasInterim = true;
      }
      this.sessionText = parts.join(' ');
      this.finalSegments = finalSegments;
      this.sessionHasInterim = hasInterim;
      this.emptyRestarts = 0;
      this.unexpectedEnds = 0;
      this.emitter.emit('partial', this.transcript());
    };

    this.rec.onerror = (err) => {
      if (!this.listening && !this.stopping) return;
      if (err.error === 'no-speech') {
        this.noSpeech = true;
        return;
      }
      this.listening = false;
      this.stopping = false;
      this.clearTimers();
      this.teardownAudio();
      this.emitter.emit('error', new Error(err.error || 'speech-error'));
      this.emitter.emit('status', { state: 'error' });
    };

    this.rec.onend = () => {
      this.nativeActive = false;
      if (this.stopping) {
        this.stopping = false;
        this.finish();
      } else if (this.listening) {
        this.carried.push(...this.finalSegments);
        this.incomplete ||= this.sessionHasInterim;
        this.sessionText = '';
        this.finalSegments = [];
        this.sessionHasInterim = false;
        this.emptyRestarts++;
        this.unexpectedEnds = this.noSpeech ? 0 : this.unexpectedEnds + 1;
        if (this.unexpectedEnds > MAX_UNEXPECTED_ENDS) {
          this.fail(new Error('Speech recognition repeatedly disconnected'));
          return;
        }
        const delay = this.noSpeech ? 250 : Math.min(250 * 2 ** (this.emptyRestarts - 1), 2000);
        this.restartTimer = setTimeout(() => {
          this.restartTimer = null;
          if (!this.listening) return;
          try {
            this.noSpeech = false;
            this.rec.start();
            this.nativeActive = true;
          } catch (cause) {
            this.fail(cause instanceof Error ? cause : new Error('Could not restart speech recognition'));
          }
        }, delay);
      }
    };
  }

  on  = this.emitter.on;
  off = this.emitter.off;

  async initialize() {
    this.emitter.emit('status', { state: 'ready' });
  }

  async start(options: { initialSilenceTimeoutMs?: number } = {}) {
    if (this.disposed) throw new Error('Speech recognition has been disposed');
    if (this.listening || this.starting) return;
    if (this.nativeActive || this.stopping) throw new Error('Speech recognition is still stopping');
    this.carried = [];
    this.sessionText = '';
    this.finalSegments = [];
    this.incomplete = false;
    this.sessionHasInterim = false;
    this.emptyRestarts = 0;
    this.unexpectedEnds = 0;
    this.noSpeech = false;
    this.detector.reset();
    this.starting = true;
    const request = ++this.startRequest;
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (this.disposed || request !== this.startRequest) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        if (!this.listening) return;
        const silenceReached = this.detector.process(event.inputBuffer.getChannelData(0), performance.now());
        if (this.detector.hasVoice) this.clearInitialSilenceTimer();
        if (silenceReached) this.stop();
      };
      source.connect(processor);
      processor.connect(context.destination);
      this.stream = stream;
      this.audioContext = context;
      this.processor = processor;
      await context.resume();
      if (this.disposed || request !== this.startRequest) return;
      this.rec.start();
      this.nativeActive = true;
      this.listening = true;
      void this.audioCues.playListeningStart().catch(() => {});
      if (options.initialSilenceTimeoutMs !== undefined) {
        this.initialSilenceTimer = setTimeout(() => this.stop(), options.initialSilenceTimeoutMs);
      }
      this.emitter.emit('status', { state: 'listening' });
    } catch (cause) {
      if (stream !== this.stream) stream?.getTracks().forEach((track) => track.stop());
      if (context && context !== this.audioContext) void context.close();
      if (this.disposed || request !== this.startRequest) return;
      this.teardownAudio();
      throw cause;
    } finally {
      if (request === this.startRequest) this.starting = false;
    }
  }

  stop() {
    const wasStarting = this.starting;
    this.startRequest++;
    this.starting = false;
    this.teardownAudio();
    if (!this.listening) {
      if (wasStarting) this.emitter.emit('status', { state: 'ready' });
      return;
    }
    this.listening = false;
    this.clearTimers();
    void this.audioCues.playListeningStop().catch(() => {});
    if (this.nativeActive) {
      this.stopping = true;
      this.emitter.emit('status', { state: 'transcribing' });
      this.rec.stop();
    } else {
      this.finish();
    }
  }

  dispose() {
    this.disposed = true;
    this.startRequest++;
    this.starting = false;
    this.listening = false;
    this.stopping = false;
    this.clearTimers();
    this.teardownAudio();
    this.rec.onresult = null;
    this.rec.onerror = null;
    this.rec.onend = null;
    this.rec.onspeechstart = null;
    this.rec.onspeechend = null;
    if (this.nativeActive) this.rec.stop();
    this.nativeActive = false;
    this.audioCues.dispose();
  }

  private transcript() {
    return [...this.carried.map((segment) => segment.transcript.trim()), this.sessionText].filter(Boolean).join(' ');
  }

  private clearTimers() {
    if (this.restartTimer !== null) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.clearInitialSilenceTimer();
  }

  private clearInitialSilenceTimer() {
    if (this.initialSilenceTimer !== null) clearTimeout(this.initialSilenceTimer);
    this.initialSilenceTimer = null;
  }

  private finish() {
    const segments = [...this.carried, ...this.finalSegments];
    const incomplete = this.incomplete || this.sessionHasInterim;
    this.carried = [];
    this.sessionText = '';
    this.finalSegments = [];
    if (incomplete) {
      this.emitter.emit('status', { state: 'ready' });
      return;
    }
    if (segments.length) this.emitter.emit('final', { provider: 'web-speech', language: this.rec.lang, segments });
    
    if (this.continuousListening && this.listening) {
      void this.audioCues.playListeningStart().catch(() => {});
      this.emitter.emit('status', { state: 'listening' });
    } else {
      this.emitter.emit('status', { state: 'ready' });
    }
  }

  private fail(error: Error) {
    this.listening = false;
    this.clearTimers();
    this.teardownAudio();
    void this.audioCues.playError().catch(() => {});
    this.emitter.emit('error', error);
    this.emitter.emit('status', { state: 'error' });
  }

  private teardownAudio() {
    this.processor?.disconnect();
    this.processor = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    const context = this.audioContext;
    this.audioContext = null;
    if (context) void context.close();
  }
}
