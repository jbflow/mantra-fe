import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DawSocket } from "@/domains/websocket/DawSocket";

const TOKEN = "test-pairing-token";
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

globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

const proof = async (role: string, clientNonce: string, token = TOKEN) => {
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return hex(await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${role}:${SERVER_NONCE}:${clientNonce}`)
  ));
};

const authenticate = async (socket: MockWebSocket) => {
  socket.$open();
  await socket.$msg({ type: "auth_challenge", version: 1, nonce: SERVER_NONCE });
  await vi.waitFor(() => expect(socket.send).toHaveBeenCalledOnce());
  const response = JSON.parse(String(socket.send.mock.calls[0][0])) as {
    nonce: string;
    proof: string;
  };
  expect(response.proof).toBe(await proof("client", response.nonce));
  await socket.$msg({
    type: "auth_ok",
    version: 1,
    proof: await proof("server", response.nonce),
  });
  return response;
};

describe("DawSocket authentication", () => {
  let socket: DawSocket;
  let wsMock: MockWebSocket;

  beforeEach(() => {
    MockWebSocket.instances.length = 0;
    socket = new DawSocket("ws://127.0.0.1", 39031, 39038, 10_000, TOKEN);
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances[0]!;
  });

  afterEach(() => {
    socket.disconnect();
    vi.useRealTimers();
  });

  it("does not trust or resolve a connection before mutual authentication", async () => {
    const connected = vi.fn();
    socket.on("connected", connected);
    const pending = socket.connect();
    wsMock.$open();
    expect(connected).not.toHaveBeenCalled();
    expect(socket.isOpen()).toBe(false);
    await authenticate(wsMock);
    await pending;
    expect(connected).toHaveBeenCalledOnce();
    expect(socket.isOpen()).toBe(true);
  });

  it("forwards application JSON only after authentication", async () => {
    const received = vi.fn();
    socket.on("message", received);
    wsMock.$open();
    await wsMock.$msg({ type: "state", state: null });
    expect(received).not.toHaveBeenCalled();
    expect(wsMock.close).toHaveBeenCalled();
  });

  it("rejects an impersonating server with an invalid proof", async () => {
    const connected = vi.fn();
    socket.on("connected", connected);
    wsMock.$open();
    await wsMock.$msg({ type: "auth_challenge", version: 1, nonce: SERVER_NONCE });
    await vi.waitFor(() => expect(wsMock.send).toHaveBeenCalledOnce());
    await wsMock.$msg({ type: "auth_ok", version: 1, proof: "22".repeat(32) });
    expect(connected).not.toHaveBeenCalled();
    expect(socket.isOpen()).toBe(false);
    expect(wsMock.close).toHaveBeenCalledWith(1008, "Authentication failed");
  });

  it("rejects a missing pairing token without sending credentials", async () => {
    socket.disconnect();
    socket = new DawSocket("ws://127.0.0.1");
    void socket.connect().catch(() => undefined);
    wsMock = MockWebSocket.instances.at(-1)!;
    wsMock.$open();
    await wsMock.$msg({ type: "auth_challenge", version: 1, nonce: SERVER_NONCE });
    expect(wsMock.send).not.toHaveBeenCalled();
    expect(wsMock.close).toHaveBeenCalled();
  });

  it("times out authentication and rotates ports safely", async () => {
    vi.useFakeTimers();
    const firstUrl = wsMock.url;
    wsMock.$open();
    vi.advanceTimersByTime(5_000);
    expect(wsMock.close).toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(MockWebSocket.instances.at(-1)?.url).not.toBe(firstUrl);
  });

  it("sends protocol JSON after authentication and retains reconnect behavior", async () => {
    vi.useFakeTimers();
    await authenticate(wsMock);
    socket.send({ type: "ping" });
    expect(wsMock.send).toHaveBeenLastCalledWith(JSON.stringify({ type: "ping" }));
    wsMock.$close();
    vi.advanceTimersByTime(10_000);
    const next = MockWebSocket.instances[1]!;
    expect(next.url).not.toBe(wsMock.url);
    await authenticate(next);
    expect(socket.isOpen()).toBe(true);
  });
});
