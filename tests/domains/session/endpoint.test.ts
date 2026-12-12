import { describe, expect, it } from "vitest";
import { parseEngineEndpoint } from "@/domains/session/endpoint";

describe("parseEngineEndpoint", () => {
  it("rotates across the default port range", () => {
    expect(parseEngineEndpoint("ws://localhost:39031")).toEqual({ baseUrl: "ws://localhost", startPort: 39031, endPort: 39038 });
    expect(parseEngineEndpoint("wss://example.com")).toEqual({ baseUrl: "wss://example.com", startPort: 39031, endPort: 39038 });
  });

  it("pins a custom port", () => {
    expect(parseEngineEndpoint("ws://10.0.0.2:4000")).toEqual({ baseUrl: "ws://10.0.0.2", startPort: 4000, endPort: 4000 });
  });

  it("rejects non-websocket and malformed URLs", () => {
    expect(() => parseEngineEndpoint("http://localhost:39031")).toThrow("Use a ws:// or wss:// URL.");
    expect(() => parseEngineEndpoint("not a url")).toThrow();
  });
});
