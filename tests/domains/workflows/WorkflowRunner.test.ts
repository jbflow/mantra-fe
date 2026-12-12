import { describe, expect, it, vi } from "vitest";
import type { Intent } from "musical-intent-protocol";
import { WorkflowRunner } from "@/domains/workflows/WorkflowRunner";
import type { MidiWorkflowAction, Workflow } from "@/domains/workflows";

const play: Intent = { domain: "transport", intent: { action: "play" } };
const stop: Intent = { domain: "transport", intent: { action: "stop" } };

const midiAction = (patch: Partial<MidiWorkflowAction> = {}): MidiWorkflowAction => ({
  id: "m", type: "midi", port: "Out", message: "note_on", channel: 1, data: 60, value: 100, ...patch
});
const workflow = (actions: Workflow["actions"]): Workflow => ({ id: "w", trigger: "go", enabled: true, actions });

const setup = (overrides: Record<string, unknown> = {}, midi: ReturnType<typeof makeMidi> | null = makeMidi()) => {
  const report = { error: vi.fn(), clearError: vi.fn(), activity: vi.fn(), fail: vi.fn() };
  const session = {
    isOpen: vi.fn(() => true),
    hasSession: true,
    snapshotFailed: false,
    isBusy: vi.fn(() => false),
    waitForState: vi.fn(async (): Promise<void> => undefined),
    interpret: vi.fn((text: string) => ({ ok: true as const, result: { intents: text === "stop" ? [stop] : [play] } })),
    runWorkflowIntent: vi.fn(async (intent: Intent): Promise<void> => { void intent; }),
    ...overrides
  };
  const runner = new WorkflowRunner(() => midi, report);
  return { runner, session, report, midi };
};
function makeMidi() {
  return { connectOutput: vi.fn(), send: vi.fn() };
}

