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
  pairingRequired: { expiresIn: number };
  /** Versions reported by the Remote Script in its challenge. Older scripts omit `scriptVersion`. */
  scriptInfo: { scriptVersion?: string; protocolVersion?: number };
  message: DawMessage;
  error: Error;
};

const AUTH_VERSION = 2;
const AUTH_TIMEOUT_MS = 5_000;
// Each sweep tries every port in the range once, so this is how many full passes happen before giving up.
const CONNECT_SWEEPS = 3;
const HEX_64 = /^[0-9a-f]{64}$/;
/** Matches the six-digit code Ableton Live shows for pairing. */
export const PAIRING_CODE_PATTERN = /^\d{6}$/u;

// Localhost is tried first, then the LAN host that Live answers on from another device.
const LOCAL_HOST = "ws://localhost";
const LAN_HOST = "ws://musicmantra.local";
/** TLS WebSocket port the Remote Script serves to the phone build. */
export const PHONE_WSS_PORT = 39041;
/** Set at build time by `npm run build:phone`. */
export const PHONE_BUILD = process.env.NEXT_PUBLIC_MANTRA_PHONE === "1";

export type LiveEndpoint = {
  baseUrl: string;
  startPort: number;
  endPort: number;
  fallbackBaseUrl?: string;
};

/**
 * Where to look for Ableton Live. The phone build is served by the Remote Script, so Live is on the
 * page's own host over TLS. Other builds check localhost, then the LAN host.
 */
export const liveEndpointFor = (pageHostname: string, phoneBuild = PHONE_BUILD): LiveEndpoint =>
  phoneBuild
    ? { baseUrl: `wss://${pageHostname}`, startPort: PHONE_WSS_PORT, endPort: PHONE_WSS_PORT }
    : { baseUrl: LOCAL_HOST, startPort: 39031, endPort: 39038, fallbackBaseUrl: LAN_HOST };

/**
 * DawSocket manages a resilient WebSocket connection that automatically rotates ports
 * between a defined range and emits structured events using a tiny emitter.
 */
export class DawSocket {
  private ws?: WebSocket;
  private port: number;
  private readonly hosts: string[];
  private hostIndex = 0;
  private emitter = new TinyEmitter<Events>();
  private retryTimer?: ReturnType<typeof setTimeout>;
  private stopped = true;
  // Failed attempts since the last successful connection or manual connect; capped so a missing Live stops retrying.
  private failedAttempts = 0;
  private authenticated = false;
  private authenticationRequestSent = false;
  private awaitingPairingCode = false;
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
   * @param baseUrl - Base WebSocket URL (without port), tried first.
   * @param startPort - First port to try connecting to.
   * @param endPort - Last port to try before wrapping around.
   * @param retryMs - Delay before retrying a connection (in ms).
   * @param fallbackBaseUrl - Base URL tried after every port on `baseUrl` has failed, e.g. a LAN host.
   */
  constructor(
    private baseUrl: string,
    private startPort = 39031,
    private endPort = 39038,
    private retryMs = 10_000,
    private pairingCode = "",
    private rememberDevice = false,
    private credentialStore: DeviceCredentialStore = new IndexedDbDeviceCredentialStore(),
    fallbackBaseUrl?: string
  ) {
    this.port = startPort;
    this.hosts = fallbackBaseUrl ? [baseUrl, fallbackBaseUrl] : [baseUrl];
  }

  /** Subscribe to WebSocket events. */
  on = this.emitter.on;

  /** Unsubscribe from WebSocket events. */
  off = this.emitter.off;

  /** Begin connecting and resolve when a connection opens. */
  connect(pairingCode?: string): Promise<void> {
    if (pairingCode !== undefined) this.pairingCode = pairingCode;
    if (this.isOpen()) return Promise.resolve();
    this.stopped = false;
    if (!this.connectionPromise) {
      this.connectionPromise = new Promise<void>((resolve, reject) => {
        this.pendingConnection = { resolve, reject };
      });
    }
    if (this.awaitingPairingCode && this.ws?.readyState === WebSocket.OPEN) {
      if (PAIRING_CODE_PATTERN.test(this.pairingCode)) {
        const ws = this.ws;
        void this.sendPairingRequest(ws, this.pairingCode).catch((cause) => {
          this.failAuthentication(
            ws,
            cause instanceof Error ? cause : new Error("Unable to prepare device credentials"),
            true
          );
        });
      }
    } else if (!this.ws && this.retryTimer === undefined) {
      this.failedAttempts = 0;
      this.hostIndex = 0;
      this.port = this.startPort;
      this.open();
    }
    return this.connectionPromise;
  }

