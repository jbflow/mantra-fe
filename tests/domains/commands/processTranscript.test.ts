import { describe, expect, it, vi } from "vitest";
import type { RecognitionInput } from "mantra-engine";
import type { Workflow } from "@/domains/workflows";
import { processTranscript, type TranscriptDeps } from "@/domains/commands/processTranscript";

const speech = (...transcripts: string[]): RecognitionInput => ({
  provider: "web-speech",
  segments: transcripts.map((transcript) => ({ transcript }))
} as RecognitionInput);
const typed = (text: string): RecognitionInput => ({ provider: "typed", segments: [{ transcript: text }] });

const textWorkflow = (trigger: string, patch: Partial<Workflow> = {}): Workflow => ({
  id: trigger, trigger, enabled: true, actions: [{ id: "a", type: "text", text: "play" }], ...patch
});
const midiWorkflow = (trigger: string): Workflow => ({
  id: trigger, trigger, enabled: true,
  actions: [{ id: "m", type: "midi", port: "Out", message: "note_on", channel: 1, data: 60, value: 100 }]
});

const setup = (options: { workflows?: Workflow[]; connected?: boolean; session?: boolean; running?: boolean } = {}) => {
  const session = {
    ensureConnected: vi.fn(async () => options.connected ?? true),
    runText: vi.fn(() => true)
  };
  const deps = {
    getSession: vi.fn(() => (options.session === false ? null : session)),
    engine: {
      parseRecognition: vi.fn((input: RecognitionInput) => ({
        transcript: "corrected",
        intents: [],
        input
      }))
    },
    runner: { running: options.running ?? false, run: vi.fn(async () => undefined) },
    getWorkflows: () => options.workflows ?? [],
    report: { error: vi.fn(), clearError: vi.fn(), activity: vi.fn(), fail: vi.fn() }
  };
  const lifecycle = { onAccepted: vi.fn(), onResolved: vi.fn() };
  return { session, deps, lifecycle, run: (input: RecognitionInput) => processTranscript(input, deps as unknown as TranscriptDeps, lifecycle) };
};

describe("processTranscript", () => {
  it("ignores empty input", async () => {
    const { run, lifecycle } = setup();
    expect(await run(speech(" ", ""))).toBe("ignored");
    expect(lifecycle.onAccepted).not.toHaveBeenCalled();
  });

  it("joins segments, announces the transcript and sends the engine's interpretation as text", async () => {
    const { run, deps, lifecycle, session } = setup();
    expect(await run(speech("play", "now"))).toBe("done");
    expect(deps.report.clearError).toHaveBeenCalled();
    expect(lifecycle.onAccepted).toHaveBeenCalledWith("play now");
    expect(lifecycle.onResolved).toHaveBeenCalledWith("corrected");
    expect(session.runText).toHaveBeenCalledWith("corrected", expect.objectContaining({ transcript: "corrected" }));
  });

  it("sends typed commands without speech interpretation", async () => {
    const { run, deps, session } = setup();
    await run(typed("play"));
    expect(deps.engine.parseRecognition).not.toHaveBeenCalled();
    expect(session.runText).toHaveBeenCalledWith("play", undefined);
  });

  it("runs an enabled workflow whose trigger matches, ignoring case and spacing", async () => {
    const workflow = textWorkflow("Start The Chorus");
    const { run, deps, session } = setup({ workflows: [workflow] });
    await run(typed("  start the chorus "));
    expect(deps.runner.run).toHaveBeenCalledWith(session, workflow);
    expect(session.runText).not.toHaveBeenCalled();
  });

  it("matches a workflow against the corrected speech transcript", async () => {
    const workflow = textWorkflow("corrected");
    const { run, deps } = setup({ workflows: [workflow] });
    await run(speech("anything"));
    expect(deps.runner.run).toHaveBeenCalledWith(expect.anything(), workflow);
  });

  it("does not run disabled workflows", async () => {
    const { run, deps, session } = setup({ workflows: [textWorkflow("play", { enabled: false })] });
    await run(typed("play"));
    expect(deps.runner.run).not.toHaveBeenCalled();
    expect(session.runText).toHaveBeenCalled();
  });

  it("runs MIDI-only workflows without connecting to Live", async () => {
    const { run, deps, session } = setup({ workflows: [midiWorkflow("kick")], connected: false });
    expect(await run(typed("kick"))).toBe("done");
    expect(session.ensureConnected).not.toHaveBeenCalled();
    expect(deps.runner.run).toHaveBeenCalled();
  });

  it.each([
    ["Live cannot be reached", { connected: false }],
    ["there is no session", { session: false }]
  ])("reports an error when %s", async (_name, options) => {
    const { run, deps } = setup(options);
    expect(await run(typed("play"))).toBe("error");
    expect(deps.report.fail).toHaveBeenCalledWith("Ableton Live is disconnected. Connect and retry the command.");
  });

  it("does not interleave with a running workflow", async () => {
    const { run, deps, lifecycle, session } = setup({ running: true });
    expect(await run(typed("play"))).toBe("ignored");
    expect(deps.report.fail).toHaveBeenCalledWith("A workflow is still running. Retry when it completes.");
    expect(lifecycle.onAccepted).not.toHaveBeenCalled();
    expect(session.runText).not.toHaveBeenCalled();
  });

  it("reports speech interpretation failures", async () => {
    const { run, deps, session } = setup();
    deps.engine.parseRecognition.mockImplementation(() => { throw new Error("bad audio"); });
    expect(await run(speech("play"))).toBe("error");
    expect(deps.report.fail).toHaveBeenCalledWith("bad audio");
    expect(session.runText).not.toHaveBeenCalled();
  });
});
