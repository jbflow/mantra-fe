import manifest from "./compatibility.json";

/** Versions the Remote Script reports in its authentication challenge. */
export type ScriptInfo = { scriptVersion?: string; protocolVersion?: number };

/**
 * `unknown`: no challenge seen yet, so Live has not reported a version.
 * `outdated`: the script is below the supported range or predates version reporting.
 * `compatible`: the script is inside the supported range and speaks the expected protocol.
 * `incompatible`: the script is newer than the range, has an unreadable version, or speaks another protocol.
 */
export type RemoteScriptState = "unknown" | "outdated" | "compatible" | "incompatible";

type Version = readonly [number, number, number];

export const parseVersion = (value: string): Version | undefined => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(value.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
};

export const compareVersions = (a: Version, b: Version): number => {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
};

/** Supports the comparator form the manifest uses, for example `>=0.4.0 <0.5.0`. */
const satisfiesRange = (version: Version, range: string): boolean =>
  range.trim().split(/\s+/u).every((comparator) => {
    const match = /^(>=|<=|>|<|=)(.+)$/u.exec(comparator);
    const bound = match && parseVersion(match[2]);
    if (!match || !bound) throw new Error(`Unsupported version range: ${range}`);
    const order = compareVersions(version, bound);
    switch (match[1]) {
      case ">=": return order >= 0;
      case "<=": return order <= 0;
      case ">": return order > 0;
      case "<": return order < 0;
      default: return order === 0;
    }
  });

const isBelowRange = (version: Version, range: string): boolean => {
  const minimum = parseVersion(range.trim().split(/\s+/u)[0].replace(/^>=/u, ""));
  return minimum !== undefined && compareVersions(version, minimum) < 0;
};

/** Classifies what the connected Remote Script reported against the manifest's supported range. */
export const evaluateRemoteScript = (
  info: ScriptInfo | null,
  { range, protocolVersion }: Pick<typeof manifest.remoteScript, "range" | "protocolVersion"> = manifest.remoteScript
): RemoteScriptState => {
  if (info === null) return "unknown";
  if (info.scriptVersion === undefined) return "outdated";
  const version = parseVersion(info.scriptVersion);
  if (!version) return "incompatible";
  if (info.protocolVersion !== undefined && info.protocolVersion !== protocolVersion) return "incompatible";
  if (satisfiesRange(version, range)) return "compatible";
  return isBelowRange(version, range) ? "outdated" : "incompatible";
};

/**
 * True when the script reports a version at or above the range's exclusive upper bound. Installing the pinned
 * version over such a script would be a downgrade, which the installer refuses.
 */
export const isNewerThanRange = (
  info: ScriptInfo | null,
  { range }: Pick<typeof manifest.remoteScript, "range"> = manifest.remoteScript
): boolean => {
  const version = info?.scriptVersion === undefined ? undefined : parseVersion(info.scriptVersion);
  const upperBound = range.trim().split(/\s+/u).map((comparator) => /^<(\d.*)$/u.exec(comparator)?.[1]).find(Boolean);
  const bound = upperBound === undefined ? undefined : parseVersion(upperBound);
  return version !== undefined && bound !== undefined && compareVersions(version, bound) >= 0;
};
