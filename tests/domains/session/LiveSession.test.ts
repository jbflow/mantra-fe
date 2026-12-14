import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Intent } from "musical-intent-protocol";
import { TinyEmitter } from "@/domains/shared/TinyEmitter";
import type { DawMessage } from "@/domains/websocket";
import { validSessionState } from "../../../tests/fixtures/sessionState";
import { WORKFLOW_EXECUTION_TIMEOUT_MS } from "@/domains/session/constants";
import { LiveSession, type SessionSocket } from "@/domains/session/LiveSession";

type SocketEvents = {
  connected: undefined;
  disconnected: { code: number; reason: string };
  message: DawMessage;
  error: Error;
};

class FakeSocket extends TinyEmitter<SocketEvents> {
  open = false;
  sent: Array<{ payload: Array<{ id: string }> }> = [];
  connectResult: Promise<void> = Promise.resolve();
  isOpen = () => this.open;
  connect = vi.fn(() => {
    this.connectResult.then(() => { this.open = true; }, () => undefined);
    return this.connectResult;
  });
  disconnect = vi.fn(() => { this.open = false; });
  send = vi.fn((request: { payload: Array<{ id: string }> }) => { this.sent.push(request); });
}

const play: Intent = { domain: "transport", intent: { action: "play" } };
const stop: Intent = { domain: "transport", intent: { action: "stop" } };

const setup = () => {
  const socket = new FakeSocket();
  const engine = {
    parseText: vi.fn(() => ({ intents: [play] })),
    syncLiveState: vi.fn(),
    beginExecution: vi.fn(() => 7),
    recordExecution: vi.fn(),
    cancelPendingExecutions: vi.fn()
  };
  const host = {
    report: { error: vi.fn(), clearError: vi.fn(), activity: vi.fn(), fail: vi.fn() },
    onStatus: vi.fn(),
    onSession: vi.fn(),
    onFeedback: vi.fn()
  };
  const session = new LiveSession(socket as unknown as SessionSocket, engine, host);
  session.start();
  return { socket, engine, host, session };
};

const connected = (ctx: ReturnType<typeof setup>) => {
  ctx.socket.open = true;
  ctx.socket.emit("message", { type: "state", state: validSessionState() });
};

const lastStatus = (host: ReturnType<typeof setup>["host"]) => host.onStatus.mock.calls.at(-1)?.[0];

