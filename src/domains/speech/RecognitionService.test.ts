import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RecognitionService } from './RecognitionService';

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

    expect(spy).toHaveBeenCalledWith('hello');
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

  async function recognize(alternatives: Array<[string, number]>, isFinal = true) {
    const service = new RecognitionService();
    const recognizer = (service as unknown as { rec: MockRec }).rec;
    await service.start();
    const spy = vi.fn();
    service.on(isFinal ? 'final' : 'partial', spy);
    const result = Object.assign(
      alternatives.map(([transcript, confidence]) => ({ transcript, confidence })),
      { isFinal },
    );
    recognizer.onresult?.({ results: [result] } as unknown as SpeechRecognitionEvent);
    if (isFinal) {
      service.stop();
      end(recognizer);
    }
    const text = spy.mock.calls[0][0];
    service.dispose();
    return text;
  }

  it('prefers a similar actionable alternative with a protocol role', async () => {
    expect(await recognize([['mute the base', 0.8], ['mute the bass', 0.76]])).toBe('mute the bass');
  });

  it('matches whole multi-word vocabulary terms without substring matches', async () => {
    expect(await recognize([['mute electric guitar', 0.7], ['mute eclectic guitar', 0.7]])).toBe('mute electric guitar');
    expect(await recognize([['mute eclectic guitar', 0.7], ['mute electric guitar', 0.7]])).toBe('mute electric guitar');
    expect(await recognize([['the bassoon is loud', 0.7], ['the bass is loud', 0.7]])).toBe('the bassoon is loud');
  });

  it('respects a clear confidence advantage and does not change unrelated speech', async () => {
    expect(await recognize([['mute the base', 0.95], ['mute the bass', 0.6]])).toBe('mute the base');
    expect(await recognize([['play outside', 0.8], ['play the drums', 0.79]])).toBe('play outside');
    expect(await recognize([['the base is covered', 0.8], ['the bass is covered', 0.79]])).toBe('the base is covered');
  });

  it('uses non-protocol musical vocabulary to rank similar command alternatives', async () => {
    expect(await recognize([['add river to the track', 0.8], ['add reverb to the track', 0.77]])).toBe('add reverb to the track');
    expect(await recognize([['add river to the midi track', 0.8], ['add reverb to the midi track', 0.79]])).toBe('add reverb to the midi track');
    expect(await recognize([['adjust the lfo on the escalator', 0.8], ['adjust the lfo on the oscillator', 0.77]])).toBe('adjust the lfo on the oscillator');
    expect(await recognize([['add river to the track', 0.95], ['add reverb to the track', 0.6]])).toBe('add river to the track');
    expect(await recognize([['move the base', 0.8], ['move the bass', 0.79]])).toBe('move the base');
  });

  it('uses v0.3 parameter and parameter-series commands to rank alternatives', async () => {
    expect(await recognize([
      ['increase attack on base by 5 ms', 0.8],
      ['increase attack on bass by 5 ms', 0.79],
    ])).toBe('increase attack on bass by 5 ms');
    expect(await recognize([
      ['map pitch from base to lead', 0.8],
      ['map pitch from bass to lead', 0.79],
    ])).toBe('map pitch from bass to lead');
  });

  it('normalizes contextual musical terms only in final English results', async () => {
    expect(await recognize([['add a saw tooth oscillator to the synth', 0.8]])).toBe('add a sawtooth oscillator to the synth');
    expect(await recognize([['add a saw tooth oscillator to the synth', 0.8]], false)).toBe('add a saw tooth oscillator to the synth');
  });

  it('does not change numbers and uses recognizer order when confidence is missing', async () => {
    expect(await recognize([['set tempo to 120', 0.7], ['set tempo to 130', 0.9]])).toBe('set tempo to 120');
    expect(await recognize([['transpose bass by -2', 0.7], ['transpose bass by 2', 0.9]])).toBe('transpose bass by -2');
    expect(await recognize([['hello world', 0], ['hello word', 0]])).toBe('hello world');
    expect(await recognize([['mute the base', 0], ['mute the bass', 0]])).toBe('mute the bass');
  });

  it('keeps interim and non-English transcripts unchanged', async () => {
    expect(await recognize([['mute the base', 0.8], ['mute the bass', 0.79]], false)).toBe('mute the base');
    const other = new RecognitionService({ lang: 'fr-FR' });
    const otherRec = (other as unknown as { rec: MockRec }).rec;
    const spy = vi.fn();
    other.on('final', spy);
    await other.start();
    const result = Object.assign([{ transcript: 'mute the base', confidence: 0.8 }, { transcript: 'mute the bass', confidence: 0.79 }], { isFinal: true });
    otherRec.onresult?.({ results: [result] } as unknown as SpeechRecognitionEvent);
    other.stop();
    end(otherRec);
    expect(spy).toHaveBeenCalledWith('mute the base');
    other.dispose();
  });

  it('corrects command-shaped misrecognitions using engine-valid terminology', async () => {
    expect(await recognize([['mute the high hat', 0.8]])).toBe('mute the hihat');
    expect(await recognize([['quant eyes the hi-hat', 0.8]])).toBe('quantize the hihat');
    expect(await recognize([['metro gnome on', 0.8]])).toBe('metronome on');
    expect(await recognize([['cord progression C G Am F', 0.8]])).toBe('chord progression C G Am F');
  });

  it('does not correct ordinary speech, names, partials, or invalid commands', async () => {
    expect(await recognize([['I bought a high hat', 0.8]])).toBe('I bought a high hat');
    expect(await recognize([['rename track one to high hat', 0.8]])).toBe('rename track one to high hat');
    expect(await recognize([['mute the high hat shop', 0.8]])).toBe('mute the high hat shop');
    expect(await recognize([['quant eyes everything', 0.8]])).toBe('quant eyes everything');
    expect(await recognize([['metro gnome on', 0.8]], false)).toBe('metro gnome on');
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
    expect(final).toHaveBeenCalledExactlyOnceWith('play');

    await svc.start();
    audio(true);
    result([{ text: 'stop', final: true }]);
    audio(false, 1000);
    end();
    expect(final.mock.calls).toEqual([['play'], ['stop']]);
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
    expect(final).toHaveBeenCalledExactlyOnceWith('set the tempo and play drums');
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
    expect(error).toHaveBeenCalledExactlyOnceWith(new Error('Speech recognition ended without a final transcript'));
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
    expect(error).toHaveBeenCalledOnce();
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
    expect(final).toHaveBeenCalledExactlyOnceWith('play the drums');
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
