import { describe, expect, it } from "vitest";
import { evaluateRemoteScript } from "@/domains/compatibility/remoteScriptVersion";

const supported = { range: ">=0.4.0 <0.5.0", protocolVersion: 2 };

describe("evaluateRemoteScript", () => {
  it("is unknown until Live reports the script", () => {
    expect(evaluateRemoteScript(null, supported)).toBe("unknown");
  });

  it("treats scripts that predate version reporting as outdated", () => {
    expect(evaluateRemoteScript({}, supported)).toBe("outdated");
  });

  it("accepts versions inside the supported range, including its lower bound", () => {
    expect(evaluateRemoteScript({ scriptVersion: "0.4.0", protocolVersion: 2 }, supported)).toBe("compatible");
    expect(evaluateRemoteScript({ scriptVersion: "0.4.9", protocolVersion: 2 }, supported)).toBe("compatible");
  });

  it("marks versions below the range as outdated and above it as incompatible", () => {
    expect(evaluateRemoteScript({ scriptVersion: "0.3.9" }, supported)).toBe("outdated");
    expect(evaluateRemoteScript({ scriptVersion: "0.5.0" }, supported)).toBe("incompatible");
  });

  it("compares version parts numerically, so 0.10.0 is not treated as older than 0.4.0", () => {
    expect(evaluateRemoteScript({ scriptVersion: "0.10.0" }, supported)).toBe("incompatible");
  });

  it("flags unparseable versions and protocol mismatches as incompatible", () => {
    expect(evaluateRemoteScript({ scriptVersion: "not-a-version" }, supported)).toBe("incompatible");
    expect(evaluateRemoteScript({ scriptVersion: "0.4.0", protocolVersion: 3 }, supported)).toBe("incompatible");
  });
});
