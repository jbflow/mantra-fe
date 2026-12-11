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
          <button className="button button-secondary" type="button" onClick={() => onAddAction(workflow.id, "text")}>+ MIP text</button>
          <button className="button button-secondary" type="button" onClick={() => onAddAction(workflow.id, "midi")}>+ MIDI</button>
        </div>
      </div>

      {workflow.actions.length === 0 ? (
        <div className="empty-actions">
          <span className="empty-actions-index">01</span>
          <p>Add a text command or MIDI message to this workflow.</p>
        </div>
      ) : (
        <ol className="action-list">
          {workflow.actions.map((action, index) => (
            <ActionRow
              key={action.id}
              action={action}
              index={index}
              isLast={index === workflow.actions.length - 1}
              midiOutputs={midiOutputs}
              onUpdate={(update) => onUpdateAction(workflow.id, action.id, update)}
              onMove={(offset) => onMoveAction(workflow.id, index, offset)}
              onDuplicate={() => onDuplicateAction(workflow.id, action.id)}
              onDelete={() => onDeleteAction(workflow.id, action.id)}
            />
          ))}
        </ol>
      )}
    </div>
  );
}
