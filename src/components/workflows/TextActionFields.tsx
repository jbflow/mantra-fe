import type { TextWorkflowAction } from "@/domains/workflows";

type Props = { action: TextWorkflowAction; onChange: (patch: Partial<TextWorkflowAction>) => void };

export default function TextActionFields({ action, onChange }: Props) {
  return (
    <label className="field-label">
      MIP command text
      <textarea
        rows={2}
        value={action.text}
        placeholder="set tempo to 120 and play"
        onChange={(event) => onChange({ text: event.target.value })}
      />
    </label>
  );
}
