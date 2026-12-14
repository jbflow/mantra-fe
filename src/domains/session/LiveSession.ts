import type { MantraEngine, ParseResult } from "mantra-engine";
import { makeEnvelope, type Intent } from "musical-intent-protocol";
import type { Report } from "@/domains/activity";
import type { FeedbackEvent } from "@/domains/speech/FeedbackService";
import { isSessionState, type DawMessage, type DawSessionState, type DawSocket } from "@/domains/websocket";
import type { PhoneSetupDetails } from "@/domains/websocket/MessageTypes";
import { parseEndpoint } from "@/domains/websocket/Endpoint";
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
};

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
  private phoneRequest?: {
    type: "phone_setup_result" | "phone_pair_result";
    resolve: (value: PhoneSetupDetails | string) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  };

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
    this.socket.on("error", this.onSocketError);
    this.socket.on("message", this.onMessage);
    this.host.onStatus("disconnected");
  }

  dispose() {
    this.disposed = true;
    this.rejectPhoneRequest("Connection closed during phone setup");
    this.socket.off("connected", this.onConnected);
    this.socket.off("disconnected", this.onDisconnected);
    this.socket.off("error", this.onSocketError);
    this.socket.off("message", this.onMessage);
    this.socket.disconnect();
    this.invalidate();
    this.connectPromise = null;
  }

  async ensureConnected(): Promise<boolean> {
    if (this.socket.isOpen()) {
      this.host.onStatus(this.state ? "connected" : "connecting");
      return true;
    }
    if (this.connectPromise) return this.connectPromise;

    this.host.onStatus("connecting");
    this.host.report.clearError();
    const pending: Promise<boolean> = this.socket.connect()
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
  async reconnect() {
    if (this.socket.isOpen()) {
      this.rejectPhoneRequest("Connection closed during phone setup");
      this.socket.disconnect();
      this.invalidate();
      this.connectPromise = null;
      this.host.onStatus("disconnected");
    }
    await this.ensureConnected();
  }

  disconnect() {
    this.rejectPhoneRequest("Connection closed during phone setup");
    this.connectPromise = null;
    this.socket.disconnect();
    this.invalidate();
    this.host.onStatus("disconnected");
    this.host.report.clearError();
  }

  async forgetDevice() {
    this.rejectPhoneRequest("Connection closed during phone setup");
    await this.socket.forgetDevice();
    this.invalidate();
    this.connectPromise = null;
    this.host.onStatus("disconnected");
  }

  async setupPhone(): Promise<PhoneSetupDetails> {
    const result = await this.requestPhone("phone_setup");
    if (typeof result === "string") throw new Error("Invalid phone setup response");
    return result;
  }

  async startPhonePairing(): Promise<string> {
    const result = await this.requestPhone("phone_pair");
    if (typeof result !== "string") throw new Error("Invalid phone pairing response");
    return result;
  }

  private requestPhone(type: "phone_setup" | "phone_pair"): Promise<PhoneSetupDetails | string> {
    if (!this.socket.isOpen()) return Promise.reject(new Error("Connect to Ableton Live on this computer first"));
    if (this.phoneRequest) return Promise.reject(new Error("Phone setup is already in progress"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.rejectPhoneRequest("Phone setup timed out"), 120_000);
      this.phoneRequest = { type: type === "phone_setup" ? "phone_setup_result" : "phone_pair_result", resolve, reject, timer };
      try {
        this.socket.send({ type });
      } catch (cause) {
        this.rejectPhoneRequest(cause instanceof Error ? cause.message : "Unable to start phone setup");
      }
    });
  }

  private rejectPhoneRequest(message: string) {
    if (!this.phoneRequest) return;
    clearTimeout(this.phoneRequest.timer);
    this.phoneRequest.reject(new Error(message));
    this.phoneRequest = undefined;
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
  }

  private onConnected = () => {
    this.host.onStatus("connecting");
    this.host.report.clearError();
    this.host.report.activity("Ableton connection opened", "received");
  };

  private onDisconnected = ({ code }: { code: number }) => {
    this.rejectPhoneRequest("Connection closed during phone setup");
    this.invalidate();
    this.host.onStatus("connecting");
    this.host.report.activity(`Ableton connection closed (${code}); reconnecting`, "received");
  };

  private onSocketError = (cause: Error) => {
    this.rejectPhoneRequest(cause.message);
    if (this.step) this.socket.disconnect();
    this.invalidate();
    this.failedSnapshot = true;
    this.host.onStatus("error");
    this.host.report.error(cause.message);
    this.host.report.activity(cause.message, "error");
  };

  private onMessage = (message: DawMessage) => {
    if (message.type === "phone_setup_result" || message.type === "phone_pair_result") {
      const pending = this.phoneRequest;
      if (!pending || pending.type !== message.type) return;
      if (message.ok !== true) {
        this.rejectPhoneRequest(typeof message.error === "string" ? message.error : "Phone setup failed");
        return;
      }
      if (message.type === "phone_setup_result") {
        if (!parseEndpoint({ mode: "lan", host: message.host, port: message.port })
          || typeof message.certificate_path !== "string" || typeof message.qr_path !== "string"
          || typeof message.fingerprint !== "string" || !/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/u.test(message.fingerprint)
          || typeof message.qr_png !== "string" || !/^iVBORw0KGgo[A-Za-z0-9+/=]{1,200000}$/u.test(message.qr_png)) {
          this.rejectPhoneRequest("Invalid phone setup response");
          return;
        }
      } else if (typeof message.code !== "string" || !/^\d{4}$/u.test(message.code)) {
        this.rejectPhoneRequest("Invalid phone pairing response");
        return;
      }
      clearTimeout(pending.timer);
      this.phoneRequest = undefined;
      pending.resolve(message.type === "phone_pair_result" ? message.code : message);
    }
    else if (message.type === "ack") this.onAck(message);
    else if (message.type === "result") this.onResult(message);
    else if (message.type === "error") this.onProtocolError(message);
    else if (message.type === "state") this.onState(message.state);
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
