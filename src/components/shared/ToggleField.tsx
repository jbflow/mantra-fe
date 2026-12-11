type Props = {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
};

export default function ToggleField({ label, checked, onChange, className }: Props) {
  return (
    <label className={`toggle-label${className ? ` ${className}` : ""}`}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
