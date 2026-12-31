import type { MantraEngine, ParseResult } from "mantra-engine";
import { makeEnvelope, type Intent } from "musical-intent-protocol";
import type { Report } from "@/domains/activity";
import type { FeedbackEvent } from "@/domains/speech/FeedbackService";
import { isSessionState, type DawMessage, type DawSessionState, type DawSocket } from "@/domains/websocket";
import { ExecutionLedger } from "./ExecutionLedger";
import { interpretCommand, type Interpretation } from "./interpretCommand";
import { WORKFLOW_EXECUTION_TIMEOUT_MS } from "./constants";
import { CONNECTION_LOST, SYNC_FAILED } from "./messages";
import type { ConnectionStatus, WorkflowStep } from "./types";

export type SessionSocket = Pick<
  DawSocket,
  "on" | "off" | "connect" | "disconnect" | "forgetDevice" | "isOpen" | "send"
>;
export type SessionEngine = Pick<
  MantraEngine,
  "parseText" | "syncLiveState" | "beginExecution" | "recordExecution" | "cancelPendingExecutions"
>;

/** What a session reports to the UI layer; every callback may be invoked synchronously. */
export type LiveSessionHost = {
  report: Report;
  onStatus: (status: ConnectionStatus) => void;
  onSession: (state: DawSessionState | null) => void;
  onFeedback: (event: FeedbackEvent) => void;
  onPairingRequired?: (expiresIn: number) => void;
  onScriptInfo?: (info: { scriptVersion?: string; protocolVersion?: number }) => void;
  /** Null once the connection that announced the bootstrap page has ended. */
  onLanBootstrap?: (info: LanBootstrapInfo | null) => void;
};

export type LanBootstrapInfo = { url: string; fingerprint?: string };

const describeDetails = (details: unknown) =>
  details === undefined ? "" : `: ${typeof details === "string" ? details : JSON.stringify(details)}`;

/**
 * One connection to Ableton Live: socket lifecycle, protocol message handling, the latest session
 * snapshot, and execution of intents against it. Independent of React; all output goes through the host.
 */
export class LiveSession {
  lastIntent: Intent | undefined;
  private state: DawSessionState | null = null;
  private failedSnapshot = false;
  private step: WorkflowStep | null = null;
  private connectPromise: Promise<boolean> | null = null;
  private disposed = false;
  private ledger = new ExecutionLedger();

  constructor(
    private socket: SessionSocket,
    private engine: SessionEngine,
    private host: LiveSessionHost
  ) {}

  get hasSession() {
    return this.state !== null;
  }

  get snapshotFailed() {
    return this.failedSnapshot;
  }

  isOpen() {
    return this.socket.isOpen();
  }

  /** True while any sent intent is unfinished or its follow-up snapshot has not arrived. */
  isBusy() {
    return this.ledger.isBusy();
  }

  start() {
    this.invalidate();
    this.socket.on("connected", this.onConnected);
    this.socket.on("disconnected", this.onDisconnected);
    this.socket.on("pairingRequired", this.onPairingRequired);
    this.socket.on("scriptInfo", this.onScriptInfo);
    this.socket.on("error", this.onSocketError);
    this.socket.on("message", this.onMessage);
    this.host.onStatus("disconnected");
  }

  dispose() {
    this.disposed = true;
    this.socket.off("connected", this.onConnected);
    this.socket.off("disconnected", this.onDisconnected);
    this.socket.off("pairingRequired", this.onPairingRequired);
    this.socket.off("scriptInfo", this.onScriptInfo);
    this.socket.off("error", this.onSocketError);
    this.socket.off("message", this.onMessage);
    this.socket.disconnect();
    this.invalidate();
    this.connectPromise = null;
  }

  async ensureConnected(pairingCode?: string): Promise<boolean> {
    if (this.socket.isOpen()) {
      this.host.onStatus(this.state ? "connected" : "connecting");
      return true;
    }
    if (this.connectPromise) {
      if (pairingCode !== undefined) void this.socket.connect(pairingCode);
      return this.connectPromise;
    }

    this.host.onStatus("connecting");
    this.host.report.clearError();
    const pending: Promise<boolean> = this.socket.connect(pairingCode)
      .then(() => {
        if (this.disposed || this.connectPromise !== pending) return false;
        this.host.onStatus(this.state ? "connected" : "connecting");
        this.host.report.clearError();
        return true;
      })
      .catch((cause: unknown) => {
        if (this.disposed || this.connectPromise !== pending) return false;
        const message = cause instanceof Error ? cause.message : "Unable to connect to Ableton";
        this.host.onStatus("error");
        this.host.report.error(message);
        this.host.report.activity(message, "error");
        return false;
      })
      .finally(() => {
        if (this.connectPromise === pending) this.connectPromise = null;
      });
    this.connectPromise = pending;
    return pending;
  }