describe("LiveSession lifecycle", () => {
  it("reports phone setup errors and rejects pending requests on disconnect", async () => {
    const ctx = setup();
    connected(ctx);
    const setupRequest = ctx.session.setupPhone();
    await expect(ctx.session.startPhonePairing()).rejects.toThrow("already in progress");
    ctx.socket.emit("message", { type: "phone_setup_result", ok: false, error: "LAN port unavailable" });
    await expect(setupRequest).rejects.toThrow("LAN port unavailable");
    const pairing = ctx.session.startPhonePairing();
    ctx.session.disconnect();
    await expect(pairing).rejects.toThrow("Connection closed during phone setup");
  });

  it("starts disconnected with no session", () => {
    const { host, engine } = setup();
    expect(lastStatus(host)).toBe("disconnected");
    expect(engine.syncLiveState).toHaveBeenCalledWith(null);
    expect(host.onSession).toHaveBeenLastCalledWith(null);
  });

  it("connects once for concurrent callers and stays connecting until a snapshot arrives", async () => {
    const ctx = setup();
    const [first, second] = await Promise.all([ctx.session.ensureConnected(), ctx.session.ensureConnected()]);
    expect([first, second]).toEqual([true, true]);
    expect(ctx.socket.connect).toHaveBeenCalledTimes(1);
    expect(lastStatus(ctx.host)).toBe("connecting");

    connected(ctx);
    expect(lastStatus(ctx.host)).toBe("connected");
    expect(ctx.host.onSession).toHaveBeenLastCalledWith(validSessionState());
    expect(ctx.engine.syncLiveState).toHaveBeenLastCalledWith(validSessionState());
    expect(ctx.session.hasSession).toBe(true);
  });

  it("reports a failed connection", async () => {
    const ctx = setup();
    ctx.socket.connectResult = Promise.reject(new Error("refused"));
    expect(await ctx.session.ensureConnected()).toBe(false);
    expect(lastStatus(ctx.host)).toBe("error");
    expect(ctx.host.report.error).toHaveBeenCalledWith("refused");
    expect(ctx.host.report.activity).toHaveBeenCalledWith("refused", "error");
  });

  it("ignores a connection that completes after disposal", async () => {
    const ctx = setup();
    let finish!: () => void;
    ctx.socket.connectResult = new Promise<void>((resolve) => { finish = resolve; });
    const pending = ctx.session.ensureConnected();
    ctx.session.dispose();
    ctx.host.onStatus.mockClear();
    finish();
    expect(await pending).toBe(false);
    expect(ctx.host.onStatus).not.toHaveBeenCalled();
  });

  it("flags an unusable snapshot until a valid one replaces it", () => {
    const ctx = setup();
    ctx.socket.emit("message", { type: "state", state: { nonsense: true } as never });
    expect(lastStatus(ctx.host)).toBe("error");
    expect(ctx.host.report.error).toHaveBeenCalledWith("Unable to synchronize Ableton session state.");
    expect(ctx.session.snapshotFailed).toBe(true);

    ctx.socket.emit("message", { type: "state", state: validSessionState() });
    expect(lastStatus(ctx.host)).toBe("connected");
    expect(ctx.host.report.clearError).toHaveBeenCalledWith("Unable to synchronize Ableton session state.");
    expect(ctx.session.snapshotFailed).toBe(false);
  });

  it("drops session state when the connection closes and reports it", () => {
    const ctx = setup();
    connected(ctx);
    ctx.socket.emit("disconnected", { code: 1006, reason: "" });
    expect(ctx.session.hasSession).toBe(false);
    expect(lastStatus(ctx.host)).toBe("connecting");
    expect(ctx.host.report.activity).toHaveBeenCalledWith("Ableton connection closed (1006); reconnecting", "received");
  });

  it("stops listening and disconnects on dispose", () => {
    const ctx = setup();
    ctx.session.dispose();
    expect(ctx.socket.disconnect).toHaveBeenCalled();
    ctx.host.onStatus.mockClear();
    ctx.socket.emit("connected", undefined);
    expect(ctx.host.onStatus).not.toHaveBeenCalled();
  });

  it("disconnects manually and clears the error", () => {
    const ctx = setup();
    connected(ctx);
    ctx.session.disconnect();
    expect(ctx.socket.disconnect).toHaveBeenCalled();
    expect(lastStatus(ctx.host)).toBe("disconnected");
    expect(ctx.host.report.clearError).toHaveBeenCalledWith();
  });
});

describe("LiveSession command execution", () => {
  it("sends parsed text, tracks the intent and reports the result", () => {
    const ctx = setup();
    connected(ctx);
    expect(ctx.session.runText("play")).toBe(true);
    expect(ctx.engine.beginExecution).toHaveBeenCalledWith([play]);
    expect(ctx.socket.send).toHaveBeenCalledWith({ type: "intent", payload: [play], source: "ui" });
    expect(ctx.session.lastIntent).toBe(play);
    expect(ctx.session.isBusy()).toBe(true);

    ctx.socket.emit("message", { type: "ack", ids: ["a1"], status: "accepted" });
    ctx.socket.emit("message", { type: "result", id: "a1", status: "ok" });
    expect(ctx.engine.recordExecution).toHaveBeenCalledWith(play, "ok", undefined, 7);
    expect(ctx.host.onFeedback).toHaveBeenCalledWith({ type: "result", intent: play, status: "ok", details: undefined });
    expect(ctx.session.isBusy()).toBe(true);

    ctx.socket.emit("message", { type: "state", state: validSessionState() });
    expect(ctx.session.isBusy()).toBe(false);
  });

  it("announces a failed result once, with its details", () => {
    const ctx = setup();
    connected(ctx);
    ctx.session.runText("play");
    ctx.socket.emit("message", { type: "ack", ids: ["a1"], status: "accepted" });
    ctx.socket.emit("message", { type: "result", id: "a1", status: "error", details: "No device" });
    expect(ctx.host.report.error).toHaveBeenCalledWith("Ableton result error: a1: No device", true);
    expect(ctx.host.report.activity).toHaveBeenCalledWith("Ableton result error: a1: No device", "error");
  });

  it("explains why text cannot be run instead of sending it", () => {
    const ctx = setup();
    expect(ctx.session.runText("play")).toBe(false);
    expect(ctx.host.report.fail).toHaveBeenCalledWith("Ableton Live is disconnected. Connect and retry the command.");
    expect(ctx.socket.send).not.toHaveBeenCalled();
  });

  it("cancels the pending execution when sending throws", () => {
    const ctx = setup();
    connected(ctx);
    ctx.socket.send.mockImplementationOnce(() => { throw new Error("socket closed"); });
    expect(ctx.session.sendIntents([play])).toBe(false);
    expect(ctx.engine.cancelPendingExecutions).toHaveBeenCalledWith([play]);
    expect(ctx.host.report.fail).toHaveBeenCalledWith("socket closed");
    expect(ctx.session.isBusy()).toBe(false);
  });

  it("cancels intents rejected by a protocol error", () => {
    const ctx = setup();
    connected(ctx);
    ctx.session.sendIntents([play, stop]);
    ctx.socket.emit("message", { type: "error", code: "BAD_REQUEST", message: "nope" });
    expect(ctx.engine.cancelPendingExecutions).toHaveBeenCalledWith([play, stop]);
    expect(ctx.host.report.error).toHaveBeenCalledWith("BAD_REQUEST: nope");
    expect(ctx.session.isBusy()).toBe(false);
  });
});

