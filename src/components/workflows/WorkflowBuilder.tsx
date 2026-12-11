"use client";

import type { Workflow, WorkflowAction } from "@/domains/workflows";
import WorkflowEditor from "./WorkflowEditor";
import WorkflowList from "./WorkflowList";

type Props = {
  workflows: Workflow[];
  selectedWorkflowId: string | null;
  midiOutputs: string[];
  onCreate: () => void;
  onSelect: (id: string) => void;
  onUpdateWorkflow: (id: string, patch: Partial<Pick<Workflow, "trigger" | "enabled">>) => void;
  onDeleteWorkflow: (id: string) => void;
  onAddAction: (workflowId: string, type: WorkflowAction["type"]) => void;
  onUpdateAction: (workflowId: string, actionId: string, update: (action: WorkflowAction) => WorkflowAction) => void;
  onDeleteAction: (workflowId: string, actionId: string) => void;
  onDuplicateAction: (workflowId: string, actionId: string) => void;
  onMoveAction: (workflowId: string, index: number, offset: -1 | 1) => void;
};

export default function WorkflowBuilder({ workflows, selectedWorkflowId, midiOutputs, onCreate, onSelect, ...editorHandlers }: Props) {
  const selected = workflows.find((workflow) => workflow.id === selectedWorkflowId);

  return (
    <section className="workflow-panel" aria-labelledby="workflow-heading">
      <header className="panel-heading workflow-panel-heading">
        <div>
          <p className="eyebrow">COMMAND DESIGN</p>
          <h2 id="workflow-heading">Workflows</h2>
        </div>
        <button className="button button-primary" type="button" onClick={onCreate}>
          <span aria-hidden="true">+</span> New workflow
        </button>
      </header>

      <div className="workflow-layout">
        <WorkflowList workflows={workflows} selectedWorkflowId={selectedWorkflowId} onSelect={onSelect} />
        {selected ? (
          <WorkflowEditor workflow={selected} midiOutputs={midiOutputs} {...editorHandlers} />
        ) : (
          <div className="workflow-editor workflow-empty-editor">
            <p className="eyebrow">WORKFLOW EDITOR</p>
            <h3>Create a trigger, then add actions.</h3>
            <button className="button button-primary" type="button" onClick={onCreate}>New workflow</button>
          </div>
        )}
      </div>
    </section>
  );
}