  /** Drops any open connection and connects afresh. */
  async reconnect(pairingCode?: string) {
    if (this.socket.isOpen()) {
      this.socket.disconnect();
      this.invalidate();
      this.connectPromise = null;
      this.host.onStatus("disconnected");
    }
    await this.ensureConnected(pairingCode);
  }

  disconnect() {
    this.connectPromise = null;
    this.socket.disconnect();
    this.invalidate();
    this.host.onStatus("disconnected");
    this.host.report.clearError();
  }

  async forgetDevice() {
    await this.socket.forgetDevice();
    this.invalidate();
    this.connectPromise = null;
    this.host.onStatus("disconnected");
  }

  interpret(text: string, parsed?: ParseResult): Interpretation {
    return interpretCommand(
      this.engine,
      text,
      { socketOpen: this.socket.isOpen(), hasSession: this.hasSession, snapshotFailed: this.failedSnapshot },
      parsed
    );
  }

  /** Interprets and sends command text, reporting any reason it could not be run. */
  runText(text: string, parsed?: ParseResult) {
    const interpretation = this.interpret(text, parsed);
    if (!interpretation.ok) {
      this.host.report.fail(interpretation.message);
      return false;
    }
    return this.sendIntents(interpretation.result.intents);
  }

  sendIntents(intents: Intent[], workflowStep?: WorkflowStep) {
    try {
      const contextRevision = this.engine.beginExecution(intents);
      try {
        if (workflowStep) {
          const intent = intents[0];
          const envelope = makeEnvelope({ domain: intent.domain, intent: intent.intent, source: "ui" });
          workflowStep.id = envelope.id;
          this.socket.send({ type: "intent", payload: [envelope], source: "ui" });
        } else {
          this.socket.send({ type: "intent", payload: intents, source: "ui" });
        }
      } catch (cause) {
        this.engine.cancelPendingExecutions(intents);
        throw cause;
      }
      if (!workflowStep) this.lastIntent = intents[intents.length - 1];
      const batch = { remaining: intents.length };
      this.ledger.register(intents.map((intent) => ({ intent, contextRevision, batch, workflowStep })));
      this.host.report.activity(`Sent ${intents.length} MIP intent${intents.length === 1 ? "" : "s"}`, "sent");
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Unable to send command";
      this.host.report.fail(message);
      workflowStep?.reject(new Error(message));
      return false;
    }
  }

  /** Sends one intent and resolves once Live has executed it and published the resulting snapshot. */
  runWorkflowIntent(intent: Intent) {
    return this.beginStep(
      "Workflow execution timed out; Ableton may have executed the action.",
      { sessionId: this.state?.session_id },
      (step) => { if (!this.sendIntents([intent], step)) this.step = null; }
    );
  }

  waitForState() {
    return this.beginStep("Timed out waiting for the Ableton session snapshot.", { waitingForState: true });
  }

