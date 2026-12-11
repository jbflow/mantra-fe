import type { Report } from "@/domains/activity";
import { CONNECTION_LOST, SYNC_FAILED } from "@/domains/session/messages";
import type { LiveSession } from "@/domains/session/LiveSession";
import { isMidiChannel, isMidiDataByte, midiBytes } from "@/domains/midi/messages";
import type { MidiWorkflowAction, Workflow } from "./index";
import {
  LIVE_ACTION_RUNNING, MIDI_DISABLED, MIDI_PORT_REQUIRED, MIDI_RANGE, WORKFLOW_RUNNING, workflowStopped
} from "./messages";

export type RunnerSession = Pick<
  LiveSession,
  "isOpen" | "hasSession" | "snapshotFailed" | "isBusy" | "waitForState" | "interpret" | "runWorkflowIntent"
>;

export type MidiOutput = { connectOutput: (port: string) => void; send: (bytes: number[]) => void };

/** Executes workflows one at a time: MIDI actions directly, text actions through a Live session. */
export class WorkflowRunner {
  running = false;

  constructor(private getMidi: () => MidiOutput | null, private report: Report) {}

  async run(session: RunnerSession, workflow: Workflow) {
    if (this.running) {
      this.report.fail(WORKFLOW_RUNNING);
      return;
    }
    if (session.isBusy()) {
      this.report.fail(LIVE_ACTION_RUNNING);
      return;
    }
    this.running = true;
    this.report.activity(`Workflow fired: ${workflow.trigger}`, "sent");
    try {
      this.validateMidiActions(workflow);
      await this.awaitSnapshotForText(session, workflow);
      for (const action of workflow.actions) {
        if (action.type === "midi") {
          this.sendMidi(action);
        } else if (!(await this.runText(session, workflow, action.text))) {
          return;
        }
      }
      this.report.activity(`Workflow completed: ${workflow.trigger}`, "received");
    } catch (cause) {
      this.report.fail(workflowStopped(workflow, `${cause instanceof Error ? cause.message : "Unknown error"}.`));
    } finally {
      this.running = false;
    }
  }

  private requireMidi() {
    const midi = this.getMidi();
    if (!midi) throw new Error(MIDI_DISABLED);
    return midi;
  }

  /** Rejects the whole workflow up front so a bad MIDI action cannot leave it half-executed. */
  private validateMidiActions(workflow: Workflow) {
    for (const action of workflow.actions) {
      if (action.type !== "midi") continue;
      if (!action.port.trim()) throw new Error(MIDI_PORT_REQUIRED);
      this.requireMidi().connectOutput(action.port);
      if (!isMidiChannel(action.channel) || !isMidiDataByte(action.data) || !isMidiDataByte(action.value)) {
        throw new Error(MIDI_RANGE);
      }
    }
  }

  private async awaitSnapshotForText(session: RunnerSession, workflow: Workflow) {
    if (!workflow.actions.some((action) => action.type === "text") || session.hasSession) return;
    if (session.snapshotFailed) throw new Error(SYNC_FAILED);
    await session.waitForState();
    if (!session.isOpen() || !session.hasSession) throw new Error(CONNECTION_LOST);
  }

  private sendMidi(action: MidiWorkflowAction) {
    const midi = this.requireMidi();
    midi.connectOutput(action.port);
    midi.send(midiBytes(action));
    this.report.activity(`Sent MIDI to ${action.port}`, "midi");
  }

  /** Returns false when the text could not be interpreted and the workflow must stop. */
  private async runText(session: RunnerSession, workflow: Workflow, text: string) {
    const interpretation = session.interpret(text);
    if (!interpretation.ok) {
      this.report.fail(interpretation.message);
      this.report.error(workflowStopped(workflow, interpretation.message));
      this.report.activity(`Workflow stopped: ${workflow.trigger}`, "error");
      return false;
    }
    for (const intent of interpretation.result.intents) {
      await session.runWorkflowIntent(intent);
      if (!session.isOpen() || !session.hasSession) throw new Error(CONNECTION_LOST);
    }
    return true;
  }
}
