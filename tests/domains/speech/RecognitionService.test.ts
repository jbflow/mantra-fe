import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RecognitionService } from '@/domains/speech/RecognitionService';
import type { RecognitionInput } from 'mantra-engine';

const webResult = (...segments: Array<[string, number?]>): RecognitionInput => ({
  provider: 'web-speech', language: 'en-US',
  segments: segments.map(([transcript, confidence]) => ({
    transcript, ...(confidence === undefined ? {} : { confidence }), alternatives: [],
  })),
});

/* ───────────────── Mock Web Speech API ───────────────── */
class MockRec {
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: ((event: SpeechRecognitionEvent) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null = null;
  onend: ((event: Event) => void) | null = null;
  onspeechstart: ((event: Event) => void) | null = null;
  onspeechend: ((event: Event) => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
}

/* attach to real window (provided by jsdom) */
beforeEach(() => {
  Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: MockRec });
});

describe('RecognitionService', () => {
  let svc: RecognitionService;
  let rec: MockRec;
  let processor: { onaudioprocess: ((event: AudioProcessingEvent) => void) | null; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    vi.useFakeTimers();
    processor = { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() };
    const fakeNavigator = Object.create(navigator) as Navigator;
    Object.defineProperty(fakeNavigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) },
    });
    vi.stubGlobal('navigator', fakeNavigator);
    vi.stubGlobal('AudioContext', class {
      destination = {};
      createMediaStreamSource = () => ({ connect: vi.fn() });
      createScriptProcessor = () => processor;
      resume = vi.fn(async () => undefined);
      close = vi.fn(async () => undefined);
    });
    svc = new RecognitionService({ continuous: true });
    rec = (svc as unknown as { rec: MockRec }).rec;
    await svc.start();
  });

  afterEach(() => {
    svc.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function end(recognizer = rec) {
    recognizer.onend?.(new Event('end'));
  }

  function result(texts: Array<{ text: string; final: boolean }>, recognizer = rec) {
    recognizer.onresult?.({
      resultIndex: 0,
      results: texts.map(({ text, final }) => Object.assign([{ transcript: text, confidence: 0.8 }], { isFinal: final })),
    } as unknown as SpeechRecognitionEvent);
  }

  it('emits final transcript', () => {
    const spy = vi.fn();
    svc.on('final', spy);

    rec.onresult?.({
      results: [Object.assign([{ transcript: 'hello' }], { isFinal: true })],
    } as unknown as SpeechRecognitionEvent);
    svc.stop();
    end();

    expect(spy).toHaveBeenCalledWith(webResult(['hello']));
  });

  it('emits partial transcript', () => {
    const spy = vi.fn();
    svc.on('partial', spy);

    rec.onresult?.({
      results: [Object.assign([{ transcript: 'hel' }], { isFinal: false })],
    } as unknown as SpeechRecognitionEvent);

    expect(spy).toHaveBeenCalledWith('hel');
  });

  it('enables interim results for responsive transcripts', () => {
    expect(rec.interimResults).toBe(true);
    expect(rec.maxAlternatives).toBeGreaterThan(1);
  });

  it('preserves all final alternatives and confidence values across browser restarts', () => {
    const final = vi.fn();
    svc.on('final', final);
    rec.onresult?.({ results: [Object.assign([
      { transcript: 'mute the base', confidence: 0.9 },
      { transcript: 'mute the bass', confidence: 0.5 },
    ], { isFinal: true })] } as unknown as SpeechRecognitionEvent);
    end();
    vi.advanceTimersByTime(250);
    result([{ text: 'and play', final: true }]);
    svc.stop();
    end();
    expect(final).toHaveBeenCalledExactlyOnceWith({
      provider: 'web-speech', language: 'en-US', segments: [
        { transcript: 'mute the base', confidence: 0.9, alternatives: [{ transcript: 'mute the bass', confidence: 0.5 }] },
        { transcript: 'and play', confidence: 0.8, alternatives: [] },
      ],
    });
  });

  function audio(voice: boolean, elapsed = 0) {
    vi.advanceTimersByTime(elapsed);
    processor.onaudioprocess?.({
      inputBuffer: { getChannelData: () => new Float32Array(4096).fill(voice ? 0.1 : 0) },
    } as unknown as AudioProcessingEvent);
  }

  it('uses microphone silence rather than delayed browser speech events and waits for final results', async () => {
    const final = vi.fn();
    svc.on('final', final);
    audio(true);
    result([{ text: 'play', final: false }]);
    rec.onspeechend?.(new Event('speechend'));
    audio(false, 999);
    expect(rec.stop).not.toHaveBeenCalled();
    audio(false, 1);
    expect(rec.stop).toHaveBeenCalledOnce();
    expect(final).not.toHaveBeenCalled();
    result([{ text: 'play', final: true }]);
    expect(final).not.toHaveBeenCalled();
    end();
    end();
    expect(final).toHaveBeenCalledExactlyOnceWith(webResult(['play', 0.8]));

    await svc.start();
    audio(true);
    result([{ text: 'stop', final: true }]);
    audio(false, 1000);
    end();
    expect(final.mock.calls).toEqual([[webResult(['play', 0.8])], [webResult(['stop', 0.8])]]);
  });

  it('keeps long sentences and natural pauses together and ignores silence before speech', () => {
    const final = vi.fn();
    svc.on('final', final);
    audio(false, 10000);
    expect(rec.stop).not.toHaveBeenCalled();
    audio(true);
    result([{ text: 'set the tempo', final: true }, { text: 'and', final: false }]);
    audio(false, 800);
    audio(true, 100);
    audio(false, 800);
    audio(true, 100);
    result([{ text: 'set the tempo', final: true }, { text: 'and play drums', final: true }]);
    expect(rec.stop).not.toHaveBeenCalled();
    audio(false, 1000);
    end();
    expect(final).toHaveBeenCalledExactlyOnceWith(webResult(['set the tempo', 0.8], ['and play drums', 0.8]));
  });

  it('does not submit an interim or incomplete result if recognition ends without finalizing it', () => {
    const final = vi.fn();
    const error = vi.fn();
    svc.on('final', final);
    svc.on('error', error);
    audio(true);
    result([{ text: 'mute bass', final: true }, { text: 'and solo', final: false }]);
    audio(false, 1000);
    end();
    expect(final).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('restarts browser disconnects without treating interim text as final', () => {
    const final = vi.fn();
    const error = vi.fn();
    svc.on('final', final);
    svc.on('error', error);
    audio(true);
    result([{ text: 'mute', final: false }]);
    end();
    vi.advanceTimersByTime(250);
    expect(rec.start).toHaveBeenCalledTimes(2);
    result([{ text: 'bass', final: true }]);
    audio(false, 750);
    end();
    expect(final).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('recovers from empty and empty interim results after microphone activity', async () => {
    const final = vi.fn();
    const error = vi.fn();
    const status = vi.fn();
    svc.on('final', final);
    svc.on('error', error);
    svc.on('status', status);
    audio(true);
    rec.onresult?.({ results: [Object.assign([{}], { isFinal: true })] } as unknown as SpeechRecognitionEvent);
    result([{ text: '  ', final: false }]);
    audio(false, 1000);
    end();
    expect(final).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(status).toHaveBeenLastCalledWith({ state: 'ready' });
    await svc.start();
    result([{ text: 'play', final: true }]);
    svc.stop();
    end();
    expect(final).toHaveBeenCalledExactlyOnceWith(webResult(['play', 0.8]));
  });

  it('times out wake captures without speech, but not after speech begins', async () => {
    svc.stop();
    end();
    const status = vi.fn();
    const final = vi.fn();
    svc.on('status', status);
    svc.on('final', final);
    await svc.start({ initialSilenceTimeoutMs: 8000 });
    rec.onerror?.({ error: 'no-speech' } as SpeechRecognitionErrorEvent);
    end();
    vi.advanceTimersByTime(8000);
    expect(rec.stop).toHaveBeenCalledTimes(2);
    end();
    expect(status).toHaveBeenLastCalledWith({ state: 'ready' });
    expect(final).not.toHaveBeenCalled();
    await svc.start({ initialSilenceTimeoutMs: 8000 });
    audio(true);
    vi.advanceTimersByTime(8000);
    expect(rec.stop).toHaveBeenCalledTimes(2);
  });

  it('retries no-speech timeouts while waiting and reports repeated disconnects', () => {
    const error = vi.fn();
    svc.on('error', error);
    for (const delay of [250, 250, 250]) {
      rec.onerror?.({ error: 'no-speech' } as SpeechRecognitionErrorEvent);
      end();
      vi.advanceTimersByTime(delay);
    }
    expect(rec.start).toHaveBeenCalledTimes(4);
    expect(error).not.toHaveBeenCalled();
    for (const delay of [2000, 2000, 2000, 2000, 2000]) {
      end();
      vi.advanceTimersByTime(delay);
    }
    end();
    expect(error).toHaveBeenCalledExactlyOnceWith(new Error('Speech recognition repeatedly disconnected'));
  });

  it('uses a configurable silence threshold', async () => {
    svc.dispose();
    svc = new RecognitionService({ silenceMs: 1500 });
    rec = (svc as unknown as { rec: MockRec }).rec;
    await svc.start();
    audio(true);
    result([{ text: 'play', final: true }]);
    audio(false, 1499);
    expect(rec.stop).not.toHaveBeenCalled();
    audio(false, 1);
    expect(rec.stop).toHaveBeenCalledOnce();
    end();
  });

  it('preserves a late final result when manually stopped and rejects starts while stopping', async () => {
    const final = vi.fn();
    svc.on('final', final);
    result([{ text: 'play', final: false }]);
    svc.stop();
    await expect(svc.start()).rejects.toThrow('still stopping');
    result([{ text: 'play the drums', final: true }]);
    end();
    expect(final).toHaveBeenCalledExactlyOnceWith(webResult(['play the drums', 0.8]));
    await svc.start();
    expect(rec.start).toHaveBeenCalledTimes(2);
  });

  it('cleans up a pending restart on stop and surfaces fatal recognition errors', async () => {
    const error = vi.fn();
    svc.on('error', error);
    end();
    svc.stop();
    vi.advanceTimersByTime(2000);
    expect(rec.start).toHaveBeenCalledOnce();
    await svc.start();
    rec.onerror?.({ error: 'not-allowed' } as SpeechRecognitionErrorEvent);
    end();
    vi.advanceTimersByTime(2000);
    expect(error).toHaveBeenCalledExactlyOnceWith(new Error('not-allowed'));
    expect(rec.start).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending microphone permission request and remains ready', async () => {
    svc.dispose();
    let resolveStream: ((stream: MediaStream) => void) | undefined;
    const stopTrack = vi.fn();
    vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockImplementationOnce(() => new Promise((resolve) => {
      resolveStream = resolve;
    }));
    svc = new RecognitionService();
    rec = (svc as unknown as { rec: MockRec }).rec;
    const status = vi.fn();
    svc.on('status', status);
    const start = svc.start();
    svc.stop();
    resolveStream?.({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream);
    await start;
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(rec.start).not.toHaveBeenCalled();
    expect(status).toHaveBeenLastCalledWith({ state: 'ready' });
  });
});
