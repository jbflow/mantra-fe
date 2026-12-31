import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceCredential } from "@/domains/websocket/DeviceCredentials";
import type { DeviceCredential, DeviceCredentialStore } from "@/domains/websocket/DeviceCredentials";
import { DawSocket, liveEndpointFor } from "@/domains/websocket/DawSocket";

const SERVER_NONCE = "11".repeat(32);

type MockWebSocketEventData = Record<string, unknown>;

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  static OPEN = 1;
  static CLOSED = 3;

  readyState = 0;
  onopen: () => void = () => {};
  onmessage: (e: { data: string }) => Promise<void> | void = () => {};
  onclose: (e: { code: number; reason: string }) => void = () => {};
  onerror: () => void = () => {};

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }

  send = vi.fn();
  close = vi.fn((code = 1000, reason = "closed") => this.$close(code, reason));

  $open() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen();
  }

  async $msg(message: MockWebSocketEventData) {
    await this.onmessage({ data: JSON.stringify(message) });
  }

  $close(code = 1000, reason = "bye") {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose({ code, reason });
  }
}

class MemoryCredentialStore implements DeviceCredentialStore {
  credential?: DeviceCredential;
  load = vi.fn(async () => this.credential);
  save = vi.fn(async (credential: DeviceCredential) => { this.credential = credential; });
  clear = vi.fn(async () => { this.credential = undefined; });
}

globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

const sent = (socket: MockWebSocket, index = 0) =>
  JSON.parse(String(socket.send.mock.calls[index]?.[0])) as Record<string, unknown>;

const begin = async (socket: MockWebSocket) => {
  socket.$open();
  await socket.$msg({
    type: "auth_challenge",
    version: 2,
    nonce: SERVER_NONCE,
    pairing_available: true
  });
  if (sent(socket, socket.send.mock.calls.length - 1).type === "pairing_start") {
    await socket.$msg({
      type: "pairing_required",
      version: 2,
      expires_in: 30
    });
  }
};

const approve = async (socket: MockWebSocket) => {
  await socket.$msg({ type: "auth_ok", version: 2 });
};

/** Refuses each attempt in turn, advancing timers as the real sweep would (retryMs only between sweeps). */
const refuseAttempts = (count: number) => {
  for (let attempt = 0; attempt < count; attempt++) {
    MockWebSocket.instances.at(-1)!.$close(1006, "connection refused");
    vi.advanceTimersByTime(attempt % 8 === 7 ? 1_000 : 1);
  }
};

