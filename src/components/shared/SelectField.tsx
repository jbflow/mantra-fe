import { useId } from "react";
import InfoTip from "./InfoTip";

export type SelectOption<T extends string> = { value: T; label: string };

type Props<T extends string> = {
  id: string;
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  tip?: string;
};

export default function SelectField<T extends string>({ id, label, value, options, onChange, tip }: Props<T>) {
  const tipId = useId();
  return (
    <>
      <label className="field-label" htmlFor={id}>{label}</label>
      <select id={id} value={value} aria-describedby={tip ? tipId : undefined} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {tip && <InfoTip id={tipId} label={label} text={tip} />}
    </>
  );
}
