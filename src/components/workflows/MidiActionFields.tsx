import { MIDI_CHANNELS, MIDI_DATA_MAX, type MidiMessageType } from "@/domains/midi/messages";
import type { MidiWorkflowAction } from "@/domains/workflows";

const MIDI_MESSAGES: Array<{ value: MidiMessageType; label: string }> = [
  { value: "note_on", label: "Note on" },
  { value: "note_off", label: "Note off" },
  { value: "control_change", label: "Control change" },
  { value: "program_change", label: "Program change" }
];

type Props = {
  action: MidiWorkflowAction;
  midiOutputs: string[];
  onChange: (patch: Partial<MidiWorkflowAction>) => void;
};

type NumberFieldProps = { label: string; value: number; min: number; max: number; onChange: (value: number) => void };

function NumberField({ label, value, min, max, onChange }: NumberFieldProps) {
  return (
    <label className="field-label midi-number-field">
      {label}
      <input type="number" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}

export default function MidiActionFields({ action, midiOutputs, onChange }: Props) {
  const listId = `midi-outputs-${action.id}`;
  return (
    <div className="midi-fields">
      <label className="field-label midi-port-field">
        Output port
        <input list={listId} value={action.port} placeholder="Ableton" onChange={(event) => onChange({ port: event.target.value })} />
        <datalist id={listId}>
          {midiOutputs.map((port) => <option key={port} value={port} />)}
        </datalist>
      </label>
      <label className="field-label midi-message-field">
        Message
        <select value={action.message} onChange={(event) => onChange({ message: event.target.value as MidiMessageType })}>
          {MIDI_MESSAGES.map((message) => <option key={message.value} value={message.value}>{message.label}</option>)}
        </select>
      </label>
      <NumberField label="Channel" value={action.channel} min={MIDI_CHANNELS.min} max={MIDI_CHANNELS.max} onChange={(channel) => onChange({ channel })} />
      <NumberField label="Data" value={action.data} min={0} max={MIDI_DATA_MAX} onChange={(data) => onChange({ data })} />
      <NumberField label="Value" value={action.value} min={0} max={MIDI_DATA_MAX} onChange={(value) => onChange({ value })} />
    </div>
  );
}
