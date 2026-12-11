import type { MantraEngine, RecognitionInput } from "mantra-engine";
import type { Report } from "@/domains/activity";
import { LIVE_DISCONNECTED } from "@/domains/session/messages";
import type { LiveSession } from "@/domains/session/LiveSession";
import { normalizeTrigger, type Workflow } from "@/domains/workflows";
import { WORKFLOW_RUNNING } from "@/domains/workflows/messages";
import type { RunnerSession, WorkflowRunner } from "@/domains/workflows/WorkflowRunner";

/** `ignored`: nothing was started; `error`: the command could not be run; `done`: it was dispatched. */
export type TranscriptOutcome = "ignored" | "error" | "done";

export type TranscriptSession = Pick<LiveSession, "ensureConnected" | "runText"> & RunnerSession;

export type TranscriptDeps = {
  getSession: () => TranscriptSession | null;
  engine: Pick<MantraEngine, "parseRecognition">;
  runner: Pick<WorkflowRunner, "running" | "run">;
  getWorkflows: () => Workflow[];
  report: Report;
};

export type TranscriptLifecycle = {
  /** The command was accepted for processing. */
  onAccepted: (transcript: string) => void;
  /** The engine corrected the transcript. */
  onResolved: (transcript: string) => void;
};

const findWorkflow = (workflows: Workflow[], transcript: string) => {
  const trigger = normalizeTrigger(transcript);
  return workflows.find((workflow) => workflow.enabled && normalizeTrigger(workflow.trigger) === trigger);
};

/** Routes a spoken or typed command to a matching workflow, or to Live as interpreted text. */
export const processTranscript = async (
  input: RecognitionInput,
  deps: TranscriptDeps,
  lifecycle: TranscriptLifecycle
): Promise<TranscriptOutcome> => {
  const { report, runner } = deps;
  let transcript = input.segments.map((segment) => segment.transcript.trim()).filter(Boolean).join(" ");
  if (!transcript) return "ignored";
  if (runner.running) {
    report.fail(WORKFLOW_RUNNING);
    return "ignored";
  }
  report.clearError();
  lifecycle.onAccepted(transcript);

  const directWorkflow = findWorkflow(deps.getWorkflows(), transcript);
  const midiOnly = !!directWorkflow && directWorkflow.actions.length > 0 &&
    directWorkflow.actions.every((action) => action.type === "midi");
  const connected = midiOnly ? true : (await deps.getSession()?.ensureConnected()) ?? false;
  const session = deps.getSession();
  if (!connected || !session) {
    report.fail(LIVE_DISCONNECTED);
    return "error";
  }
  if (runner.running) {
    report.fail(WORKFLOW_RUNNING);
    return "error";
  }

  let result: ReturnType<MantraEngine["parseRecognition"]> | undefined;
  if (input.provider !== "typed") {
    try {
      result = deps.engine.parseRecognition(input);
    } catch (cause) {
      report.fail(cause instanceof Error ? cause.message : "Unable to interpret speech");
      return "error";
    }
    transcript = result.transcript;
    lifecycle.onResolved(transcript);
  }
  const workflow = directWorkflow ?? findWorkflow(deps.getWorkflows(), transcript);
  if (workflow) await runner.run(session, workflow);
  else session.runText(transcript, result);
  return "done";
};
