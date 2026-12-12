import { beforeEach, describe, it, expect, vi } from 'vitest';
import { WakeWordDetector } from '@/domains/speech/WakeWordDetector';

const mock = vi.hoisted(() => ({
  instances: [] as Array<{
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    callbacks: Record<string, (value?: Error) => void>;
  }>,
}));

vi.mock('bumblebee-hotword', () => ({
  default: class {
    start = vi.fn();
    stop = vi.fn();
    callbacks: Record<string, (value?: Error) => void> = {};
    constructor() { mock.instances.push(this); }
    addHotword() {}
    setHotword() {}
    setSensitivity() {}
    setWorkersPath() {}
    on(event: string, callback: (value?: Error) => void) { this.callbacks[event] = callback; }
    off() {}
  },
}));

async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe('WakeWordDetector', () => {
  beforeEach(() => { mock.instances = []; });

  it('serializes microphone startup across stopped and replacement listeners', async () => {
    const first = new WakeWordDetector();
    const second = new WakeWordDetector();
    const ready = vi.fn();
    second.on('ready', ready);
    first.start();
    await vi.waitFor(() => expect(mock.instances).toHaveLength(1));
    const old = mock.instances[0];
    expect(old.start).toHaveBeenCalledOnce();
    first.stop();
    second.start();
    await flush();
    expect(mock.instances).toHaveLength(1);
    old.callbacks.analyser();
    await vi.waitFor(() => expect(mock.instances).toHaveLength(2));
    expect(old.stop).toHaveBeenCalledOnce();
    expect(mock.instances).toHaveLength(2);
    const next = mock.instances[1];
    expect(next.start).toHaveBeenCalledOnce();
    next.callbacks.analyser();
    await flush();
    expect(ready).toHaveBeenCalledOnce();
    second.start();
    expect(next.start).toHaveBeenCalledOnce();
    second.stop();
  });

  it('reports microphone errors and releases queued startup', async () => {
    const first = new WakeWordDetector();
    const second = new WakeWordDetector();
    const error = vi.fn();
    first.on('error', error);
    first.start();
    await vi.waitFor(() => expect(mock.instances).toHaveLength(1));
    second.start();
    mock.instances[0].callbacks.error(new Error('Permission denied'));
    await vi.waitFor(() => expect(mock.instances).toHaveLength(2));
    expect(error).toHaveBeenCalledExactlyOnceWith(new Error('Permission denied'));
    expect(mock.instances[1].start).toHaveBeenCalledOnce();
    mock.instances[1].callbacks.analyser();
    await flush();
    second.stop();
  });

  it('waits for a pending microphone startup to stop before resolving', async () => {
    const detector = new WakeWordDetector();
    detector.start();
    await vi.waitFor(() => expect(mock.instances).toHaveLength(1));
    const stopped = vi.fn();
    const completion = detector.stopAndWait().then(stopped);
    await flush();
    expect(stopped).not.toHaveBeenCalled();
    mock.instances[0].callbacks.analyser();
    await completion;
    expect(mock.instances[0].stop).toHaveBeenCalledOnce();
    expect(stopped).toHaveBeenCalledOnce();
  });

  it('reports a failure to stop before allowing speech feedback', async () => {
    const detector = new WakeWordDetector();
    detector.start();
    await vi.waitFor(() => expect(mock.instances).toHaveLength(1));
    mock.instances[0].callbacks.analyser();
    await flush();
    mock.instances[0].stop.mockImplementation(() => { throw new Error('stop failed'); });
    await expect(detector.stopAndWait()).rejects.toThrow('stop failed');
  });

  it('emits wake event with hotword name', () => {
    const det = new WakeWordDetector();
    const spy = vi.fn();
    det.on('wake', spy);
    det.trigger('bumblebee');
    expect(spy).toHaveBeenCalledWith('bumblebee');
  });

  it('defaults to bumblebee hotword', () => {
    const det = new WakeWordDetector();
    const spy = vi.fn();
    det.on('wake', spy);
    det.trigger();
    expect(spy).toHaveBeenCalledWith('bumblebee');
  });

  it('allows setting different hotword', () => {
    const det = new WakeWordDetector({ hotword: 'jarvis' });
    const spy = vi.fn();
    det.on('wake', spy);
    det.trigger('jarvis');
    expect(spy).toHaveBeenCalledWith('jarvis');
  });

  it('throws on invalid hotword', () => {
    const det = new WakeWordDetector();
    expect(() => det.setHotword('invalid')).toThrow();
  });
});
