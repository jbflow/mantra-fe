import { useCallback, useEffect, useRef, useState } from "react";
import { getStorage } from "@/domains/shared/storage";
import {
  appendWorkflowAction,
  createWorkflow,
  createWorkflowAction,
  duplicateWorkflowAction,
  moveWorkflowAction,
  parseWorkflows,
  removeWorkflowAction,
  updateWorkflowAction,
  updateWorkflowById,
  WORKFLOWS_STORAGE_KEY,
  type Workflow,
  type WorkflowAction
} from "@/domains/workflows";

/** The user's workflows, their selection, editing operations and localStorage persistence. */
export const useWorkflows = () => {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const workflowsRef = useRef(workflows);
  workflowsRef.current = workflows;

  useEffect(() => {
    const stored = parseWorkflows(getStorage().getItem(WORKFLOWS_STORAGE_KEY));
    setWorkflows(stored);
    setSelectedWorkflowId(stored[0]?.id ?? null);
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (loaded) getStorage().setItem(WORKFLOWS_STORAGE_KEY, JSON.stringify(workflows));
  }, [loaded, workflows]);

  const edit = useCallback((workflowId: string, change: (workflow: Workflow) => Workflow) => {
    setWorkflows((current) => updateWorkflowById(current, workflowId, change));
  }, []);

  const create = useCallback(() => {
    const workflow = createWorkflow();
    setWorkflows((current) => [...current, workflow]);
    setSelectedWorkflowId(workflow.id);
  }, []);

  const remove = useCallback((id: string) => {
    const next = workflowsRef.current.filter((workflow) => workflow.id !== id);
    setWorkflows(next);
    setSelectedWorkflowId(next[0]?.id ?? null);
  }, []);

  return {
    workflows,
    getWorkflows: useCallback(() => workflowsRef.current, []),
    selectedWorkflowId,
    select: setSelectedWorkflowId,
    create,
    remove,
    update: useCallback((id: string, patch: Partial<Pick<Workflow, "trigger" | "enabled">>) =>
      edit(id, (workflow) => ({ ...workflow, ...patch })), [edit]),
    addAction: useCallback((id: string, type: WorkflowAction["type"]) => {
      const action = createWorkflowAction(type);
      edit(id, (workflow) => appendWorkflowAction(workflow, action));
    }, [edit]),
    updateAction: useCallback((id: string, actionId: string, update: (action: WorkflowAction) => WorkflowAction) =>
      edit(id, (workflow) => updateWorkflowAction(workflow, actionId, update)), [edit]),
    deleteAction: useCallback((id: string, actionId: string) =>
      edit(id, (workflow) => removeWorkflowAction(workflow, actionId)), [edit]),
    duplicateAction: useCallback((id: string, actionId: string) =>
      edit(id, (workflow) => duplicateWorkflowAction(workflow, actionId)), [edit]),
    moveAction: useCallback((id: string, index: number, offset: -1 | 1) =>
      edit(id, (workflow) => ({ ...workflow, actions: moveWorkflowAction(workflow.actions, index, offset) })), [edit])
  };
};
