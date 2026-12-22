import type { WorkflowAction } from "@/domains/workflows";
import MidiActionFields from "./MidiActionFields";
import TextActionFields from "./TextActionFields";

type Props = {
  action: WorkflowAction;
  index: number;
  isLast: boolean;
  midiOutputs: string[];
  onUpdate: (update: (action: WorkflowAction) => WorkflowAction) => void;
  onMove: (offset: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
};

export default function ActionRow({ action, index, isLast, midiOutputs, onUpdate, onMove, onDuplicate, onDelete }: Props) {
  const number = index + 1;
  const isMidi = action.type === "midi";
  return (
    <li className="action-row">
      <div className="action-order" role="group" aria-label={`Action ${number}`}>{String(number).padStart(2, "0")}</div>
      <div className="action-content">
        <div className="action-title">
          <span className={`action-kind ${isMidi ? "action-kind-midi" : "action-kind-text"}`}>{isMidi ? "MIDI" : "MIP TEXT"}</span>
          <div className="action-controls">
            <button className="icon-button" type="button" data-control="up" aria-label={`Move action ${number} up`} disabled={index === 0} onClick={() => onMove(-1)}>↑</button>
            <button className="icon-button" type="button" data-control="down" aria-label={`Move action ${number} down`} disabled={isLast} onClick={() => onMove(1)}>↓</button>
            <button className="icon-button" type="button" data-control="duplicate" aria-label={`Duplicate action ${number}`} onClick={onDuplicate}>⧉</button>
            <button className="icon-button icon-button-danger" type="button" data-control="delete" aria-label={`Delete action ${number}`} onClick={onDelete}>×</button>
          </div>
        </div>
        {action.type === "text" ? (
          <TextActionFields
            action={action}
            onChange={(patch) => onUpdate((current) => (current.type === "text" ? { ...current, ...patch } : current))}
          />
        ) : (
          <MidiActionFields
            action={action}
            midiOutputs={midiOutputs}
            onChange={(patch) => onUpdate((current) => (current.type === "midi" ? { ...current, ...patch } : current))}
          />
        )}
      </div>
    </li>
  );
}
