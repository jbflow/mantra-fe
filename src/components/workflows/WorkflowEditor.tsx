import { useEffect, useRef } from "react";
import type { Workflow, WorkflowAction } from "@/domains/workflows";
import ToggleField from "@/components/shared/ToggleField";
import ActionRow from "./ActionRow";

type Props = {
  workflow: Workflow;
  midiOutputs: string[];
  onUpdateWorkflow: (id: string, patch: Partial<Pick<Workflow, "trigger" | "enabled">>) => void;
  onDeleteWorkflow: (id: string) => void;
  onAddAction: (workflowId: string, type: WorkflowAction["type"]) => void;
  onUpdateAction: (workflowId: string, actionId: string, update: (action: WorkflowAction) => WorkflowAction) => void;
  onDeleteAction: (workflowId: string, actionId: string) => void;
  onDuplicateAction: (workflowId: string, actionId: string) => void;
  onMoveAction: (workflowId: string, index: number, offset: -1 | 1) => void;
};

export default function WorkflowEditor({
  workflow, midiOutputs, onUpdateWorkflow, onDeleteWorkflow, onAddAction,
  onUpdateAction, onDeleteAction, onDuplicateAction, onMoveAction
}: Props) {
  const actionList = useRef<HTMLOListElement>(null);
  const addTextButton = useRef<HTMLButtonElement>(null);
  // Set before a change that removes or disables the focused control; applied once the new render is committed.
  const pendingFocus = useRef<(() => void) | null>(null);

  useEffect(() => {
    const focusTarget = pendingFocus.current;
    pendingFocus.current = null;
    focusTarget?.();
  });

  const focusRowControl = (index: number, controls: string[]) => {
    const row = actionList.current?.children[index];
    for (const control of controls) {
      const button = row?.querySelector<HTMLButtonElement>(`[data-control="${control}"]`);
      if (button && !button.disabled) {
        button.focus();
        return;
      }
    }
  };

  const moveAction = (index: number, offset: -1 | 1) => {
    const control = offset < 0 ? "up" : "down";
    const fallback = offset < 0 ? "down" : "up";
    pendingFocus.current = () => focusRowControl(index + offset, [control, fallback]);
    onMoveAction(workflow.id, index, offset);
  };

  const deleteAction = (index: number, actionId: string) => {
    const remaining = workflow.actions.length - 1;
    pendingFocus.current = () => {
      if (remaining > 0) focusRowControl(Math.min(index, remaining - 1), ["delete"]);
      else addTextButton.current?.focus();
    };
    onDeleteAction(workflow.id, actionId);
  };

  return (
    <div className="workflow-editor">
      <div className="editor-title-row">
        <div>
          <p className="eyebrow">WHEN SOMEONE SAYS</p>
          <label className="visually-hidden" htmlFor="workflow-trigger">Trigger phrase</label>
          <input
            className="trigger-input"
            id="workflow-trigger"
            value={workflow.trigger}
            placeholder="e.g. start the chorus"
            onChange={(event) => onUpdateWorkflow(workflow.id, { trigger: event.target.value })}
          />
        </div>
        <div className="editor-commands">
          <ToggleField label="Enabled" checked={workflow.enabled} onChange={(enabled) => onUpdateWorkflow(workflow.id, { enabled })} />
          <button className="button button-subtle button-danger" type="button" onClick={() => onDeleteWorkflow(workflow.id)}>
            Delete workflow
          </button>
        </div>
      </div>

      <div className="actions-heading">
        <div>
          <p className="eyebrow">THEN RUN</p>
          <h3>Actions <span>{workflow.actions.length}</span></h3>
        </div>
        <div className="add-action-buttons">
          <button ref={addTextButton} className="button button-secondary" type="button" onClick={() => onAddAction(workflow.id, "text")}>+ MIP text</button>
          <button className="button button-secondary" type="button" onClick={() => onAddAction(workflow.id, "midi")}>+ MIDI</button>
        </div>
      </div>

      {workflow.actions.length === 0 ? (
        <div className="empty-actions">
          <span className="empty-actions-index">01</span>
          <p>Add a text command or MIDI message to this workflow.</p>
        </div>
      ) : (
        <ol className="action-list" ref={actionList}>
          {workflow.actions.map((action, index) => (
            <ActionRow
              key={action.id}
              action={action}
              index={index}
              isLast={index === workflow.actions.length - 1}
              midiOutputs={midiOutputs}
              onUpdate={(update) => onUpdateAction(workflow.id, action.id, update)}
              onMove={(offset) => moveAction(index, offset)}
              onDuplicate={() => onDuplicateAction(workflow.id, action.id)}
              onDelete={() => deleteAction(index, action.id)}
            />
          ))}
        </ol>
      )}
    </div>
  );
}