  private beginStep(timeoutMessage: string, init: Partial<WorkflowStep>, afterRegister?: (step: WorkflowStep) => void) {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.abortStep(step, timeoutMessage), WORKFLOW_EXECUTION_TIMEOUT_MS);
      const step: WorkflowStep = {
        ...init,
        resolve: () => { clearTimeout(timer); resolve(); },
        reject: (error) => { clearTimeout(timer); reject(error); }
      };
      this.step = step;
      afterRegister?.(step);
    });
  }

  /** Fails the step and drops the connection, because what Live executed is no longer known. */
  private abortStep(step: WorkflowStep, message: string, status: ConnectionStatus = "disconnected") {
    step.reject(new Error(message));
    this.step = null;
    this.socket.disconnect();
    this.invalidate();
    this.host.onStatus(status);
  }

  private invalidate() {
    this.step?.reject(new Error(CONNECTION_LOST));
    this.step = null;
    this.state = null;
    this.engine.syncLiveState(null);
    this.failedSnapshot = false;
    this.lastIntent = undefined;
    this.ledger.reset();
    this.host.onSession(null);
    this.host.onLanBootstrap?.(null);
  }

  private onConnected = () => {
    this.host.onStatus("connecting");
    this.host.report.clearError();
    this.host.report.activity("Ableton connection opened", "received");
  };

  private onPairingRequired = ({ expiresIn }: { expiresIn: number }) => {
    this.host.onStatus("connecting");
    this.host.onPairingRequired?.(expiresIn);
  };

  private onScriptInfo = (info: { scriptVersion?: string; protocolVersion?: number }) => {
    this.host.onScriptInfo?.(info);
  };

  private onDisconnected = ({ code }: { code: number }) => {
    this.invalidate();
    this.host.onStatus("connecting");
    this.host.report.activity(`Ableton connection closed (${code}); reconnecting`, "received");
  };

  private onSocketError = (cause: Error) => {
    if (this.step) this.socket.disconnect();
    this.invalidate();
    this.failedSnapshot = true;
    this.host.onStatus("error");
    this.host.report.error(cause.message);
    this.host.report.activity(cause.message, "error");
  };

  private onMessage = (message: DawMessage) => {
    if (message.type === "ack") this.onAck(message);
    else if (message.type === "result") this.onResult(message);
    else if (message.type === "error") this.onProtocolError(message);
    else if (message.type === "state") this.onState(message.state);
    else if (message.type === "lanBootstrap") this.host.onLanBootstrap?.({ url: message.url, fingerprint: message.fingerprint });
  };

  private onAck(message: Extract<DawMessage, { type: "ack" }>) {
    this.host.report.activity(`Accepted ${message.ids.length} action${message.ids.length === 1 ? "" : "s"}`, "received");
    const batch = this.ledger.nextBatch();
    const step = batch[0]?.workflowStep;
    if (step && (message.status !== "accepted" || message.ids.length !== 1 || message.ids[0] !== step.id)) {
      this.abortStep(step, "Invalid workflow acknowledgement; execution state is unknown.");
      return;
    }
    message.ids.forEach((id, index) => {
      if (batch[index]) this.ledger.track(id, batch[index]);
    });
  }

  private onResult(message: Extract<DawMessage, { type: "result" }>) {
    const entry = this.ledger.entry(message.id);
    const intent = entry?.intent;
    if (entry?.workflowStep && message.status !== "ok" && message.status !== "error") {
      this.abortStep(entry.workflowStep, "Invalid workflow result; execution state is unknown.");
      return;
    }
    if (entry) {
      this.engine.recordExecution(entry.intent, message.status, message.details, entry.contextRevision);
      this.ledger.complete(entry);
      if (entry.workflowStep) {
        entry.workflowStep.result = { status: message.status, details: message.details };
        if (message.status === "ok") this.lastIntent = entry.intent;
      }
    }
    const label = `Ableton result ${message.status}: ${message.id}${describeDetails(message.details)}`;
    if (message.status === "error") this.host.report.error(label, true);
    this.host.report.activity(label, message.status === "ok" ? "received" : "error");
    this.host.onFeedback({ type: "result", intent, status: message.status, details: message.details });
    this.ledger.release(message.id);
  }

  private onProtocolError(message: Extract<DawMessage, { type: "error" }>) {
    const rejected = this.ledger.nextBatch();
    this.engine.cancelPendingExecutions(rejected.map(({ intent }) => intent));
    const label = `${message.code}: ${message.message}`;
    const step = rejected[0]?.workflowStep ?? this.step;
    if (step) {
      step.reject(new Error(label));
      this.step = null;
      if (!rejected.length) {
        this.socket.disconnect();
        this.invalidate();
        this.host.onStatus("disconnected");
      }
    }
    this.host.report.error(label);
    this.host.report.activity(label, "error");
  }

  private onState(snapshot: unknown) {
    const state = isSessionState(snapshot) ? snapshot : null;
    const step = this.step;
    if (state && step?.sessionId && state.session_id !== step.sessionId) {
      this.abortStep(step, "Ableton session changed during workflow execution.");
      return;
    }
    this.engine.syncLiveState(state as Parameters<SessionEngine["syncLiveState"]>[0]);
    if (state) this.ledger.snapshotReceived();
    else this.lastIntent = undefined;
    this.failedSnapshot = !state;
    if (state) {
      this.host.onStatus("connected");
      this.host.report.clearError(SYNC_FAILED);
    } else {
      this.host.onStatus("error");
      this.host.report.error(SYNC_FAILED);
    }
    this.state = state;
    this.host.onSession(state);
    if (!step || !(step.waitingForState || step.result || !state)) return;
    this.step = null;
    if (!state) {
      step.reject(new Error("Unable to synchronize Ableton session state; execution state is unknown."));
      this.socket.disconnect();
      this.invalidate();
      this.host.onStatus("error");
    } else if (step.result?.status === "error") {
      step.reject(new Error(`Ableton action failed${describeDetails(step.result.details)}`));
    } else {
      step.resolve();
    }
  }
}
