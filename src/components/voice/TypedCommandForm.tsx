type Props = { value: string; onChange: (value: string) => void; onSubmit: () => void };

export default function TypedCommandForm({ value, onChange, onSubmit }: Props) {
  return (
    <form className="typed-command-form" onSubmit={(event) => {
      event.preventDefault();
      onSubmit();
    }}>
      <label className="field-label" htmlFor="typed-command">Type a command</label>
      <div className="typed-command-row">
        <input id="typed-command" value={value} onChange={(event) => onChange(event.target.value)} placeholder="play, or a workflow trigger" />
        <button className="button button-dark" type="submit" disabled={!value.trim()}>Run</button>
      </div>
    </form>
  );
}