  /** Whether this browser holds a remembered Live pairing, so a connection can be made without a code. */
  async hasRememberedDevice(): Promise<boolean> {
    try {
      return (await this.credentialStore.load()) !== undefined;
    } catch {
      return false;
    }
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
    this.awaitingPairingCode = false;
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
    const url = `${this.hosts[this.hostIndex]}:${this.port}`;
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
    this.awaitingPairingCode = false;
    this.pendingCredential = undefined;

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
      this.awaitingPairingCode = false;
      this.pendingCredential = undefined;
      this.clearAuthTimer();
      this.rejectPendingRevocation(new Error("Connection closed before device revocation was confirmed"));
      if (!this.stopped) {
        this.emitter.emit("disconnected", { code: e.code, reason: e.reason });
        if (wasAuthenticated) this.retryAfterDrop();
        else this.rotatePortAndRetry();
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
      this.emitter.emit("scriptInfo", {
        scriptVersion: typeof message.script_version === "string" ? message.script_version : undefined,
        protocolVersion: typeof message.protocol_version === "number" ? message.protocol_version : undefined
      });
      let credential: DeviceCredential | undefined;
      try {
        credential = await this.credentialStore.load();
      } catch (cause) {
        throw new Error(
          `Remembered-device storage is unavailable: ${cause instanceof Error ? cause.message : String(cause)}`
        );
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
      ws.send(JSON.stringify({
        type: "pairing_start",
        version: AUTH_VERSION
      }));
      return;
    }
    if (
      message.type === "pairing_required"
      && message.version === AUTH_VERSION
      && typeof message.expires_in === "number"
      && Number.isFinite(message.expires_in)
      && message.expires_in > 0
    ) {
      this.awaitingPairingCode = true;
      this.clearAuthTimer();
      this.authTimer = setTimeout(() => this.failAuthentication(
        ws,
        new Error("Pairing expired. Reconnect to request a new code."),
        true
      ), Math.ceil(message.expires_in * 1_000));
      this.emitter.emit("pairingRequired", { expiresIn: message.expires_in });
      const code = this.pairingCode.trim();
      if (PAIRING_CODE_PATTERN.test(code)) await this.sendPairingRequest(ws, code);
      return;
    }
    if (message.type === "auth_error" && !this.authenticated) {
      if (message.code === "unknown_device" || message.code === "invalid_signature") {
        await this.credentialStore.clear();
      }
      throw new Error(
        message.code === "unknown_device" || message.code === "invalid_signature"
          ? "This device is no longer trusted. Enter a new pairing code from Ableton Live."
          : message.code === "expired"
            ? "The pairing code expired. Reconnect to request a new code."
            : message.code === "locked"
              ? "Too many invalid pairing codes were entered. Wait for a new code."
              : "Ableton Live rejected the pairing code"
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
      this.awaitingPairingCode = false;
      this.authenticationRequestSent = false;
      this.failedAttempts = 0;
      this.clearAuthTimer();
      this.emitter.emit("connected", undefined);
      this.pendingConnection?.resolve();
      this.pendingConnection = undefined;
      this.connectionPromise = undefined;
      return;
    }
    throw new Error("The WebSocket server could not be authenticated as Mantra");
  }

  private async sendPairingRequest(ws: WebSocket, code: string) {
    if (
      this.ws !== ws
      || !this.awaitingPairingCode
      || this.authenticationRequestSent
      || !PAIRING_CODE_PATTERN.test(code)
    ) return;
    this.authenticationRequestSent = true;
    if (this.rememberDevice) {
      const pending = await createDeviceCredential();
      if (this.ws !== ws || this.authenticated) return;
      this.pendingCredential = pending;
      ws.send(JSON.stringify({
        type: "pair_request",
        version: AUTH_VERSION,
        code,
        remember: true,
        device_id: pending.deviceId,
        public_key: await exportPublicKey(pending.keyPair.publicKey)
      }));
      return;
    }
    ws.send(JSON.stringify({
      type: "pair_request",
      version: AUTH_VERSION,
      code,
      remember: false
    }));
  }

  private failAuthentication(ws: WebSocket, error: Error, stopRetry = false) {
    if (this.ws !== ws) return;
    if (stopRetry) this.stopped = true;
    this.authenticated = false;
    this.authenticationRequestSent = false;
    this.awaitingPairingCode = false;
    this.pendingCredential = undefined;
    // A failed attempt must not replay its code on the next connection; the user enters a fresh one.
    this.pairingCode = "";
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
   * Count a failed attempt, then try the next port, or stop once the sweeps are used up.
   * Ports within one sweep are tried back to back; only the pause between sweeps waits `retryMs`.
   * When a host's sweeps are used up, the next host is tried from its first port before giving up.
   */
  private rotatePortAndRetry() {
    if (this.stopped || this.retryTimer !== undefined) return;
    this.failedAttempts += 1;
    // Earlier hosts get a single sweep so a host with nothing listening hands over to the next one quickly.
    const sweeps = this.hostIndex < this.hosts.length - 1 ? 1 : CONNECT_SWEEPS;
    if (this.failedAttempts >= sweeps * (this.endPort - this.startPort + 1)) {
      if (this.hostIndex < this.hosts.length - 1) {
        this.hostIndex += 1;
        this.failedAttempts = 0;
        this.port = this.startPort;
        this.scheduleAttempt(0);
        return;
      }
      this.stopped = true;
      const error = new Error("Could not reach Ableton Live. Open Live with the Mantra Remote Script enabled, then connect again.");
      this.emitter.emit("error", error);
      this.rejectPendingConnection(error);
      return;
    }
    this.port = this.port < this.endPort ? this.port + 1 : this.startPort;
    this.scheduleAttempt(this.port === this.startPort ? this.retryMs : 0);
  }

  /** After a dropped connection, retry the same port once, then start a fresh set of sweeps. */
  private retryAfterDrop() {
    if (this.stopped || this.retryTimer !== undefined) return;
    this.failedAttempts = 0;
    this.scheduleAttempt(this.retryMs);
  }

  private scheduleAttempt(delay: number) {
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.open();
    }, delay);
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
