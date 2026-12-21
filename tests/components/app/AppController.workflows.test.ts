import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecognitionInput } from "mantra-engine";
import { createAppControllerHarness } from "./testSupport/appControllerHarness";
import { emptyState, MockWebSocket, resetAppControllerMocks, speech, tts, wake, whisper } from "./testSupport/appControllerMocks";

vi.mock("@/domains/speech/RecognitionService", () => ({
  RecognitionService: class {
    on(event: string, handler: (input: RecognitionInput | { state: "ready" | "listening" | "error" } | Error) => void) {
      if (event === "final") speech.final = handler;
      if (event === "status") speech.status = handler;
      if (event === "error") speech.error = handler;
    }
    off() {}
    initialize() { return speech.initialize(); }
    start(options?: { initialSilenceTimeoutMs?: number }) { return speech.start(options); }
    stop() {}
    dispose() { speech.dispose(); }
  },
}));

vi.mock("@/domains/speech/WakeWordDetector", () => ({
  WakeWordDetector: class {
    static waitForPendingStartup() { return Promise.resolve(); }
    start = vi.fn();
    stop = vi.fn();
    wake?: () => void;
    error?: (error: Error) => void;
    constructor() { wake.instances.push(this); }
    on(event: string, handler: () => void) {
      if (event === "wake") this.wake = handler;
      if (event === "error") this.error = handler;
    }
    off(event: string) {
      if (event === "wake") this.wake = undefined;
      if (event === "error") this.error = undefined;
    }
  },
}));

vi.mock("@/domains/speech/WhisperRecognitionService", () => ({
  WhisperRecognitionService: class {
    on(event: string, handler: typeof whisper.status) {
      if (event === "status") whisper.status = handler;
    }
    off() {}
    initialize() { return whisper.initialize(); }
    dispose() { whisper.dispose(); }
  },
}));

vi.mock("@/domains/speech/TtsService", () => ({
  TtsService: class {
    get supported() { return tts.supported; }
    on() {}
    off() {}
    speak(text: string) { tts.speak(text); }
    cancel() { tts.cancel(); }
  },
}));