describe("WorkflowRunner", () => {
  it("runs text intents in order, waiting for each, and MIDI actions in sequence", async () => {
    const { runner, session, report, midi } = setup();
    const order: string[] = [];
    session.runWorkflowIntent.mockImplementation(async (intent) => { order.push(`intent:${(intent.intent as { action: string }).action}`); });
    midi!.send.mockImplementation(() => order.push("midi"));

    await runner.run(session, workflow([
      { id: "a", type: "text", text: "play" }, midiAction(), { id: "b", type: "text", text: "stop" }
    ]));

    expect(order).toEqual(["intent:play", "midi", "intent:stop"]);
    expect(midi!.connectOutput).toHaveBeenCalledWith("Out");
    expect(midi!.send).toHaveBeenCalledWith([0x90, 60, 100]);
    expect(report.activity).toHaveBeenCalledWith("Workflow fired: go", "sent");
    expect(report.activity).toHaveBeenCalledWith("Sent MIDI to Out", "midi");
    expect(report.activity).toHaveBeenLastCalledWith("Workflow completed: go", "received");
    expect(runner.running).toBe(false);
  });

  it("runs MIDI-only workflows without a session", async () => {
    const { runner, session, midi } = setup({ hasSession: false, isOpen: vi.fn(() => false) });
    await runner.run(session, workflow([midiAction()]));
    expect(midi!.send).toHaveBeenCalled();
    expect(session.waitForState).not.toHaveBeenCalled();
  });

  it("refuses to start while another workflow or Live action is running", async () => {
    const { runner, session, report } = setup({ isBusy: vi.fn(() => true) });
    await runner.run(session, workflow([{ id: "a", type: "text", text: "play" }]));
    expect(report.fail).toHaveBeenCalledWith("Another Ableton action is still running. Retry the workflow after it completes.");
    expect(session.runWorkflowIntent).not.toHaveBeenCalled();

    const second = setup();
    let release!: () => void;
    second.session.runWorkflowIntent.mockReturnValue(new Promise<void>((resolve) => { release = resolve; }));
    const first = second.runner.run(second.session, workflow([{ id: "a", type: "text", text: "play" }]));
    expect(second.runner.running).toBe(true);
    await second.runner.run(second.session, workflow([]));
    expect(second.report.fail).toHaveBeenCalledWith("A workflow is still running. Retry when it completes.");
    release();
    await first;
    expect(second.runner.running).toBe(false);
  });

  it.each([
    ["a missing port", midiAction({ port: " " }), "Choose an output port for each MIDI action."],
    ["a bad channel", midiAction({ channel: 17 }), "MIDI channel must be 1–16 and data and value must be 0–127."],
    ["a bad value", midiAction({ value: 128 }), "MIDI channel must be 1–16 and data and value must be 0–127."]
  ])("rejects %s before executing anything", async (_name, action, reason) => {
    const { runner, session, report } = setup();
    await runner.run(session, workflow([{ id: "a", type: "text", text: "play" }, action]));
    expect(session.runWorkflowIntent).not.toHaveBeenCalled();
    expect(report.fail).toHaveBeenCalledWith(`Workflow "go" stopped: ${reason}. Earlier actions may have completed.`);
  });

  it("requires MIDI to be enabled for MIDI actions", async () => {
    const { runner, session, report } = setup({}, null);
    await runner.run(session, workflow([midiAction()]));
    expect(report.fail).toHaveBeenCalledWith('Workflow "go" stopped: Enable MIDI before running MIDI workflow actions.. Earlier actions may have completed.');
  });

  it("waits for the initial snapshot before text actions", async () => {
    const { runner, session } = setup({ hasSession: false });
    session.waitForState.mockImplementation(async () => { (session as { hasSession: boolean }).hasSession = true; });
    await runner.run(session, workflow([{ id: "a", type: "text", text: "play" }]));
    expect(session.runWorkflowIntent).toHaveBeenCalledWith(play);
  });

  it("stops when the snapshot failed or the connection is lost while waiting", async () => {
    const failed = setup({ hasSession: false, snapshotFailed: true });
    await failed.runner.run(failed.session, workflow([{ id: "a", type: "text", text: "play" }]));
    expect(failed.report.fail).toHaveBeenCalledWith('Workflow "go" stopped: Unable to synchronize Ableton session state.. Earlier actions may have completed.');

    const lost = setup({ hasSession: false });
    await lost.runner.run(lost.session, workflow([{ id: "a", type: "text", text: "play" }]));
    expect(lost.report.fail).toHaveBeenCalledWith('Workflow "go" stopped: Ableton connection lost during workflow execution.. Earlier actions may have completed.');
  });

  it("stops on a text action that cannot be interpreted, keeping the reason", async () => {
    const { runner, session, report, midi } = setup({
      interpret: vi.fn(() => ({ ok: false as const, message: "Which track?" }))
    });
    await runner.run(session, workflow([{ id: "a", type: "text", text: "mute" }, midiAction()]));
    expect(report.fail).toHaveBeenCalledWith("Which track?");
    expect(report.error).toHaveBeenLastCalledWith('Workflow "go" stopped: Which track? Earlier actions may have completed.');
    expect(report.activity).toHaveBeenLastCalledWith("Workflow stopped: go", "error");
    expect(midi!.send).not.toHaveBeenCalled();
    expect(runner.running).toBe(false);
  });

  it("stops after an execution failure without dispatching later actions", async () => {
    const { runner, session, report, midi } = setup();
    session.runWorkflowIntent.mockRejectedValueOnce(new Error("Ableton action failed: bad"));
    await runner.run(session, workflow([{ id: "a", type: "text", text: "play" }, midiAction()]));
    expect(report.fail).toHaveBeenCalledWith('Workflow "go" stopped: Ableton action failed: bad. Earlier actions may have completed.');
    expect(midi!.send).not.toHaveBeenCalled();
  });

  it("stops when the connection is lost after an intent", async () => {
    const { runner, session, report } = setup();
    session.runWorkflowIntent.mockImplementation(async () => { session.isOpen.mockReturnValue(false); });
    await runner.run(session, workflow([{ id: "a", type: "text", text: "play" }, { id: "b", type: "text", text: "stop" }]));
    expect(session.runWorkflowIntent).toHaveBeenCalledTimes(1);
    expect(report.fail).toHaveBeenCalledWith('Workflow "go" stopped: Ableton connection lost during workflow execution.. Earlier actions may have completed.');
  });

  it("stops on a MIDI send error", async () => {
    const { runner, session, report, midi } = setup();
    midi!.send.mockImplementation(() => { throw new Error("port closed"); });
    await runner.run(session, workflow([midiAction(), { id: "a", type: "text", text: "play" }]));
    expect(session.runWorkflowIntent).not.toHaveBeenCalled();
    expect(report.fail).toHaveBeenCalledWith('Workflow "go" stopped: port closed. Earlier actions may have completed.');
  });
});
