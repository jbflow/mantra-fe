import type { Workflow } from "./index";

export const WORKFLOW_RUNNING = "A workflow is still running. Retry when it completes.";
export const LIVE_ACTION_RUNNING = "Another Ableton action is still running. Retry the workflow after it completes.";
export const MIDI_DISABLED = "Enable MIDI before running MIDI workflow actions.";
export const MIDI_PORT_REQUIRED = "Choose an output port for each MIDI action.";
export const MIDI_RANGE = "MIDI channel must be 1–16 and data and value must be 0–127.";

export const workflowStopped = (workflow: Workflow, reason: string) =>
  `Workflow "${workflow.trigger}" stopped: ${reason} Earlier actions may have completed.`;