describe("AppController - workflows", () => {
  let container: HTMLDivElement;
  let root: Root;
  const { mount, say, typeCommand, enterPairingCode, saveWorkflow, workflowEnvelope, completeStep } =
    createAppControllerHarness(() => container, () => root);

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("WebSocket", MockWebSocket);
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    });
    resetAppControllerMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("uses the same engine path for workflow text actions", async () => {
    window.localStorage.setItem("mantra-fe-workflows", JSON.stringify([{
      id: "workflow",
      trigger: "my command",
      enabled: true,
      actions: [{ id: "action", type: "text", text: "add a reverb onto the bass track" }],
    }]));
    await mount();
    const socket = await say("my command");
    expect(workflowEnvelope(socket!)).toMatchObject({
      version: "0.3", source: "ui", domain: "structure",
      intent: { action: "load_device", target: { role: "bass" }, device: "reverb", kind: "effect" },
    });
    await completeStep(socket!);
    expect(container.textContent).toContain("Workflow completed: my command");
  });

  it("waits for the matching result and refreshed context between ordered text actions and intents", async () => {
    saveWorkflow([
      { id: "select", type: "text", text: "select track Bass" },
      { id: "arm", type: "text", text: "arm it" },
      { id: "transport", type: "text", text: "set tempo to 120 and play" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    const bass = { id: "bass", type: "track", name: "Bass", parent_id: "session", index: 0 };
    const state = {
      ...emptyState, entities: [bass], visible_track_ids: ["bass"],
      tracks: [{ index: 0, name: "Bass", mute: false, solo: false, arm: false, volume: 0, devices: [], clips: [] }],
      selected_track: "Bass", selected_track_id: "bass",
    };
    const select = workflowEnvelope(socket!, 0);
    expect(select).toMatchObject({
      version: "0.3", source: "ui", domain: "structure",
      intent: { action: "select_track", target: { track_name: "Bass" } },
    });
    await act(async () => socket!.receive({ type: "ack", ids: [select.id], status: "accepted" }));
    await act(async () => socket!.receive({ type: "state", state: emptyState }));
    await act(async () => socket!.receive({ type: "result", id: "unrelated", status: "ok" }));
    expect(socket!.send).toHaveBeenCalledTimes(1);
    await act(async () => socket!.receive({ type: "result", id: select.id, status: "ok" }));
    expect(socket!.send).toHaveBeenCalledTimes(1);
    await act(async () => socket!.receive({ type: "state", state }));
    expect(workflowEnvelope(socket!, 1)).toMatchObject({
      domain: "structure", intent: { action: "arm_track", target: { track_name: "Bass" } },
    });
    await act(async () => socket!.receive({ type: "result", id: select.id, status: "ok" }));
    expect(socket!.send).toHaveBeenCalledTimes(2);
    await completeStep(socket!, state);
    expect(workflowEnvelope(socket!, 2)).toMatchObject({
      domain: "transport", intent: { action: "set_tempo", bpm: 120 },
    });
    await completeStep(socket!, state);
    expect(workflowEnvelope(socket!, 3)).toMatchObject({
      domain: "transport", intent: { action: "play" },
    });
    await completeStep(socket!, state);
    expect(new Set(socket!.send.mock.calls.map((_, index) => workflowEnvelope(socket!, index).id)).size).toBe(4);
    expect(container.textContent).toContain("Workflow completed: my command");
  });

  it("waits for the initial Live snapshot when connecting to run a workflow", async () => {
    saveWorkflow([{ id: "play", type: "text", text: "play" }]);
    await mount();
    await act(async () => speech.final?.({ provider: "web-speech", segments: [{ transcript: "my command" }] }));
    const socket = MockWebSocket.instances.at(-1)!;
    await act(async () => socket.open(false));
    await enterPairingCode();
    expect(socket.send).not.toHaveBeenCalled();
    await act(async () => socket.receive({ type: "state", state: emptyState }));
    expect(socket.send).toHaveBeenCalledOnce();
    await completeStep(socket);
  });

  it("runs mixed text and MIDI actions in order using the configured output and channel", async () => {
    const send = vi.fn();
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({
      inputs: new Map(), outputs: new Map([["out", { name: "Ableton", send }]]),
    })) });
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "note", type: "midi", port: "Ableton", message: "note_on", channel: 2, data: 60, value: 100 },
      { id: "program", type: "midi", port: "Ableton", message: "program_change", channel: 16, data: 7, value: 0 },
      { id: "stop", type: "text", text: "stop" },
    ]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const socket = await say("my command");
    expect(send).not.toHaveBeenCalled();
    await completeStep(socket!);
    expect(send.mock.calls).toEqual([[[0x91, 60, 100]], [[0xcf, 7]]]);
    expect(workflowEnvelope(socket!, 1)).toMatchObject({
      domain: "transport", intent: { action: "stop" },
    });
    await completeStep(socket!);
  });

  it("runs MIDI-only workflows without an Ableton connection", async () => {
    const send = vi.fn();
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({
      inputs: new Map(), outputs: new Map([["out", { name: "Ableton", send }]]),
    })) });
    saveWorkflow([{ id: "cc", type: "midi", port: "Ableton", message: "control_change", channel: 1, data: 12, value: 127 }]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const input = container.querySelector<HTMLInputElement>("#typed-command")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "my command");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(send).toHaveBeenCalledWith([0xb0, 12, 127]);
    expect(MockWebSocket.instances.every((socket) => socket.send.mock.calls.length === 0)).toBe(true);
  });

  it("does not execute disabled or unrecognised workflows", async () => {
    saveWorkflow([{ id: "play", type: "text", text: "play" }], false);
    await mount();
    const socket = await typeCommand("my command");
    expect(socket!.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unrecognized intent");
  });

  it("stops on an invalid text action without dispatching later actions", async () => {
    saveWorkflow([
      { id: "bad", type: "text", text: "nonsense foo" },
      { id: "play", type: "text", text: "play" },
    ]);
    await mount();
    const socket = await say("my command");
    expect(socket!.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unrecognized intent");
  });

  it("rejects a missing MIDI output before executing preceding actions", async () => {
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({ inputs: new Map(), outputs: new Map() })) });
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "midi", type: "midi", port: "Missing", message: "note_off", channel: 1, data: 60, value: 0 },
    ]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const socket = await say("my command");
    expect(socket!.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain('MIDI output "Missing" not found');
  });

  it("rejects an already-disconnected MIDI output before executing preceding actions", async () => {
    const port = { name: "Ableton", state: "disconnected", send: vi.fn() };
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({
      inputs: new Map(), outputs: new Map([["out", port]]),
    })) });
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "note", type: "midi", port: "Ableton", message: "note_on", channel: 1, data: 60, value: 100 },
    ]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const socket = await typeCommand("my command");
    expect(socket!.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain('MIDI output "Ableton" is disconnected');
  });

  it("stops after an execution failure and reports partial execution", async () => {
    saveWorkflow([
      { id: "play", type: "text", text: "play and stop" },
      { id: "tempo", type: "text", text: "set tempo to 120" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    await act(async () => {
      const id = workflowEnvelope(socket!).id;
      socket!.receive({ type: "ack", ids: [id], status: "accepted" });
      socket!.receive({ type: "result", id, status: "error", details: { message: "Live rejected it" } });
      socket!.receive({ type: "state", state: emptyState });
    });
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Live rejected it");
    expect(container.querySelector('.error-banner')?.textContent).toContain("Earlier actions may have completed");
  });

  it("stops on a failure after earlier intents completed and can run again", async () => {
    saveWorkflow([
      { id: "transport", type: "text", text: "play and stop" },
      { id: "tempo", type: "text", text: "set tempo to 120" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    await completeStep(socket!);
    const failed = workflowEnvelope(socket!).id;
    await act(async () => {
      socket!.receive({ type: "ack", ids: [failed], status: "accepted" });
      socket!.receive({ type: "result", id: failed, status: "error", details: "rejected" });
      socket!.receive({ type: "state", state: emptyState });
    });
    expect(socket!.send).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.error-banner')?.textContent).toContain("rejected");
    await typeCommand("my command");
    expect(socket!.send).toHaveBeenCalledTimes(3);
    expect(workflowEnvelope(socket!).id).not.toBe(failed);
    await completeStep(socket!);
    await completeStep(socket!);
    await completeStep(socket!);
    expect(socket!.send).toHaveBeenCalledTimes(5);
  });

  it("does not start a workflow using a snapshot from before a previous command completed", async () => {
    saveWorkflow([{ id: "stop", type: "text", text: "stop" }]);
    await mount();
    const socket = await typeCommand("play");
    await act(async () => {
      socket!.receive({ type: "ack", ids: ["ordinary"], status: "accepted" });
      socket!.receive({ type: "result", id: "ordinary", status: "ok" });
    });
    await typeCommand("my command");
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.error-banner')?.textContent).toContain("still running");
    await act(async () => socket!.receive({ type: "state", state: emptyState }));
    await typeCommand("my command");
    expect(socket!.send).toHaveBeenCalledTimes(2);
    await completeStep(socket!);
  });

  it("rejects an acknowledgement belonging to an earlier workflow step", async () => {
    saveWorkflow([{ id: "transport", type: "text", text: "play and stop" }]);
    await mount();
    const socket = await typeCommand("my command");
    const earlier = workflowEnvelope(socket!).id;
    await completeStep(socket!);
    expect(workflowEnvelope(socket!).id).not.toBe(earlier);
    await act(async () => {
      socket!.receive({ type: "ack", ids: [earlier], status: "accepted" });
      socket!.receive({ type: "result", id: earlier, status: "ok" });
      socket!.receive({ type: "state", state: emptyState });
    });
    expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
    expect(socket!.send).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Invalid workflow acknowledgement");
  });

  it("rejects a changed Live session or invalid snapshot during a workflow", async () => {
    saveWorkflow([{ id: "transport", type: "text", text: "play and stop" }]);
    await mount();
    const socket = await typeCommand("my command");
    const id = workflowEnvelope(socket!).id;
    await act(async () => {
      socket!.receive({ type: "ack", ids: [id], status: "accepted" });
      socket!.receive({ type: "result", id, status: "ok" });
      socket!.receive({ type: "state", state: { ...emptyState, session_id: "other-session" } });
    });
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
    expect(container.querySelector('.error-banner')?.textContent).toContain("session changed");
  });

  it("does not continue on a malformed post-result snapshot", async () => {
    saveWorkflow([{ id: "transport", type: "text", text: "play and stop" }]);
    await mount();
    const socket = await typeCommand("my command");
    const id = workflowEnvelope(socket!).id;
    await act(async () => {
      socket!.receive({ type: "ack", ids: [id], status: "accepted" });
      socket!.receive({ type: "result", id, status: "ok" });
      socket!.receive({ type: "state", state: { ...emptyState, tempo: "invalid" } });
    });
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Unable to synchronize");
  });

  it("rejects a malformed result instead of treating it as success", async () => {
    saveWorkflow([{ id: "transport", type: "text", text: "play and stop" }]);
    await mount();
    const socket = await typeCommand("my command");
    const id = workflowEnvelope(socket!).id;
    await act(async () => {
      socket!.receive({ type: "ack", ids: [id], status: "accepted" });
      socket!.receive({ type: "result", id, status: "pending" });
      socket!.receive({ type: "state", state: emptyState });
    });
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Invalid workflow result");
  });

  it("rejects a protocol error and allows a later command to run", async () => {
    saveWorkflow([{ id: "play", type: "text", text: "play" }]);
    await mount();
    const socket = await typeCommand("my command");
    await act(async () => socket!.receive({ type: "error", code: "BAD_REQUEST", message: "Rejected" }));
    expect(container.querySelector('.error-banner')?.textContent).toContain("BAD_REQUEST: Rejected");
    await typeCommand("stop");
    expect(socket!.send).toHaveBeenCalledTimes(2);
  });

  it("does not allow another command to interleave with a running workflow", async () => {
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "stop", type: "text", text: "stop" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    await typeCommand("set tempo to 100");
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.error-banner')?.textContent).toContain("workflow is still running");
    await completeStep(socket!);
    await completeStep(socket!);
    expect(socket!.send).toHaveBeenCalledTimes(2);
  });

  it("stops and disconnects on an invalid workflow acknowledgement", async () => {
    saveWorkflow([{ id: "play", type: "text", text: "play" }]);
    await mount();
    const socket = await typeCommand("my command");
    await act(async () => socket!.receive({ type: "ack", ids: [], status: "accepted" }));
    expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Invalid workflow acknowledgement");
  });

  it("stops a workflow on disconnect without dispatching remaining actions", async () => {
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "stop", type: "text", text: "stop" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    await act(async () => socket!.close());
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.error-banner')?.textContent).toContain("connection lost during workflow");
  });

  it("reports the actual send failure and does not continue the workflow", async () => {
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "stop", type: "text", text: "stop" },
    ]);
    await mount();
    const socket = await typeCommand("my command");
    socket!.send.mockImplementationOnce(() => { throw new Error("Send failed"); });
    await completeStep(socket!);
    expect(container.querySelector('.error-banner')?.textContent).toContain("Send failed");
    expect(container.querySelector('.error-banner')?.textContent).toContain("Earlier actions may have completed");
  });

  it("stops on MIDI send errors instead of dispatching subsequent text", async () => {
    const send = vi.fn(() => { throw new Error("MIDI disconnected"); });
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({
      inputs: new Map(), outputs: new Map([["out", { name: "Ableton", send }]]),
    })) });
    saveWorkflow([
      { id: "note", type: "midi", port: "Ableton", message: "note_off", channel: 3, data: 60, value: 0 },
      { id: "play", type: "text", text: "play" },
    ]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const socket = await typeCommand("my command");
    expect(send).toHaveBeenCalledWith([0x82, 60, 0]);
    expect(socket!.send).not.toHaveBeenCalled();
    expect(container.querySelector('.error-banner')?.textContent).toContain("MIDI disconnected");
  });

  it("stops if an output disconnects after MIDI preflight", async () => {
    const port = { name: "Ableton", state: "connected", send: vi.fn() };
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => ({
      inputs: new Map(), outputs: new Map([["out", port]]),
    })) });
    saveWorkflow([
      { id: "play", type: "text", text: "play" },
      { id: "note", type: "midi", port: "Ableton", message: "note_on", channel: 1, data: 60, value: 100 },
      { id: "stop", type: "text", text: "stop" },
    ]);
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>(".device-section .button-full")!.click());
    const socket = await typeCommand("my command");
    port.state = "disconnected";
    await completeStep(socket!);
    expect(port.send).not.toHaveBeenCalled();
    expect(socket!.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.error-banner')?.textContent).toContain("disconnected");
  });

  it.each(["acknowledgement", "snapshot"])("times out waiting for a workflow %s", async (missing) => {
    vi.useFakeTimers();
    try {
      saveWorkflow([{ id: "transport", type: "text", text: "play and stop" }]);
      await mount();
      const socket = await typeCommand("my command");
      const id = workflowEnvelope(socket!).id;
      if (missing === "snapshot") {
        await act(async () => {
          socket!.receive({ type: "ack", ids: [id], status: "accepted" });
          socket!.receive({ type: "result", id, status: "ok" });
        });
      }
      await act(async () => vi.advanceTimersByTimeAsync(15000));
      expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
      expect(socket!.send).toHaveBeenCalledTimes(1);
      expect(container.querySelector('.error-banner')?.textContent).toContain("timed out");
      await act(async () => vi.advanceTimersByTimeAsync(30000));
      expect(socket!.send).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cleans up the timeout after successful execution", async () => {
    vi.useFakeTimers();
    try {
      saveWorkflow([{ id: "play", type: "text", text: "play" }]);
      await mount();
      const socket = await typeCommand("my command");
      await completeStep(socket!);
      await act(async () => vi.advanceTimersByTimeAsync(20000));
      expect(socket!.readyState).toBe(MockWebSocket.OPEN);
      expect(socket!.send).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain("Workflow completed: my command");
    } finally {
      vi.useRealTimers();
    }
  });

  it("cleans up the timeout after a failed execution", async () => {
    vi.useFakeTimers();
    try {
      saveWorkflow([{ id: "play", type: "text", text: "play" }]);
      await mount();
      const socket = await typeCommand("my command");
      const id = workflowEnvelope(socket!).id;
      await act(async () => {
        socket!.receive({ type: "ack", ids: [id], status: "accepted" });
        socket!.receive({ type: "result", id, status: "error", details: "rejected" });
        socket!.receive({ type: "state", state: emptyState });
      });
      await act(async () => vi.advanceTimersByTimeAsync(20000));
      expect(socket!.readyState).toBe(MockWebSocket.OPEN);
      expect(container.querySelector('.error-banner')?.textContent).toContain("rejected");
      expect(container.querySelector('.error-banner')?.textContent).not.toContain("timed out");
    } finally {
      vi.useRealTimers();
    }
  });

  it("times out and disconnects when the workflow result never arrives", async () => {
    vi.useFakeTimers();
    try {
      saveWorkflow([{ id: "play", type: "text", text: "play" }]);
      await mount();
      const socket = await typeCommand("my command");
      await act(async () => socket!.receive({ type: "ack", ids: [workflowEnvelope(socket!).id], status: "accepted" }));
      await act(async () => vi.advanceTimersByTimeAsync(15000));
      expect(socket!.readyState).toBe(MockWebSocket.CLOSED);
      expect(container.querySelector('.error-banner')?.textContent).toContain("timed out");
    } finally {
      vi.useRealTimers();
    }
  });

});
