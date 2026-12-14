import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MidiRouter } from '@/domains/midi/MidiRouter';

/* ---------- Mock Web‑MIDI helpers ---------- */
class MockPort {
  id = this.name;                                 // MIDIPort requires id
  onmidimessage: ((e: MIDIMessageEvent) => void) | null = null;
  send = vi.fn();
  /* EventTarget no‑ops */
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  dispatchEvent = vi.fn().mockReturnValue(false);
  constructor(public name: string, public type: 'input' | 'output') {}
}

/**
 * Creates a fully‑typed MIDIAccess mock
 * so TS sees .inputs and .outputs during construction.
 */
function makeAccess(): MIDIAccess {
  const inputs  = new Map<string, MIDIInput>();
  const outputs = new Map<string, MIDIOutput>();

  inputs.set('IN',  new MockPort('IN',  'input')  as unknown as MIDIInput);
  outputs.set('OUT', new MockPort('OUT', 'output') as unknown as MIDIOutput);

  return {
    inputs,
    outputs,
    onstatechange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn().mockReturnValue(false),
  } as unknown as MIDIAccess;
}


const requestMIDIAccessMock = vi.fn();
vi.stubGlobal('navigator', { requestMIDIAccess: requestMIDIAccessMock });

describe('MidiRouter', () => {
  let midi: MidiRouter;
  let access: MIDIAccess;

  beforeEach(async () => {
    access = makeAccess();
    requestMIDIAccessMock.mockResolvedValueOnce(access);

    midi = new MidiRouter();
    await midi.init();
  });

  it('lists ports', () => {
    const { inputs, outputs } = midi.listPorts();
    expect(inputs).toEqual(['IN']);
    expect(outputs).toEqual(['OUT']);
  });

  it('explains when WebMIDI is unavailable', async () => {
    const request = navigator.requestMIDIAccess;
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: undefined });
    try {
      await expect(new MidiRouter().init()).rejects.toThrow('WebMIDI is not available');
    } finally {
      Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: request });
    }
  });

  it('receives messages', () => {
    const spy = vi.fn();
    midi.on('message', spy);

    midi.connectInput('IN');
    const port = access.inputs.get('IN')!;
    port.onmidimessage!({ data: new Uint8Array([144, 60, 100]) } as unknown as MIDIMessageEvent);

    expect(spy).toHaveBeenCalledWith({
      port: 'IN',
      data: new Uint8Array([144, 60, 100]),
    });
  });

  it('sends bytes', () => {
    midi.connectOutput('OUT');
    midi.send([176, 1, 127]);

    const port = access.outputs.get('OUT')!;
    expect(port.send).toHaveBeenCalledWith([176, 1, 127]);
  });

  it('connects unnamed outputs using the id reported by listPorts', () => {
    const port = access.outputs.get('OUT')!;
    Object.defineProperty(port, 'name', { value: undefined });
    expect(midi.listPorts().outputs).toEqual(['OUT']);
    midi.connectOutput('OUT');
    midi.send([0x90, 60, 100]);
    expect(port.send).toHaveBeenCalledWith([0x90, 60, 100]);
  });

  it('rejects outputs that disconnect or disappear before send', () => {
    const port = access.outputs.get('OUT')!;
    midi.connectOutput('OUT');
    Object.defineProperty(port, 'state', { value: 'disconnected', configurable: true });
    expect(() => midi.send([0x90, 60, 100])).toThrow('MIDI output "OUT" is disconnected');
    expect(port.send).not.toHaveBeenCalled();
    expect(() => midi.connectOutput('OUT')).toThrow('MIDI output "OUT" is disconnected');
    Object.defineProperty(port, 'state', { value: 'connected', configurable: true });
    Object.defineProperty(access, 'outputs', { value: new Map() });
    expect(() => midi.send([0x90, 60, 100])).toThrow('MIDI output "OUT" is disconnected');
  });

  it('does not silently select between outputs with the same name', () => {
    const first = access.outputs.get('OUT')!;
    const second = makeAccess().outputs.get('OUT')!;
    Object.defineProperty(access, 'outputs', {
      value: new Map([['first', first], ['second', second]]),
    });
    expect(() => midi.connectOutput('OUT')).toThrow('MIDI output "OUT" is ambiguous');
  });
});
