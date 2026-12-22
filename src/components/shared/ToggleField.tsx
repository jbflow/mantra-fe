import { useId } from "react";
import InfoTip from "./InfoTip";

type Props = {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
  tip?: string;
};

export default function ToggleField({ label, checked, onChange, className, tip }: Props) {
  const tipId = useId();
  return (
    <div className={`toggle-row${className ? ` ${className}` : ""}`}>
      <label className="toggle-label">
        <input
          type="checkbox"
          checked={checked}
          aria-describedby={tip ? tipId : undefined}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{label}</span>
      </label>
      {tip && <InfoTip id={tipId} label={label} text={tip} />}
    </div>
  );
}
