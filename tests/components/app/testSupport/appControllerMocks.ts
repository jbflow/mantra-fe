import { vi } from "vitest";
import type { RecognitionInput } from "mantra-engine";
import { createDeviceCredential, IndexedDbDeviceCredentialStore, type DeviceCredential } from "@/domains/websocket/DeviceCredentials";

/**
 * Shared fakes for `AppController`'s speech/TTS dependencies and the Ableton WebSocket, used by
 * every `AppController.*.test.ts` file. Each file wires these into its own `vi.mock` calls (mock
 * factories must live in the file that needs them), then resets them in its own `beforeEach` via
 * `resetAppControllerMocks`.
 */
export const speech = {
  final: undefined as ((input: RecognitionInput) => void) | undefined,
  status: undefined as ((status: { state: "ready" | "listening" | "error" }) => void) | undefined,
  error: undefined as ((error: Error) => void) | undefined,
  initialize: vi.fn(async () => undefined),
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  start: vi.fn(async (_options?: { initialSilenceTimeoutMs?: number }) => undefined),
  dispose: vi.fn(),
};

export const whisper = {
  status: undefined as ((status: { state: "ready" | "loading"; progress?: number; device?: string }) => void) | undefined,
  initialize: vi.fn(async () => undefined),
  dispose: vi.fn(),
};

export const wake = {
  instances: [] as Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; wake?: () => void; error?: (error: Error) => void }>,
};

export const tts = { speak: vi.fn(), cancel: vi.fn(), supported: true };

export const emptyState = {
  session_id: "session", entities: [], tracks: [], return_tracks: [], master: { volume: 0 }, scenes: [],
  selected_track: null, selected_device: null, selected_track_id: null, selected_device_id: null,
  tempo: 120, time_signature: "4/4",
  is_playing: false, record_mode: false, loop: false,
};

export const PAIRING_CODE = "123456";
const SERVER_NONCE = "11".repeat(32);

// jsdom does not implement the native dialog methods that PairingDialog relies on.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
}

export class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  readyState = 0;
  private authentication?: Promise<void>;
  private snapshotOnAuth = false;
  authRequests: Array<Record<string, unknown>> = [];
  /** When set, answers pair/device auth with this `auth_error` code instead of `auth_ok`. */
  authError?: string;
  send = vi.fn((raw: string) => {
    const message = JSON.parse(raw) as Record<string, unknown>;
    if (message.type === "pairing_start") {
      this.authentication = Promise.resolve().then(async () => {
        const requestCount = this.authRequests.length;
        await this.receive({ type: "pairing_required", version: 2, expires_in: 30 });
        if (this.authRequests.length > requestCount) await this.authentication;
      });
      return;
    }
    if (message.type !== "pair_request" && message.type !== "device_auth") return;
    this.authRequests.push(message);
    if (this.authError) {
      this.authentication = Promise.resolve().then(() => this.receive({ type: "auth_error", version: 2, code: this.authError }));
      return;
    }
    this.authentication = Promise.resolve().then(async () => {
      this.send.mockClear();
      await this.receive({ type: "auth_ok", version: 2 });
      if (this.snapshotOnAuth) await this.receive({ type: "state", state: emptyState });
    });
  });
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners: Record<string, Array<(event: { data?: string }) => void>> = {};

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: { data?: string }) => void) {
    (this.listeners[type] ??= []).push(listener);
  }

  async open(snapshot = true) {
    this.snapshotOnAuth = snapshot;
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
    this.emit("open");
    await this.receive({
      type: "auth_challenge", version: 2, nonce: SERVER_NONCE, pairing_available: true
    });
    await this.authentication;
  }

  async receive(message: { type: string; state?: object | null; [key: string]: unknown }) {
    if (message.type === "state" && message.state) {
      const state = message.state as {
        session_id?: string;
        entities?: Array<{ id: string; type: string; name: string; parent_id: string; index: number }>;
        tracks?: Array<{ index: number; name: string; devices: string[] }>;
        selected_track?: string | null;
        selected_device?: string | null;
        selected_track_id?: string | null;
        selected_device_id?: string | null;
        visible_track_ids?: string[];
      };
      const entities = state.entities ?? state.tracks?.flatMap((track) => [
        { id: `track-${track.index}`, type: "track", name: track.name, parent_id: "session", index: track.index },
        ...track.devices.map((name, index) => ({
          id: `device-${track.index}-${index}`, type: "device", name, parent_id: `track-${track.index}`, index,
        })),
      ]) ?? [];
      message = {
        ...message,
        state: {
          session_id: "session",
          selected_track_id: entities.find((entity) => entity.type === "track" && entity.name === state.selected_track)?.id ?? null,
          selected_device_id: entities.find((entity) => entity.type === "device" && entity.name === state.selected_device)?.id ?? null,
          visible_track_ids: entities.filter((entity) => entity.type === "track").map((entity) => entity.id),
          ...state,
          entities,
        },
      };
    }
    const data = JSON.stringify(message);
    await this.onmessage?.({ data });
    this.emit("message", data);
  }

  receiveRaw(data: string) {
    this.onmessage?.({ data });
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code: 1000, reason: "closed" });
    this.emit("close");
  }

  private emit(type: string, data?: string) {
    for (const listener of this.listeners[type] ?? []) listener({ data });
  }
}

let storedCredential: DeviceCredential | undefined;

/** Marks this browser as already paired, so the next mount connects on load. */
export async function rememberPairedDevice() {
  storedCredential = await createDeviceCredential();
}

/** Clears accumulated mock state between tests; call from each file's own `beforeEach`. */
export function resetAppControllerMocks() {
  storedCredential = undefined;
  vi.spyOn(IndexedDbDeviceCredentialStore.prototype, "load").mockImplementation(async () => storedCredential);
  vi.spyOn(IndexedDbDeviceCredentialStore.prototype, "save").mockImplementation(async (value) => { storedCredential = value; });
  vi.spyOn(IndexedDbDeviceCredentialStore.prototype, "clear").mockImplementation(async () => { storedCredential = undefined; });
  const storage = window.localStorage;
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key: string, value: string) => {
    if (key === "mantra-fe-preferences") {
      const preferences = JSON.parse(value) as Record<string, unknown>;
      value = JSON.stringify({ pairingCode: PAIRING_CODE, ...preferences });
    }
    setItem(key, value);
  };
  storage.setItem("mantra-fe-preferences", "{}");
  MockWebSocket.instances = [];
  speech.final = undefined;
  speech.status = undefined;
  speech.error = undefined;
  speech.start.mockClear();
  speech.initialize.mockReset();
  speech.initialize.mockResolvedValue(undefined);
  speech.dispose.mockClear();
  whisper.status = undefined;
  whisper.initialize.mockClear();
  whisper.dispose.mockClear();
  wake.instances = [];
  tts.speak.mockClear();
  tts.cancel.mockClear();
  tts.supported = true;
}
