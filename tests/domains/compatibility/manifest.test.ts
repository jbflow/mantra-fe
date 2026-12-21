import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import manifest from "@/domains/compatibility/compatibility.json";
import { evaluateRemoteScript } from "@/domains/compatibility/remoteScriptVersion";

const readFile = (relativePath: string) => readFileSync(new URL(relativePath, import.meta.url));

const packageJson = JSON.parse(readFile("../../../package.json").toString());
const packageLock = JSON.parse(readFile("../../../package-lock.json").toString());

/** Extracts the tag from a git dependency spec such as `github:owner/repo#v1.2.3`. */
const tagOf = (spec: string) => spec.slice(spec.lastIndexOf("#") + 1).replace(/^v/, "");

describe("compatibility manifest", () => {
  it("matches the engine pin in package.json and the lockfile", () => {
    expect(tagOf(packageJson.dependencies["mantra-engine"])).toBe(manifest.engine);
    expect(packageLock.packages["node_modules/mantra-engine"].version).toBe(manifest.engine);
  });

  it("matches the MIP pin in package.json and the lockfile", () => {
    expect(tagOf(packageJson.dependencies["musical-intent-protocol"])).toBe(manifest.musicalIntentProtocol);
    expect(packageLock.packages["node_modules/musical-intent-protocol"].version).toBe(manifest.musicalIntentProtocol);
  });

  it("pins a Remote Script package that the frontend's own supported range accepts", () => {
    const { package: pkg, protocolVersion } = manifest.remoteScript;
    expect(evaluateRemoteScript({ scriptVersion: pkg.version, protocolVersion })).toBe("compatible");
    expect(pkg.sha256).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("ships the pinned Remote Script package with the matching SHA-256", () => {
    const { url, sha256 } = manifest.remoteScript.package;
    const bytes = readFile(`../../../public${url}`);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
  });
});
