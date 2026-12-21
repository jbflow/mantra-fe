import { unzipSync } from "fflate";
import manifest from "@/domains/compatibility/compatibility.json";
import { compareVersions, evaluateRemoteScript, parseVersion } from "@/domains/compatibility/remoteScriptVersion";

/** Folder inside Ableton's Remote Scripts directory that Live loads as the control surface. */
export const SCRIPT_FOLDER = "Mantra";
/** Temporary folders live beside `Mantra` and are removed once the install finishes. */
const STAGING_FOLDER = "_mantra_staging";
const BACKUP_FOLDER = "_mantra_backup";
const VERSION_FILE = "version.py";

export type ScriptPackage = typeof manifest.remoteScript.package;

type WindowWithDirectoryPicker = Window & {
  showDirectoryPicker?: (options?: { id?: string; mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
};

/** TypeScript 5.8's DOM typings omit the async iterator on directory handles; Chromium provides it. */
type DirectoryWithEntries = {
  entries(): AsyncIterable<[string, FileSystemDirectoryHandle | FileSystemFileHandle]>;
};

/** Whether this browser can write into a folder the user picks (Chromium's File System Access API). */
export const canPickFolder = () =>
  typeof window !== "undefined" && typeof (window as WindowWithDirectoryPicker).showDirectoryPicker === "function";

/** Must be called directly from a user gesture handler. */
export const pickRemoteScriptsFolder = (): Promise<FileSystemDirectoryHandle> => {
  const picker = (window as WindowWithDirectoryPicker).showDirectoryPicker;
  if (!picker) throw new Error("This browser cannot write to a folder directly");
  return picker({ id: "mantra-remote-scripts", mode: "readwrite" });
};

const isNotFound = (error: unknown) => error instanceof DOMException && error.name === "NotFoundError";

const sha256Hex = async (bytes: ArrayBuffer) => {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

/** Downloads the package and refuses it unless its SHA-256 matches the value pinned in the frontend release. */
export const downloadPackage = async (pkg: ScriptPackage): Promise<Uint8Array> => {
  const response = await fetch(pkg.url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Could not download the Remote Script (HTTP ${response.status})`);
  const bytes = await response.arrayBuffer();
  if ((await sha256Hex(bytes)) !== pkg.sha256) {
    throw new Error("The downloaded Remote Script failed its SHA-256 check, so nothing was installed");
  }
  return new Uint8Array(bytes);
};

/** Reads `__version__` from a `version.py` file. */
export const parseScriptVersion = (source: string): string | undefined =>
  /__version__\s*=\s*['"]([^'"]+)['"]/u.exec(source)?.[1];

/**
 * Extracts the package into a map keyed by path relative to `Mantra/`.
 * Rejects anything outside that folder and any package whose version.py does not match the manifest.
 */
export const unpackPackage = (bytes: Uint8Array, pkg: ScriptPackage): Map<string, Uint8Array> => {
  const files = new Map<string, Uint8Array>();
  for (const [path, data] of Object.entries(unzipSync(bytes))) {
    if (path.endsWith("/")) continue;
    const segments = path.split("/");
    const unsafe = segments.some((segment) => segment === "" || segment === "." || segment === "..")
      || path.includes("\\");
    if (unsafe || segments[0] !== SCRIPT_FOLDER || segments.length < 2) {
      throw new Error(`Unexpected entry in the Remote Script package: ${path}`);
    }
    files.set(segments.slice(1).join("/"), data);
  }
  const packaged = files.get(VERSION_FILE);
  const version = packaged && parseScriptVersion(new TextDecoder().decode(packaged));
  if (version !== pkg.version) {
    throw new Error(`The Remote Script package reports version ${version ?? "none"}, expected ${pkg.version}`);
  }
  return files;
};

const getDirectory = async (
  root: FileSystemDirectoryHandle,
  path: string[],
  create: boolean
): Promise<FileSystemDirectoryHandle> => {
  let directory = root;
  for (const name of path) directory = await directory.getDirectoryHandle(name, { create });
  return directory;
};

const findDirectory = async (root: FileSystemDirectoryHandle, name: string) => {
  try {
    return await root.getDirectoryHandle(name);
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
};

const removeTree = async (root: FileSystemDirectoryHandle, name: string) => {
  try {
    await root.removeEntry(name, { recursive: true });
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
};

const writeFile = async (directory: FileSystemDirectoryHandle, name: string, data: Uint8Array) => {
  const handle = await directory.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(data as Uint8Array<ArrayBuffer>);
  await writable.close();
};

const copyTree = async (source: FileSystemDirectoryHandle, target: FileSystemDirectoryHandle) => {
  for await (const [name, handle] of (source as unknown as DirectoryWithEntries).entries()) {
    if (handle.kind === "directory") {
      await copyTree(handle, await target.getDirectoryHandle(name, { create: true }));
    } else {
      const file = await handle.getFile();
      await writeFile(target, name, new Uint8Array(await file.arrayBuffer()));
    }
  }
};

const readText = async (directory: FileSystemDirectoryHandle, name: string) => {
  try {
    const file = await (await directory.getFileHandle(name)).getFile();
    return await file.text();
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
};

/** Version of the `Mantra` folder in a Remote Scripts directory: `null` when absent, `undefined` when unreadable. */
export const readInstalledVersion = async (root: FileSystemDirectoryHandle): Promise<string | null | undefined> => {
  const folder = await findDirectory(root, SCRIPT_FOLDER);
  if (!folder) return null;
  const source = await readText(folder, VERSION_FILE);
  return source === undefined ? undefined : parseScriptVersion(source);
};

/** Refuses to install over a newer script or a package outside the supported range. */
const assertCanInstall = (installed: string | null | undefined, pkg: ScriptPackage) => {
  const packaged = parseVersion(pkg.version);
  if (!packaged || evaluateRemoteScript({ scriptVersion: pkg.version, protocolVersion: manifest.remoteScript.protocolVersion }) !== "compatible") {
    throw new Error(`Remote Script ${pkg.version} is outside the range this frontend supports`);
  }
  const installedVersion = installed && parseVersion(installed);
  if (installedVersion && compareVersions(installedVersion, packaged) > 0) {
    throw new Error(`Live already has Mantra ${installed}, which is newer than ${pkg.version}. Downgrades are refused.`);
  }
};

/**
 * Installs the package into `Mantra` inside the chosen Remote Scripts folder.
 * The package is written to a staging folder and checked first. The current `Mantra` folder is copied to a
 * backup, replaced, and restored from that backup if the replacement fails.
 */
export const installRemoteScript = async (
  root: FileSystemDirectoryHandle,
  pkg: ScriptPackage,
  files: Map<string, Uint8Array>
): Promise<void> => {
  assertCanInstall(await readInstalledVersion(root), pkg);

  await removeTree(root, STAGING_FOLDER);
  await removeTree(root, BACKUP_FOLDER);
  try {
    const staged = await getDirectory(root, [STAGING_FOLDER, SCRIPT_FOLDER], true);
    for (const [path, data] of files) {
      const segments = path.split("/");
      const name = segments.pop() as string;
      await writeFile(await getDirectory(staged, segments, true), name, data);
    }
    const stagedVersion = parseScriptVersion((await readText(staged, VERSION_FILE)) ?? "");
    if (stagedVersion !== pkg.version) {
      throw new Error("The staged Remote Script did not verify, so nothing was installed");
    }

    const existing = await findDirectory(root, SCRIPT_FOLDER);
    if (existing) await copyTree(existing, await getDirectory(root, [BACKUP_FOLDER, SCRIPT_FOLDER], true));
    try {
      await removeTree(root, SCRIPT_FOLDER);
      await copyTree(staged, await root.getDirectoryHandle(SCRIPT_FOLDER, { create: true }));
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      try {
        await removeTree(root, SCRIPT_FOLDER);
        const backup = await findDirectory(root, BACKUP_FOLDER);
        if (existing && backup) {
          await copyTree(
            await getDirectory(backup, [SCRIPT_FOLDER], false),
            await root.getDirectoryHandle(SCRIPT_FOLDER, { create: true })
          );
        }
        await removeTree(root, BACKUP_FOLDER);
      } catch {
        throw new Error(`Installing Remote Script ${pkg.version} failed and the previous version could not be restored. A copy is kept in ${BACKUP_FOLDER}.`);
      }
      throw new Error(`Installing Remote Script ${pkg.version} failed and the previous version was restored: ${reason}`);
    }
    await removeTree(root, BACKUP_FOLDER);
  } finally {
    await removeTree(root, STAGING_FOLDER);
  }
};
