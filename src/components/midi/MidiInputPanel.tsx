import InfoTip from "@/components/shared/InfoTip";

type Props = {
  midiReady: boolean;
  midiInputs: string[];
  midiOutputs: string[];
  selectedMidiInput: string;
  midiNote: number;
  learningMidi: boolean;
  onSelectInput: (value: string) => void;
  onLearnKey: () => void;
  onEnableMidi: () => void;
};

export default function MidiInputPanel({
  midiReady, midiInputs, midiOutputs, selectedMidiInput, midiNote, learningMidi,
  onSelectInput, onLearnKey, onEnableMidi
}: Props) {
  return (
    <section className="control-section device-section" aria-labelledby="device-heading">
      <div className="section-title-row">
        <div>
          <p className="eyebrow">02 / DEVICES</p>
          <div className="heading-with-tip">
            <h2 id="device-heading">MIDI input</h2>
            <InfoTip id="midi-input-tip" label="MIDI input" text="Pick the device Mantra listens to. Learn key maps the Speak button to a note from your hardware controller." />
          </div>
        </div>
        <span className={`connection-label ${midiReady ? "is-connected" : ""}`}>{midiReady ? "READY" : "OFF"}</span>
      </div>
      {midiInputs.length > 0 ? (
        <label className="field-label" htmlFor="midi-input">Input port
          <select id="midi-input" value={selectedMidiInput} onChange={(event) => onSelectInput(event.target.value)}>
            {midiInputs.map((port) => <option key={port} value={port}>{port}</option>)}
          </select>
        </label>
      ) : <p className="quiet-copy">Connect a MIDI input to map a hardware button.</p>}
      <div className="midi-map-row">
        <div><span className="field-label">Speak key</span><strong className="mapped-note">MIDI note {midiNote}</strong></div>
        <button
          className={`button ${learningMidi ? "button-learn-active" : "button-secondary"}`}
          type="button"
          aria-pressed={learningMidi}
          onClick={onLearnKey}
        >{learningMidi ? "Press a key…" : "Learn key"}</button>
      </div>
      <button className="button button-full button-secondary" type="button" onClick={onEnableMidi}>
        {midiReady ? "Refresh devices" : "Enable WebMIDI"}
      </button>
      {midiOutputs.length > 0 && <p className="quiet-copy">{midiOutputs.length} MIDI output{midiOutputs.length === 1 ? "" : "s"} available to workflows.</p>}
    </section>
  );
}
