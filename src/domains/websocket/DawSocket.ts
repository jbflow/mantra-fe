import { TinyEmitter } from "@/domains/shared/TinyEmitter";
import type { DawMessage, DawRequest } from "./MessageTypes";

/**
 * Event types emitted by DawSocket.
 */
type Events = {
  connected: undefined;
  disconnected: { code: number; reason: string };
  message: DawMessage;
  error: Error;
};

const AUTH_VERSION = 1;
const AUTH_TIMEOUT_MS = 5_000;
const HEX_64 = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();

const randomHex = (bytes = 32) => {
  const value = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(value);
  return Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("");
};

const hmacProof = async (token: string, message: string) => {
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await globalThis.crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

const constantTimeEqual = (left: string, right: string) => {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
};

/**
 * DawSocket manages a resilient WebSocket connection that automatically rotates ports
 * between a defined range and emits structured events using a tiny emitter.
 */
export class DawSocket {
  private ws?: WebSocket;
  private port: number;
  private emitter = new TinyEmitter<Events>();
  private retryTimer?: ReturnType<typeof setTimeout>;
  private stopped = true;
  private authenticated = false;
  private authTimer?: ReturnType<typeof setTimeout>;
  private connectionPromise?: Promise<void>;
  private pendingConnection?: { resolve: () => void; reject: (error: Error) => void };

  /**
   * Create a new DawSocket instance.
   * @param baseUrl - Base WebSocket URL (without port).
   * @param startPort - First port to try connecting to.
   * @param endPort - Last port to try before wrapping around.
   * @param retryMs - Delay before retrying a connection (in ms).
   */
  constructor(
    private baseUrl: string,
    private startPort = 39031,
    private endPort = 39038,
    private retryMs = 10_000,
    private pairingToken = ""
  ) {
    this.port = startPort;
  }

  /** Subscribe to WebSocket events. */
  on = this.emitter.on;

  /** Unsubscribe from WebSocket events. */
  off = this.emitter.off;

  /** Begin connecting and resolve when a connection opens. */
  connect(): Promise<void> {
    if (this.isOpen()) return Promise.resolve();
    this.stopped = false;
    if (!this.connectionPromise) {
      this.connectionPromise = new Promise<void>((resolve, reject) => {
        this.pendingConnection = { resolve, reject };
      });
    }
    if (!this.ws && this.retryTimer === undefined) this.open();
    return this.connectionPromise;
  }

  /** Stop reconnecting and close the current connection. */
  disconnect() {
    this.stopped = true;
    if (this.retryTimer !== undefined) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
    const ws = this.ws;
    this.ws = undefined;
    this.authenticated = false;
    this.expectedServerProof = undefined;
    this.clearAuthTimer();
    this.rejectPendingConnection(new Error("WebSocket disconnected before connecting"));
    ws?.close();
  }

  /** Send a request using the remote script's JSON protocol. */
  send(message: DawRequest) {
    this.sendMsg(JSON.stringify(message));
  }

  /** Check if the WebSocket is currently open. */
  isOpen() {
    return this.authenticated && this.ws?.readyState === WebSocket.OPEN;
  }

  /* -------------------- Internals -------------------- */

  /** Attempt to open a WebSocket connection to the current port. */
  private open() {
    const url = `${this.baseUrl}:${this.port}`;
    console.log(`[WS] connecting → ${url}`);
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (cause) {
      this.emitter.emit("error", cause instanceof Error ? cause : new Error("WebSocket connection error"));
      this.rotatePortAndRetry();
      return;
    }
    this.ws = ws;
    this.authenticated = false;
    this.expectedServerProof = undefined;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.authTimer = setTimeout(() => this.failAuthentication(
        ws,
        new Error("Authentication timed out while connecting to Ableton Live")
      ), AUTH_TIMEOUT_MS);
    };

    ws.onmessage = async (e) => {
      if (this.ws !== ws) return;
      try {
        const parsed = JSON.parse(String(e.data)) as Record<string, unknown>;
        if (!this.authenticated) {
          await this.handleAuthenticationMessage(ws, parsed);
          return;
        }
        this.emitter.emit("message", parsed as DawMessage);
      } catch (cause) {
        const error = cause instanceof Error ? cause : new Error("Invalid WebSocket message");
        if (this.authenticated) this.emitter.emit("error", error);
        else this.failAuthentication(ws, error);
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.emitter.emit("error", new Error("WebSocket error"));
    };

    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      console.warn(`[WS] disconnected (${e.code})`);
      this.ws = undefined;
      this.authenticated = false;
      this.expectedServerProof = undefined;
      this.clearAuthTimer();
      this.rejectPendingConnection(new Error("Unable to connect to Ableton Live; retrying."));
      this.emitter.emit("disconnected", { code: e.code, reason: e.reason });
      if (!this.stopped) this.rotatePortAndRetry();
    };
  }

  /**
   * Safely send a message string over the WebSocket.
   * @param msg - Message to send.
   */
  private sendMsg(msg: string) {
    if (!this.isOpen()) throw new Error("WebSocket not open");
    this.ws!.send(msg);
  }

  private async handleAuthenticationMessage(ws: WebSocket, message: Record<string, unknown>) {
    if (message.type === "auth_challenge") {
      if (
        message.version !== AUTH_VERSION
        || typeof message.nonce !== "string"
        || !HEX_64.test(message.nonce)
        || !this.pairingToken.trim()
      ) {
        throw new Error("Missing or invalid Ableton pairing token");
      }
      const serverNonce = message.nonce;
      const clientNonce = randomHex();
      const proof = await hmacProof(
        this.pairingToken.trim(),
        `client:${serverNonce}:${clientNonce}`
      );
      const serverProof = await hmacProof(
        this.pairingToken.trim(),
        `server:${serverNonce}:${clientNonce}`
      );
      if (this.ws !== ws || this.authenticated) return;
      this.expectedServerProof = serverProof;
      ws.send(JSON.stringify({
        type: "auth_response",
        version: AUTH_VERSION,
        nonce: clientNonce,
        proof
      }));
      return;
    }
    if (
      message.type === "auth_ok"
      && message.version === AUTH_VERSION
      && typeof message.proof === "string"
      && HEX_64.test(message.proof)
      && this.expectedServerProof !== undefined
      && constantTimeEqual(message.proof, this.expectedServerProof)
    ) {
      this.expectedServerProof = undefined;
      this.authenticated = true;
      this.clearAuthTimer();
      this.emitter.emit("connected", undefined);
      this.pendingConnection?.resolve();
      this.pendingConnection = undefined;
      this.connectionPromise = undefined;
      return;
    }
    throw new Error("The WebSocket server could not be authenticated as Mantra");
  }

  private expectedServerProof?: string;

  private failAuthentication(ws: WebSocket, error: Error) {
    if (this.ws !== ws) return;
    this.authenticated = false;
    this.expectedServerProof = undefined;
    this.clearAuthTimer();
    this.emitter.emit("error", error);
    this.rejectPendingConnection(error);
    ws.close(1008, "Authentication failed");
  }

  private clearAuthTimer() {
    if (this.authTimer !== undefined) {
      clearTimeout(this.authTimer);
      this.authTimer = undefined;
    }
  }

  /**
   * Rotate to the next port and schedule a reconnect after `retryMs`.
   */
  private rotatePortAndRetry() {
    if (this.stopped || this.retryTimer !== undefined) return;
    this.port = this.port < this.endPort ? this.port + 1 : this.startPort;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.open();
    }, this.retryMs);
  }

  private rejectPendingConnection(error: Error) {
    this.pendingConnection?.reject(error);
    this.pendingConnection = undefined;
    this.connectionPromise = undefined;
  }
}
