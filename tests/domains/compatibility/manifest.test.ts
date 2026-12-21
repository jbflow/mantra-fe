import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import manifest from "@/domains/compatibility/compatibility.json";

const readJson = (relativePath: string) =>
  JSON.parse(readFileSync(new URL(relativePath, import.meta.url), "utf8"));

const packageJson = readJson("../../../package.json");
const packageLock = readJson("../../../package-lock.json");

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
});
