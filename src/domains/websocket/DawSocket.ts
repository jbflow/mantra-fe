import { TinyEmitter } from "@/domains/shared/TinyEmitter";
import {
  createDeviceCredential,
  exportPublicKey,
  IndexedDbDeviceCredentialStore,
  signChallenge,
  type DeviceCredential,
  type DeviceCredentialStore
} from "./DeviceCredentials";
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

const AUTH_VERSION = 2;
const AUTH_TIMEOUT_MS = 5_000;
const HEX_64 = /^[0-9a-f]{64}$/;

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
  private authenticationRequestSent = false;
  private authTimer?: ReturnType<typeof setTimeout>;
  private connectionPromise?: Promise<void>;
  private pendingConnection?: { resolve: () => void; reject: (error: Error) => void };
  private pendingCredential?: DeviceCredential;
  private pendingRevocation?: {
    deviceId: string;
    resolve: () => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  };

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
    private pairingCode = "",
    private rememberDevice = false,
    private credentialStore: DeviceCredentialStore = new IndexedDbDeviceCredentialStore()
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
    if (globalThis.isSecureContext === false) {
      return Promise.reject(new Error("A secure browser context is required. Open Mantra over HTTPS or localhost."));
    }
    if (this.rememberDevice && !globalThis.crypto?.subtle) {
      return Promise.reject(new Error("Web Crypto is unavailable. Use a secure browser context and a supported browser."));
    }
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
    this.authenticationRequestSent = false;
    this.pendingCredential = undefined;
    this.clearAuthTimer();
    this.rejectPendingRevocation(new Error("Connection closed before device revocation was confirmed"));
    this.rejectPendingConnection(new Error("WebSocket disconnected before connecting"));
    ws?.close();
  }

  /** Revoke this browser's remembered credential on Live and remove its local private key. */
  async forgetDevice() {
    const credential = await this.credentialStore.load();
    const ws = this.ws;
    if (credential) {
      if (!this.authenticated || ws?.readyState !== WebSocket.OPEN) {
        throw new Error("Connect to Ableton Live before forgetting this device");
      }
      if (this.pendingRevocation) throw new Error("Device revocation is already in progress");
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => this.rejectPendingRevocation(
          new Error("Ableton Live did not confirm device revocation")
        ), AUTH_TIMEOUT_MS);
        this.pendingRevocation = { deviceId: credential.deviceId, resolve, reject, timer };
        try {
          ws.send(JSON.stringify({
            type: "revoke_device",
            version: AUTH_VERSION,
            device_id: credential.deviceId
          }));
        } catch (cause) {
          this.rejectPendingRevocation(cause instanceof Error ? cause : new Error("Device revocation failed"));
        }
      });
    }
    await this.credentialStore.clear();
    this.disconnect();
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
    this.authenticationRequestSent = false;
    this.pendingCredential = undefined;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.authTimer = setTimeout(() => this.failAuthentication(
        ws,
        new Error("Authentication timed out while connecting to Ableton Live"),
        this.baseUrl.startsWith("wss://")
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
        if (
          parsed.type === "device_revoked"
          && parsed.version === AUTH_VERSION
          && this.pendingRevocation
          && parsed.device_id === this.pendingRevocation.deviceId
        ) {
          const pending = this.pendingRevocation;
          this.pendingRevocation = undefined;
          clearTimeout(pending.timer);
          this.stopped = true;
          pending.resolve();
          return;
        }
        this.emitter.emit("message", parsed as DawMessage);
      } catch (cause) {
        const error = cause instanceof Error ? cause : new Error("Invalid WebSocket message");
        if (this.authenticated) this.emitter.emit("error", error);
        else this.failAuthentication(ws, error, true);
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      if (this.authenticated) this.emitter.emit("error", new Error("WebSocket error"));
    };

    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      console.warn(`[WS] disconnected (${e.code})`);
      const wasAuthenticated = this.authenticated;
      this.ws = undefined;
      this.authenticated = false;
      this.authenticationRequestSent = false;
      this.pendingCredential = undefined;
      this.clearAuthTimer();
      this.rejectPendingRevocation(new Error("Connection closed before device revocation was confirmed"));
      if (!this.stopped && !wasAuthenticated && this.baseUrl.startsWith("wss://")) {
        this.stopped = true;
        const error = new Error("Unable to reach the LAN host or establish TLS. Check the address, port, network, and phone trust for the host certificate.");
        this.emitter.emit("error", error);
        this.rejectPendingConnection(error);
      }
      if (!this.stopped) {
        this.emitter.emit("disconnected", { code: e.code, reason: e.reason });
        this.rotatePortAndRetry(!wasAuthenticated);
      }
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
      ) {
        throw new Error("Invalid Ableton Live authentication challenge");
      }
      const hasPairingCode = /^\d{4}$/u.test(this.pairingCode.trim());
      let credential: DeviceCredential | undefined;
      try {
        credential = await this.credentialStore.load();
      } catch (cause) {
        if (!hasPairingCode || this.rememberDevice) {
          throw new Error(
            `Remembered-device storage is unavailable: ${cause instanceof Error ? cause.message : String(cause)}`
          );
        }
      }
      if (this.ws !== ws || this.authenticated) return;
      if (credential) {
        ws.send(JSON.stringify({
          type: "device_auth",
          version: AUTH_VERSION,
          device_id: credential.deviceId,
          signature: await signChallenge(credential.keyPair.privateKey, message.nonce)
        }));
        this.authenticationRequestSent = true;
        return;
      }
      if (message.pairing_available === false) {
        throw new Error("The pairing code has expired or was already used. Restart the Mantra control surface for a new code.");
      }
      if (!hasPairingCode) {
        throw new Error("Enter the four-digit pairing code shown in Ableton Live");
      }
      if (this.rememberDevice) {
        const pending = await createDeviceCredential();
        this.pendingCredential = pending;
        ws.send(JSON.stringify({
          type: "pair_request",
          version: AUTH_VERSION,
          code: this.pairingCode.trim(),
          remember: true,
          device_id: pending.deviceId,
          public_key: await exportPublicKey(pending.keyPair.publicKey)
        }));
        this.authenticationRequestSent = true;
        return;
      }
      ws.send(JSON.stringify({
        type: "pair_request",
        version: AUTH_VERSION,
        code: this.pairingCode.trim(),
        remember: false
      }));
      this.authenticationRequestSent = true;
      return;
    }
    if (message.type === "auth_error" && !this.authenticated) {
      if (message.code === "unknown_device" || message.code === "invalid_signature") {
        await this.credentialStore.clear();
      }
      throw new Error(
        message.code === "unknown_device" || message.code === "invalid_signature"
          ? "This device is no longer trusted. Enter a new pairing code from Ableton Live."
          : message.code === "expired" || message.code === "used" || message.code === "locked"
            ? "The pairing code expired or is no longer available. Restart the Mantra control surface for a new code."
          : message.code === "invalid"
            ? "The pairing code was incorrect. Check the code shown in Ableton Live."
          : "Ableton Live rejected authentication"
      );
    }
    if (
      message.type === "auth_ok"
      && message.version === AUTH_VERSION
      && this.authenticationRequestSent
    ) {
      if (this.pendingCredential) {
        await this.credentialStore.save(this.pendingCredential);
        this.pendingCredential = undefined;
      }
      this.authenticated = true;
      this.authenticationRequestSent = false;
      this.clearAuthTimer();
      this.emitter.emit("connected", undefined);
      this.pendingConnection?.resolve();
      this.pendingConnection = undefined;
      this.connectionPromise = undefined;
      return;
    }
    throw new Error("The WebSocket server could not be authenticated as Mantra");
  }

  private failAuthentication(ws: WebSocket, error: Error, stopRetry = false) {
    if (this.ws !== ws) return;
    if (stopRetry) this.stopped = true;
    this.authenticated = false;
    this.authenticationRequestSent = false;
    this.pendingCredential = undefined;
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
  private rotatePortAndRetry(rotate = true) {
    if (this.stopped || this.retryTimer !== undefined) return;
    if (rotate) this.port = this.port < this.endPort ? this.port + 1 : this.startPort;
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

  private rejectPendingRevocation(error: Error) {
    const pending = this.pendingRevocation;
    if (!pending) return;
    this.pendingRevocation = undefined;
    clearTimeout(pending.timer);
    pending.reject(error);
  }
}