describe("LiveSession workflow steps", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const startStep = (ctx: ReturnType<typeof setup>) => {
    const outcome = ctx.session.runWorkflowIntent(play).then(() => "resolved", (error: Error) => error.message);
    const id = ctx.socket.sent.at(-1)!.payload[0].id;
    return { outcome, id };
  };

  it("resolves after the matching result and the refreshed snapshot", async () => {
    const ctx = setup();
    connected(ctx);
    const { outcome, id } = startStep(ctx);
    expect(ctx.session.lastIntent).toBeUndefined();
    ctx.socket.emit("message", { type: "ack", ids: [id], status: "accepted" });
    ctx.socket.emit("message", { type: "result", id, status: "ok" });
    expect(ctx.session.lastIntent).toBe(play);
    ctx.socket.emit("message", { type: "state", state: validSessionState() });
    expect(await outcome).toBe("resolved");
  });

  it("rejects with the failure details when Live reports an error", async () => {
    const ctx = setup();
    connected(ctx);
    const { outcome, id } = startStep(ctx);
    ctx.socket.emit("message", { type: "ack", ids: [id], status: "accepted" });
    ctx.socket.emit("message", { type: "result", id, status: "error", details: "bad" });
    ctx.socket.emit("message", { type: "state", state: validSessionState() });
    expect(await outcome).toBe("Ableton action failed: bad");
  });

  it("aborts and disconnects on an acknowledgement for a different action", async () => {
    const ctx = setup();
    connected(ctx);
    const { outcome } = startStep(ctx);
    ctx.socket.emit("message", { type: "ack", ids: ["someone-else"], status: "accepted" });
    expect(await outcome).toBe("Invalid workflow acknowledgement; execution state is unknown.");
    expect(ctx.socket.disconnect).toHaveBeenCalled();
    expect(lastStatus(ctx.host)).toBe("disconnected");
  });

  it("aborts when the Live session is replaced mid-step", async () => {
    const ctx = setup();
    connected(ctx);
    const { outcome } = startStep(ctx);
    ctx.socket.emit("message", { type: "state", state: { ...validSessionState(), session_id: "other" } });
    expect(await outcome).toBe("Ableton session changed during workflow execution.");
  });

  it("rejects when the connection is lost", async () => {
    const ctx = setup();
    connected(ctx);
    const { outcome } = startStep(ctx);
    ctx.socket.emit("disconnected", { code: 1006, reason: "" });
    expect(await outcome).toBe("Ableton connection lost during workflow execution.");
  });

  it("times out, disconnects, and clears its timer on success", async () => {
    const ctx = setup();
    connected(ctx);
    const { outcome } = startStep(ctx);
    await vi.advanceTimersByTimeAsync(WORKFLOW_EXECUTION_TIMEOUT_MS);
    expect(await outcome).toBe("Workflow execution timed out; Ableton may have executed the action.");
    expect(ctx.socket.disconnect).toHaveBeenCalled();

    const second = setup();
    connected(second);
    const done = startStep(second);
    second.socket.emit("message", { type: "ack", ids: [done.id], status: "accepted" });
    second.socket.emit("message", { type: "result", id: done.id, status: "ok" });
    second.socket.emit("message", { type: "state", state: validSessionState() });
    await done.outcome;
    await vi.advanceTimersByTimeAsync(WORKFLOW_EXECUTION_TIMEOUT_MS);
    expect(second.socket.disconnect).not.toHaveBeenCalled();
  });

  it("waits for the next snapshot", async () => {
    const ctx = setup();
    ctx.socket.open = true;
    const waiting = ctx.session.waitForState().then(() => "ready");
    ctx.socket.emit("message", { type: "state", state: validSessionState() });
    expect(await waiting).toBe("ready");
  });
});