describe("DawSocket device authentication", () => {
  let socket: DawSocket;
  let wsMock: MockWebSocket;
  let store: MemoryCredentialStore;

  beforeEach(() => {
    MockWebSocket.instances.length = 0;
    store = new MemoryCredentialStore();
  });

  afterEach(() => {
    socket?.disconnect();
    vi.useRealTimers();
  });

  it("pairs once with the six-digit Live code before forwarding commands", async () => {
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "042713", false, store);
    const pending = socket.connect();
    wsMock = MockWebSocket.instances[0]!;
    const connected = vi.fn();
    socket.on("connected", connected);

    await begin(wsMock);
    expect(sent(wsMock, 1)).toMatchObject({
      type: "pair_request",
      version: 2,
      code: "042713",
      remember: false
    });
    expect(socket.isOpen()).toBe(false);
    await approve(wsMock);
    await pending;
    expect(connected).toHaveBeenCalledOnce();
    expect(socket.isOpen()).toBe(true);
    socket.send({ type: "ping" });
    expect(sent(wsMock, 2)).toEqual({ type: "ping" });
  });

  it("reports the Remote Script version and protocol from the auth challenge", async () => {
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "042713", false, store);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    const scriptInfo = vi.fn();
    socket.on("scriptInfo", scriptInfo);

    wsMock.$open();
    await wsMock.$msg({
      type: "auth_challenge",
      version: 2,
      nonce: SERVER_NONCE,
      script_version: "0.4.0",
      protocol_version: 2,
      pairing_available: true
    });
    expect(scriptInfo).toHaveBeenCalledWith({ scriptVersion: "0.4.0", protocolVersion: 2 });
  });

  it("stores a non-extractable private key only after remembered pairing succeeds", async () => {
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "812045", true, store);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    const request = sent(wsMock, 1);
    expect(request).toMatchObject({ type: "pair_request", remember: true });
    expect(request.public_key).toMatchObject({ kty: "EC", crv: "P-256" });
    expect(store.save).not.toHaveBeenCalled();

    await approve(wsMock);
    expect(store.save).toHaveBeenCalledOnce();
    expect(store.credential?.deviceId).toBe(request.device_id);
    expect(store.credential?.keyPair.privateKey.extractable).toBe(false);
  });

  it("accepts a code entered after Live requests pairing", async () => {
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "", true, store);
    const pending = socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    expect(sent(wsMock)).toMatchObject({ type: "pairing_start" });
    expect(wsMock.send).toHaveBeenCalledOnce();

    void socket.connect("726105");
    await vi.waitFor(() => expect(wsMock.send).toHaveBeenCalledTimes(2));
    expect(sent(wsMock, 1)).toMatchObject({
      type: "pair_request",
      code: "726105",
      remember: true
    });
    await approve(wsMock);
    await pending;
    expect(store.credential?.deviceId).toBe(sent(wsMock, 1).device_id);
  });

  it("proves possession of a remembered device key without sending the pairing code", async () => {
    store.credential = await createDeviceCredential();
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "", true, store);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    const request = sent(wsMock);
    expect(request).toMatchObject({
      type: "device_auth",
      version: 2,
      device_id: store.credential.deviceId
    });
    expect(request.code).toBeUndefined();
    const verified = await globalThis.crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      store.credential.keyPair.publicKey,
      fromBase64Url(String(request.signature)),
      new TextEncoder().encode(`mantra-auth-v2:${SERVER_NONCE}`)
    );
    expect(verified).toBe(true);
    await approve(wsMock);
    expect(socket.isOpen()).toBe(true);
  });

  it("clears a revoked or corrupt remembered identity and requires pairing again", async () => {
    store.credential = await createDeviceCredential();
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "", true, store);
    const failure = socket.connect().catch((error: Error) => error);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    await wsMock.$msg({ type: "auth_error", version: 2, code: "unknown_device" });
    expect(store.clear).toHaveBeenCalledOnce();
    expect(await failure).toBeInstanceOf(Error);
    expect(wsMock.close).toHaveBeenCalledWith(1008, "Authentication failed");
  });

  it("reconnects a remembered device on the same port after a dropped connection", async () => {
    store.credential = await createDeviceCredential();
    socket = new DawSocket("ws://localhost", 39031, 39038, 1_000, "", true, store);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    await approve(wsMock);
    vi.useFakeTimers();
    wsMock.$close(1006, "connection lost");
    vi.advanceTimersByTime(1_000);
    const retry = MockWebSocket.instances[1]!;
    expect(retry.url).toBe(wsMock.url);
    await begin(retry);
    expect(sent(retry)).toMatchObject({ type: "device_auth", device_id: store.credential.deviceId });
    await approve(retry);
    expect(socket.isOpen()).toBe(true);
  });

  it("gives a dropped connection three full sweeps of each port, starting on the same port", async () => {
    store.credential = await createDeviceCredential();
    socket = new DawSocket("ws://localhost", 39031, 39038, 1_000, "", true, store);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    await approve(wsMock);
    vi.useFakeTimers();
    wsMock.$close(1006, "connection lost");
    for (let attempt = 0; attempt < 24; attempt++) {
      vi.advanceTimersByTime(1_000);
      MockWebSocket.instances.at(-1)!.$close(1006, "connection refused");
    }
    vi.advanceTimersByTime(60_000);
    const retries = MockWebSocket.instances.slice(1).map((instance) => instance.url);
    const ports = Array.from({ length: 8 }, (_, index) => `ws://localhost:${39031 + index}`);
    expect(retries).toEqual([...ports, ...ports, ...ports]);
  });

  it("keeps the initial connection pending while searching the localhost ports", async () => {
    vi.useFakeTimers();
    socket = new DawSocket("ws://localhost", 39031, 39038, 1_000, "123456", false, store);
    const connected = vi.fn();
    const failed = vi.fn();
    const pending = socket.connect().then(connected, failed);
    wsMock = MockWebSocket.instances[0]!;
    wsMock.onerror();
    wsMock.$close(1006, "connection refused");
    await Promise.resolve();
    expect(connected).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    const retry = MockWebSocket.instances[1]!;
    expect(retry.url).toBe("ws://localhost:39032");
    await begin(retry);
    await approve(retry);
    await pending;
    expect(connected).toHaveBeenCalledOnce();
    expect(failed).not.toHaveBeenCalled();
  });

  it("tries each port in a sweep back to back, pausing only between sweeps, then stops", async () => {
    vi.useFakeTimers();
    socket = new DawSocket("ws://localhost", 39031, 39038, 1_000, "123456", false, store);
    const outcome = socket.connect().then(() => undefined, (error: Error) => error);
    for (let attempt = 0; attempt < 24; attempt++) {
      MockWebSocket.instances.at(-1)!.$close(1006, "connection refused");
      // Only the pause after each sweep is retryMs; the ports within a sweep are tried back to back.
      vi.advanceTimersByTime(attempt % 8 === 7 ? 1_000 : 1);
      if (attempt === 6) expect(MockWebSocket.instances).toHaveLength(8);
    }
    expect(MockWebSocket.instances).toHaveLength(24);
    vi.advanceTimersByTime(60_000);
    expect(MockWebSocket.instances).toHaveLength(24);
    expect((await outcome)?.message).toContain("Could not reach Ableton Live");
  });

  it("tries the fallback host on every port once localhost is refused, then connects there", async () => {
    vi.useFakeTimers();
    socket = new DawSocket("ws://localhost", 39031, 39038, 1_000, "123456", false, store, "ws://musicmantra.local");
    const pending = socket.connect();
    refuseAttempts(8);
    expect(MockWebSocket.instances.slice(0, 8).every((instance) => instance.url.startsWith("ws://localhost:"))).toBe(true);
    wsMock = MockWebSocket.instances.at(-1)!;
    expect(wsMock.url).toBe("ws://musicmantra.local:39031");
    await begin(wsMock);
    await approve(wsMock);
    await pending;
    expect(socket.isOpen()).toBe(true);
  });

  it("reports one failure after both hosts are refused, and a new connect starts again on localhost", async () => {
    vi.useFakeTimers();
    socket = new DawSocket("ws://localhost", 39031, 39038, 1_000, "123456", false, store, "ws://musicmantra.local");
    const outcome = socket.connect().then(() => undefined, (error: Error) => error);
    refuseAttempts(32);
    expect((await outcome)?.message).toContain("Could not reach Ableton Live");
    expect(MockWebSocket.instances).toHaveLength(32);
    void socket.connect().catch(() => undefined);
    expect(MockWebSocket.instances.at(-1)!.url).toBe("ws://localhost:39031");
  });

  it("does not fall back to the LAN host after Live rejects the pairing code", async () => {
    vi.useFakeTimers();
    socket = new DawSocket("ws://localhost", 39031, 39038, 1_000, "123456", false, store, "ws://musicmantra.local");
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    await wsMock.$msg({ type: "auth_error", version: 2, code: "invalid_code" });
    vi.advanceTimersByTime(60_000);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it("does not repeatedly submit a rejected pairing code", async () => {
    vi.useFakeTimers();
    socket = new DawSocket("ws://localhost", 39031, 39038, 1_000, "123456", false, store);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    await wsMock.$msg({ type: "auth_error", version: 2, code: "invalid_code" });
    vi.advanceTimersByTime(10_000);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it("revokes the active server credential before clearing its local key", async () => {
    store.credential = await createDeviceCredential();
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "", true, store);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    await approve(wsMock);
    const deviceId = store.credential?.deviceId;
    wsMock.send.mockClear();

    const forgetting = socket.forgetDevice();
    await Promise.resolve();
    expect(sent(wsMock)).toMatchObject({
      type: "revoke_device",
      version: 2,
      device_id: deviceId
    });
    expect(store.clear).not.toHaveBeenCalled();
    await wsMock.$msg({ type: "device_revoked", version: 2, device_id: deviceId });
    await forgetting;
    expect(store.clear).toHaveBeenCalledOnce();
    expect(socket.isOpen()).toBe(false);
  });

  it("does not claim to revoke an offline remembered credential", async () => {
    store.credential = await createDeviceCredential();
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "", false, store);
    await expect(socket.forgetDevice()).rejects.toThrow("Connect to Ableton Live");
    expect(store.clear).not.toHaveBeenCalled();
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it("keeps the local key if revocation is not acknowledged", async () => {
    store.credential = await createDeviceCredential();
    socket = new DawSocket("ws://localhost", 39031, 39038, 1_000, "", true, store);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    await approve(wsMock);
    const forgetting = socket.forgetDevice();
    await Promise.resolve();
    wsMock.$close(1006, "connection lost");
    await expect(forgetting).rejects.toThrow("before device revocation was confirmed");
    expect(store.clear).not.toHaveBeenCalled();
  });

  it("waits for a pairing code instead of rejecting a first connection", async () => {
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "12x4", false, store);
    const pairingRequired = vi.fn();
    socket.on("pairingRequired", pairingRequired);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    expect(sent(wsMock)).toMatchObject({ type: "pairing_start", version: 2 });
    expect(wsMock.send).toHaveBeenCalledOnce();
    expect(wsMock.close).not.toHaveBeenCalled();
    expect(pairingRequired).toHaveBeenCalledWith({ expiresIn: 30 });
  });

  it("does not trust application messages before auth_ok", async () => {
    const received = vi.fn();
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "123456", false, store);
    socket.on("message", received);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    wsMock.$open();
    await wsMock.$msg({ type: "state", state: null });
    expect(received).not.toHaveBeenCalled();
    expect(wsMock.close).toHaveBeenCalled();
  });

  it("times out authentication and retries on the next configured port", async () => {
    vi.useFakeTimers();
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "123456", false, store);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
    const firstUrl = wsMock.url;
    wsMock.$open();
    vi.advanceTimersByTime(5_000);
    expect(wsMock.close).toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(MockWebSocket.instances.at(-1)?.url).not.toBe(firstUrl);
  });

  it("expires an unattended pairing attempt without saving a credential", async () => {
    vi.useFakeTimers();
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, "", true, store);
    const failure = socket.connect().catch((error: Error) => error);
    wsMock = MockWebSocket.instances[0]!;
    await begin(wsMock);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await failure).toEqual(expect.objectContaining({ message: expect.stringContaining("expired") }));
    expect(store.save).not.toHaveBeenCalled();
    expect(wsMock.close).toHaveBeenCalledWith(1008, "Authentication failed");
  });
});

