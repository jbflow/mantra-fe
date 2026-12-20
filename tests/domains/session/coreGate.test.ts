import { describe, expect, it, vi } from "vitest";
import { MantraEngine } from "mantra-engine";
import { TinyEmitter } from "@/domains/shared/TinyEmitter";
import type { DawMessage, DawSessionState } from "@/domains/websocket";
import { LiveSession, type SessionSocket } from "@/domains/session/LiveSession";
import { validSessionState } from "../../../tests/fixtures/sessionState";
import { processTranscript } from "@/domains/commands/processTranscript";

/** Two visible tracks, Bass selected, so "mute bass", "select lead" and "mute it" resolve against real names. */
const twoTrackState = (): DawSessionState => {
  const base = validSessionState();
  return {
    ...base,
    entities: [
      { id: "t1", type: "track", name: "Bass", parent_id: "session", index: 0 },
      { id: "t2", type: "track", name: "Lead", parent_id: "session", index: 1 },
      { id: "s1", type: "scene", name: "Intro", parent_id: "session", index: 0 }
    ],
    visible_track_ids: ["t1", "t2"],
    tracks: [
      { index: 0, name: "Bass", mute: false, solo: false, arm: false, volume: 0.8, devices: [], clips: [null] },
      { index: 1, name: "Lead", mute: false, solo: false, arm: false, volume: 0.8, devices: [], clips: [null] }
    ],
    selected_track: "Bass",
    selected_track_id: "t1",
    selected_device: null,
    selected_device_id: null
  } as unknown as DawSessionState;
};

class SocketFake extends TinyEmitter<{ message: DawMessage }> {
  open = false;
  sent: unknown[] = [];
  isOpen = () => this.open;
  connect = vi.fn(async () => undefined);
  disconnect = vi.fn();
  forgetDevice = vi.fn();
  send = vi.fn((message: unknown) => {
    this.sent.push(message);
  });
}

const setup = () => {
  const socket = new SocketFake();
  const engine = new MantraEngine();
  const host = {
    report: { error: vi.fn(), clearError: vi.fn(), activity: vi.fn(), fail: vi.fn() },
    onStatus: vi.fn(),
    onSession: vi.fn(),
    onFeedback: vi.fn()
  };
  const session = new LiveSession(socket as unknown as SessionSocket, engine, host);
  session.start();
  socket.open = true;
  socket.emit("message", { type: "state", state: twoTrackState() });
  return { socket, host, session, engine };
};

describe("core intents from typed text reach the socket", () => {
  it.each([
    ["set tempo to 120", [{ domain: "transport", intent: { action: "set_tempo", bpm: 120 } }]],
    ["play", [{ domain: "transport", intent: { action: "play" } }]],
    ["mute bass", [{ domain: "structure", intent: { action: "mute", target: { track_name: "Bass" } } }]],
    ["select lead", [{ domain: "structure", intent: { action: "select_track", target: { track_name: "Lead" } } }]],
    ["arm lead", [{ domain: "structure", intent: { action: "arm_track", target: { track_name: "Lead" } } }]]
  ])("%s", (utterance, expected) => {
    const { socket, session, host } = setup();

    expect(session.runText(utterance)).toBe(true);

    expect(host.report.fail).not.toHaveBeenCalled();
    expect(socket.sent).toEqual([{ type: "intent", payload: expected, source: "ui" }]);
  });
});

describe("spoken final transcripts reach the socket through processTranscript", () => {
  it("routes a web-speech final segment to a core intent", async () => {
    const { socket, session, host, engine } = setup();
    const runner = { running: false, run: vi.fn() };

    const outcome = await processTranscript(
      { provider: "web-speech", segments: [{ transcript: "mute bass" }] } as never,
      {
        getSession: () => session as never,
        engine,
        runner: runner as never,
        getWorkflows: () => [],
        report: host.report as never
      },
      { onAccepted: vi.fn(), onResolved: vi.fn() }
    );

    expect(outcome).toBe("done");
    expect(runner.run).not.toHaveBeenCalled();
    expect(socket.sent).toEqual([
      { type: "intent", payload: [{ domain: "structure", intent: { action: "mute", target: { track_name: "Bass" } } }], source: "ui" }
    ]);
  });
});
