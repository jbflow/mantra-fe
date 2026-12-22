import type { Listener } from '@/domains/shared/TinyEmitter';
import type { RecognitionInput } from 'mantra-engine';

export type RecognitionEngineId = 'web-speech' | 'whisper';

export const WHISPER_MODELS = [
  {
    id: 'Xenova/whisper-small.en',
    revision: 'fa16a75f5d91e83ecb6a2ccb690f14d91ef00ca4',
    label: 'Small (English)',
    download: '~0.25–1 GB',
    hardware: 'runs on most laptops',
  },
  {
    id: 'Xenova/whisper-medium.en',
    revision: '4fbcf6e6deb6b1af698e6925bfe00730bd4be715',
    label: 'Medium (English)',
    download: '~0.8–5 GB',
    hardware: '8 GB+ RAM, GPU recommended',
  },
] as const;

export type WhisperModelId = (typeof WHISPER_MODELS)[number]['id'];

export function whisperModelRevision(id: WhisperModelId): string {
  const model = WHISPER_MODELS.find((entry) => entry.id === id);
  if (!model) throw new Error(`Unknown Whisper model: ${id}`);
  return model.revision;
}

export type RecognitionState = 'loading' | 'ready' | 'listening' | 'transcribing' | 'error';

export type RecognitionEvents = {
  partial: string;
  final: RecognitionInput;
  error: Error;
  status: { state: RecognitionState; progress?: number; device?: string };
};

export interface SpeechRecognitionEngine {
  on<K extends keyof RecognitionEvents>(event: K, listener: Listener<RecognitionEvents[K]>): void;
  off<K extends keyof RecognitionEvents>(event: K, listener: Listener<RecognitionEvents[K]>): void;
  initialize(): Promise<void>;
  start(options?: { initialSilenceTimeoutMs?: number }): Promise<void>;
  stop(): void;
  dispose(): void;
}
