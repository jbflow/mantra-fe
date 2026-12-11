export type MidiMessageType = "note_on" | "note_off" | "control_change" | "program_change";

const MIDI_MESSAGE_TYPES: readonly MidiMessageType[] = ["note_on", "note_off", "control_change", "program_change"];

export const isMidiMessage = (value: unknown): value is MidiMessageType =>
  MIDI_MESSAGE_TYPES.some((type) => type === value);

export const NOTE_ON_STATUS = 0x90;

const STATUS_BYTES: Record<MidiMessageType, number> = {
  note_on: NOTE_ON_STATUS,
  note_off: 0x80,
  control_change: 0xb0,
  program_change: 0xc0
};

export const MIDI_CHANNELS = { min: 1, max: 16 } as const;
export const MIDI_DATA_MAX = 127;

type MidiMessage = { message: MidiMessageType; channel: number; data: number; value: number };

export const isMidiDataByte = (value: number) => Number.isInteger(value) && value >= 0 && value <= MIDI_DATA_MAX;
export const isMidiChannel = (value: number) =>
  Number.isInteger(value) && value >= MIDI_CHANNELS.min && value <= MIDI_CHANNELS.max;

/** Encodes a channel message; program changes carry no value byte. */
export const midiBytes = ({ message, channel, data, value }: MidiMessage) => {
  const status = STATUS_BYTES[message] + channel - 1;
  return message === "program_change" ? [status, data] : [status, data, value];
};

/** True for a note-on that actually sounds (velocity 0 is a note-off by convention). */
export const isNoteOn = (data: Uint8Array) => ((data[0] ?? 0) & 0xf0) === NOTE_ON_STATUS && (data[2] ?? 0) > 0;
