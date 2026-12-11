export type SelectOption<T extends string> = { value: T; label: string };

type Props<T extends string> = {
  id: string;
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  describedBy?: string;
};

export default function SelectField<T extends string>({ id, label, value, options, onChange, describedBy }: Props<T>) {
  return (
    <>
      <label className="field-label" htmlFor={id}>{label}</label>
      <select id={id} value={value} aria-describedby={describedBy} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </>
  );
}
