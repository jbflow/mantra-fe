import type { Workflow } from "@/domains/workflows";

type Props = { workflows: Workflow[]; selectedWorkflowId: string | null; onSelect: (id: string) => void };

export default function WorkflowList({ workflows, selectedWorkflowId, onSelect }: Props) {
  return (
    <nav className="workflow-list" aria-label="Saved workflows">
      <div className="list-label">VOICE TRIGGERS <span>{workflows.length}</span></div>
      {workflows.length === 0 ? (
        <p className="empty-list">No workflows yet.</p>
      ) : workflows.map((workflow) => (
        <button
          className={`workflow-list-item ${workflow.id === selectedWorkflowId ? "is-selected" : ""}`}
          key={workflow.id}
          type="button"
          aria-current={workflow.id === selectedWorkflowId ? "true" : undefined}
          onClick={() => onSelect(workflow.id)}
        >
          <span className="workflow-list-state" aria-hidden="true" />
          <span className="workflow-list-copy">
            <strong>{workflow.trigger || "Untitled trigger"}</strong>
            <small>{workflow.actions.length} {workflow.actions.length === 1 ? "action" : "actions"}</small>
          </span>
          <span className="workflow-list-arrow" aria-hidden="true">›</span>
        </button>
      ))}
    </nav>
  );
}
