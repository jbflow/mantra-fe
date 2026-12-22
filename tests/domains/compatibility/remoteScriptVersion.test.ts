import { describe, expect, it } from "vitest";
import { compareVersions, evaluateRemoteScript, isNewerThanRange, parseVersion } from "@/domains/compatibility/remoteScriptVersion";

const supported = { range: ">=0.4.0 <0.5.0", protocolVersion: 2 };
const beta = { range: ">=0.5.0-beta <0.6.0", protocolVersion: 2 };

const compare = (a: string, b: string) => compareVersions(parseVersion(a)!, parseVersion(b)!);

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

  it("accepts prerelease versions such as 0.5.0-beta and 0.5.0-beta.2 inside a prerelease range", () => {
    expect(evaluateRemoteScript({ scriptVersion: "0.5.0-beta", protocolVersion: 2 }, beta)).toBe("compatible");
    expect(evaluateRemoteScript({ scriptVersion: "0.5.0-beta.2", protocolVersion: 2 }, beta)).toBe("compatible");
    expect(evaluateRemoteScript({ scriptVersion: "0.5.0", protocolVersion: 2 }, beta)).toBe("compatible");
  });

  it("marks prereleases below the range as outdated", () => {
    expect(evaluateRemoteScript({ scriptVersion: "0.5.0-alpha" }, beta)).toBe("outdated");
    expect(evaluateRemoteScript({ scriptVersion: "0.4.1" }, beta)).toBe("outdated");
  });

  it("does not let a prerelease of the upper bound satisfy the range", () => {
    expect(evaluateRemoteScript({ scriptVersion: "0.6.0-beta" }, beta)).toBe("incompatible");
    expect(evaluateRemoteScript({ scriptVersion: "0.6.0" }, beta)).toBe("incompatible");
  });

  it("treats a 0.5.0 prerelease as incompatible with the 0.4.x pin rather than outdated", () => {
    expect(evaluateRemoteScript({ scriptVersion: "0.5.0-beta" }, supported)).toBe("incompatible");
  });
});

describe("prerelease ordering", () => {
  it("sorts a prerelease below the release with the same x.y.z", () => {
    expect(compare("0.5.0-beta", "0.5.0")).toBeLessThan(0);
    expect(compare("0.5.0", "0.5.0-beta")).toBeGreaterThan(0);
  });

  it("compares dot-separated identifiers, numerically when both are numbers", () => {
    expect(compare("0.5.0-beta", "0.5.0-beta.2")).toBeLessThan(0);
    expect(compare("0.5.0-beta.2", "0.5.0-beta.11")).toBeLessThan(0);
    expect(compare("0.5.0-alpha.1", "0.5.0-alpha.beta")).toBeLessThan(0);
    expect(compare("0.5.0-alpha", "0.5.0-beta")).toBeLessThan(0);
    expect(compare("0.5.0-rc.1", "0.5.0-beta.11")).toBeGreaterThan(0);
  });

  it("rejects prerelease strings that are not SemVer identifiers", () => {
    expect(parseVersion("0.5.0-")).toBeUndefined();
    expect(parseVersion("0.5.0-01")).toBeUndefined();
    expect(parseVersion("0.5.0-beta..1")).toBeUndefined();
    expect(parseVersion("0.5")).toBeUndefined();
  });
});

describe("isNewerThanRange", () => {
  it("is true only for scripts at or above the exclusive upper bound", () => {
    expect(isNewerThanRange({ scriptVersion: "0.5.0" }, supported)).toBe(true);
    expect(isNewerThanRange({ scriptVersion: "0.10.0" }, supported)).toBe(true);
    expect(isNewerThanRange({ scriptVersion: "0.4.9" }, supported)).toBe(false);
  });

  it("is false for older, unreadable or other-protocol scripts, so they can be upgraded", () => {
    expect(isNewerThanRange({ scriptVersion: "0.3.9" }, supported)).toBe(false);
    expect(isNewerThanRange({ scriptVersion: "not-a-version" }, supported)).toBe(false);
    expect(isNewerThanRange({ scriptVersion: "0.4.0", protocolVersion: 3 }, supported)).toBe(false);
    expect(isNewerThanRange(null, supported)).toBe(false);
  });

  it("treats a prerelease of the upper bound as newer, so the pinned install is not offered as a downgrade", () => {
    expect(isNewerThanRange({ scriptVersion: "0.6.0-beta" }, { range: "<0.6.0" })).toBe(true);
  });
});
