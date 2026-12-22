"use client";

import { useEffect, useRef } from "react";
import type { Workflow, WorkflowAction } from "@/domains/workflows";
import InfoTip from "@/components/shared/InfoTip";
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

export default function WorkflowBuilder({ workflows, selectedWorkflowId, midiOutputs, onCreate, onSelect, onDeleteWorkflow, ...editorHandlers }: Props) {
  const selected = workflows.find((workflow) => workflow.id === selectedWorkflowId);
  const panelRef = useRef<HTMLElement>(null);
  // Set before a state change that removes the focused control; applied once the new render is committed.
  const pendingFocus = useRef<(() => void) | null>(null);

  useEffect(() => {
    const focusTarget = pendingFocus.current;
    pendingFocus.current = null;
    focusTarget?.();
  });

  const create = () => {
    pendingFocus.current = () => panelRef.current?.querySelector<HTMLInputElement>("#workflow-trigger")?.focus();
    onCreate();
  };

  const deleteWorkflow = (id: string) => {
    pendingFocus.current = () => {
      const panel = panelRef.current;
      const target = panel?.querySelector<HTMLButtonElement>(".workflow-list-item[aria-current='true']")
        ?? panel?.querySelector<HTMLButtonElement>(".workflow-panel-heading .button-primary");
      target?.focus();
    };
    onDeleteWorkflow(id);
  };

  return (
    <section className="workflow-panel" aria-labelledby="workflow-heading" ref={panelRef}>
      <header className="panel-heading workflow-panel-heading">
        <div>
          <p className="eyebrow">COMMAND DESIGN</p>
          <div className="heading-with-tip">
            <h2 id="workflow-heading">Workflows</h2>
            <InfoTip id="workflow-tip" label="workflows" text="One phrase runs a sequence of steps: Ableton commands in plain language, or MIDI messages sent through Web MIDI. Steps run in order." />
          </div>
        </div>
        <button className="button button-primary" type="button" onClick={create}>
          <span aria-hidden="true">+</span> New workflow
        </button>
      </header>

      <div className="workflow-layout">
        <WorkflowList workflows={workflows} selectedWorkflowId={selectedWorkflowId} onSelect={onSelect} />
        {selected ? (
          <WorkflowEditor workflow={selected} midiOutputs={midiOutputs} onDeleteWorkflow={deleteWorkflow} {...editorHandlers} />
        ) : (
          <div className="workflow-editor workflow-empty-editor">
            <p className="eyebrow">WORKFLOW EDITOR</p>
            <h3>Create a trigger, then add actions.</h3>
            <button className="button button-primary" type="button" onClick={create}>New workflow</button>
          </div>
        )}
      </div>
    </section>
  );
}