const fromBase64Url = (value: string) => {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
};

describe("DawSocket endpoint selection", () => {
  let socket: DawSocket | undefined;
  let store: MemoryCredentialStore;

  beforeEach(() => {
    MockWebSocket.instances.length = 0;
    store = new MemoryCredentialStore();
    vi.useFakeTimers();
  });

  afterEach(() => {
    socket?.disconnect();
    socket = undefined;
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  const connectWith = (endpoint: ReturnType<typeof liveEndpointFor>) => {
    socket = new DawSocket(
      endpoint.baseUrl,
      endpoint.startPort,
      endpoint.endPort,
      1_000,
      "123456",
      false,
      store,
      endpoint.fallbackBaseUrl
    );
    return socket.connect().then(() => undefined, (error: Error) => error);
  };

  it("phone build connects over wss to the page's own host and only the Remote Script TLS port", async () => {
    const outcome = connectWith(liveEndpointFor("192.168.1.20", true));
    for (let attempt = 0; attempt < 3; attempt++) {
      MockWebSocket.instances.at(-1)!.$close(1006, "connection refused");
      vi.advanceTimersByTime(1_000);
    }
    expect((await outcome)?.message).toContain("Could not reach Ableton Live");
    expect(MockWebSocket.instances).toHaveLength(3);
    expect(MockWebSocket.instances.every((instance) => instance.url === "wss://192.168.1.20:39041")).toBe(true);
  });

  it("phone build endpoint is selected from the build flag", async () => {
    vi.stubEnv("NEXT_PUBLIC_MANTRA_PHONE", "1");
    vi.resetModules();
    const { liveEndpointFor: phoneEndpointFor } = await import("@/domains/websocket/DawSocket");
    expect(phoneEndpointFor("lan.example").baseUrl).toBe("wss://lan.example");
  });

  it("desktop build still checks localhost first and falls back to the LAN host, whatever the page host", () => {
    void connectWith(liveEndpointFor("192.168.1.20", false));
    expect(MockWebSocket.instances.at(-1)!.url).toBe("ws://localhost:39031");
    refuseAttempts(8);
    expect(MockWebSocket.instances.at(-1)!.url).toBe("ws://musicmantra.local:39031");
  });
});
