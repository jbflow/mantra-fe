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

/** A SemVer identifier as defined by SemVer 2.0.0, so numeric identifiers never have leading zeros. */
const PRERELEASE_IDENTIFIER = String.raw`(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)`;
const VERSION_PATTERN = new RegExp(
  String.raw`^(\d+)\.(\d+)\.(\d+)(?:-(${PRERELEASE_IDENTIFIER}(?:\.${PRERELEASE_IDENTIFIER})*))?$`,
  "u"
);

export type Version = {
  core: readonly [number, number, number];
  /** Empty for a release. A prerelease such as `0.5.0-beta.2` has identifiers `["beta", "2"]`. */
  prerelease: readonly string[];
};

/** Accepts `x.y.z` and `x.y.z-<prerelease>`, for example `0.5.0-beta` or `0.5.0-beta.2`. */
export const parseVersion = (value: string): Version | undefined => {
  const match = VERSION_PATTERN.exec(value.trim());
  if (!match) return undefined;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split(".") : []
  };
};

const compareCore = (a: Version, b: Version): number => {
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index] - b.core[index];
  }
  return 0;
};

/** SemVer 2.0.0 precedence: numeric identifiers compare numerically and rank below alphanumeric ones. */
const comparePrereleaseIdentifier = (a: string, b: string): number => {
  const aNumeric = /^\d+$/u.test(a);
  const bNumeric = /^\d+$/u.test(b);
  if (aNumeric && bNumeric) return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
  if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

/** A prerelease sorts below the release with the same x.y.z, so `0.5.0-beta` is older than `0.5.0`. */
export const compareVersions = (a: Version, b: Version): number => {
  const core = compareCore(a, b);
  if (core !== 0) return core;
  if (a.prerelease.length === 0) return b.prerelease.length === 0 ? 0 : 1;
  if (b.prerelease.length === 0) return -1;
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const left = a.prerelease[index];
    const right = b.prerelease[index];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const order = comparePrereleaseIdentifier(left, right);
    if (order !== 0) return order;
  }
  return 0;
};

const sameCore = (a: Version, b: Version): boolean => compareCore(a, b) === 0;

/**
 * Supports the comparator form the manifest uses, for example `>=0.4.0 <0.5.0` or `>=0.5.0-beta <0.6.0`.
 * As in npm, a prerelease only satisfies a range that names a prerelease of the same x.y.z. Without this,
 * `0.6.0-beta` would fall under `<0.6.0`.
 */
const satisfiesRange = (version: Version, range: string): boolean => {
  const comparators = range.trim().split(/\s+/u).map((comparator) => {
    const match = /^(>=|<=|>|<|=)(.+)$/u.exec(comparator);
    const bound = match && parseVersion(match[2]);
    if (!match || !bound) throw new Error(`Unsupported version range: ${range}`);
    return { operator: match[1], bound };
  });
  if (version.prerelease.length > 0 && !comparators.some(({ bound }) => bound.prerelease.length > 0 && sameCore(bound, version))) {
    return false;
  }
  return comparators.every(({ operator, bound }) => {
    const order = compareVersions(version, bound);
    switch (operator) {
      case ">=": return order >= 0;
      case "<=": return order <= 0;
      case ">": return order > 0;
      case "<": return order < 0;
      default: return order === 0;
    }
  });
};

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
 * version over such a script would be a downgrade, which the installer refuses. Only x.y.z is compared, so a
 * prerelease of the bound (`0.6.0-beta` for `<0.6.0`) also counts as newer and is not offered as an install.
 */
export const isNewerThanRange = (
  info: ScriptInfo | null,
  { range }: Pick<typeof manifest.remoteScript, "range"> = manifest.remoteScript
): boolean => {
  const version = info?.scriptVersion === undefined ? undefined : parseVersion(info.scriptVersion);
  const upperBound = range.trim().split(/\s+/u).map((comparator) => /^<(\d.*)$/u.exec(comparator)?.[1]).find(Boolean);
  const bound = upperBound === undefined ? undefined : parseVersion(upperBound);
  return version !== undefined && bound !== undefined && compareCore(version, bound) >= 0;
};
