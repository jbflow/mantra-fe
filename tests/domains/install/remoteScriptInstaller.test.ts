import { createHash } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadPackage,
  installRemoteScript,
  pickRemoteScriptsFolder,
  readInstalledVersion,
  unpackPackage
} from "@/domains/install/remoteScriptInstaller";
import type { ScriptPackage } from "@/domains/install/remoteScriptInstaller";

type Entry = FakeDirectory | FakeFile;

const notFound = () => new DOMException("missing", "NotFoundError");

/** In-memory stand-in for the File System Access file handles the installer uses. */
class FakeFile {
  readonly kind = "file" as const;
  constructor(readonly path: string, public data: Uint8Array) {}

  async getFile() {
    const data = this.data;
    return { text: async () => new TextDecoder().decode(data), arrayBuffer: async () => data.slice().buffer };
  }

  async createWritable() {
    return {
      write: async (bytes: Uint8Array) => {
        this.data = new Uint8Array(bytes);
      },
      close: async () => undefined
    };
  }
}

/** In-memory stand-in for the File System Access directory handles the installer uses. */
class FakeDirectory {
  readonly kind = "directory" as const;
  children = new Map<string, Entry>();
  constructor(readonly name: string, readonly path: string) {}

  private child(name: string, create: boolean, kind: "directory" | "file"): Entry {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== kind) throw new DOMException("wrong type", "TypeMismatchError");
      return existing;
    }
    if (!create) throw notFound();
    const path = this.path ? `${this.path}/${name}` : name;
    const entry = kind === "directory" ? new FakeDirectory(name, path) : new FakeFile(path, new Uint8Array());
    this.children.set(name, entry);
    return entry;
  }

  async getDirectoryHandle(name: string, options: { create?: boolean } = {}) {
    return this.child(name, options.create ?? false, "directory") as FakeDirectory;
  }

  async getFileHandle(name: string, options: { create?: boolean } = {}) {
    return this.child(name, options.create ?? false, "file") as FakeFile;
  }

  async removeEntry(name: string) {
    if (!this.children.delete(name)) throw notFound();
  }

  async *entries() {
    yield* this.children.entries();
  }
}

const createRemoteScriptsFolder = async (files: Record<string, string> = {}) => {
  const root = new FakeDirectory("Remote Scripts", "");
  for (const [path, text] of Object.entries(files)) {
    const segments = path.split("/");
    const name = segments.pop() as string;
    let directory = root;
    for (const segment of segments) directory = await directory.getDirectoryHandle(segment, { create: true });
    (await directory.getFileHandle(name, { create: true })).data = strToU8(text);
  }
  return root;
};

const filePaths = (directory: FakeDirectory): string[] =>
  [...directory.children.values()]
    .flatMap((entry) => (entry.kind === "file" ? [entry.path] : filePaths(entry)))
    .sort();

const readText = async (root: FakeDirectory, path: string) => {
  let directory: FakeDirectory = root;
  const segments = path.split("/");
  const name = segments.pop() as string;
  for (const segment of segments) directory = await directory.getDirectoryHandle(segment);
  return new TextDecoder().decode((await directory.getFileHandle(name)).data);
};

const asHandle = (directory: FakeDirectory) => directory as unknown as FileSystemDirectoryHandle;

const VERSION = "0.5.0-beta";
const scriptFiles = (version = VERSION): Record<string, string> => ({
  "Mantra/version.py": `__version__ = '${version}'\n`,
  "Mantra/__init__.py": "",
  "Mantra/Socket.py": "# socket\n"
});

const buildPackage = (entries: Record<string, string>, version = VERSION) => {
  const bytes = zipSync(Object.fromEntries(Object.entries(entries).map(([path, text]) => [path, strToU8(text)])));
  const pkg: ScriptPackage = {
    version,
    url: "/downloads/mantra-remote-script.zip",
    sha256: createHash("sha256").update(bytes).digest("hex")
  };
  return { bytes, pkg };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("downloadPackage", () => {
  it("refuses a download whose SHA-256 does not match the pinned value", async () => {
    const { bytes, pkg } = buildPackage(scriptFiles());
    vi.stubGlobal("fetch", vi.fn(async () => new Response(bytes)));
    await expect(downloadPackage({ ...pkg, sha256: "0".repeat(64) })).rejects.toThrow(/SHA-256/u);
  });

  it("returns the bytes when the hash matches", async () => {
    const { bytes, pkg } = buildPackage(scriptFiles());
    vi.stubGlobal("fetch", vi.fn(async () => new Response(bytes)));
    expect(await downloadPackage(pkg)).toEqual(bytes);
  });
});

describe("unpackPackage", () => {
  it.each(["Mantra/../escape.py", "Other/version.py"])("rejects the entry %s", (path) => {
    const { bytes, pkg } = buildPackage({ ...scriptFiles(), [path]: "x" });
    expect(() => unpackPackage(bytes, pkg)).toThrow(/Unexpected entry/u);
  });

  it("rejects a package whose version.py does not match the manifest", () => {
    const { bytes, pkg } = buildPackage(scriptFiles("0.5.0-beta"), "0.5.0");
    expect(() => unpackPackage(bytes, pkg)).toThrow(/expected 0\.5\.0/u);
  });
});

describe("installRemoteScript", () => {
  it("installs into an empty Remote Scripts folder", async () => {
    const { bytes, pkg } = buildPackage(scriptFiles());
    const root = await createRemoteScriptsFolder();
    await installRemoteScript(asHandle(root), pkg, unpackPackage(bytes, pkg));

    expect(filePaths(root)).toEqual(["Mantra/Socket.py", "Mantra/__init__.py", "Mantra/version.py"]);
    expect(await readText(root, "Mantra/version.py")).toContain(VERSION);
  });

  it("refuses to replace a newer installed script", async () => {
    const { bytes, pkg } = buildPackage(scriptFiles());
    const root = await createRemoteScriptsFolder({ "Mantra/version.py": "__version__ = '0.5.0'\n" });
    await expect(installRemoteScript(asHandle(root), pkg, unpackPackage(bytes, pkg))).rejects.toThrow(/Downgrades are refused/u);
    expect(await readInstalledVersion(asHandle(root))).toBe("0.5.0");
  });

  it("replaces the previous Mantra folder and removes files the new version no longer ships", async () => {
    const { bytes, pkg } = buildPackage(scriptFiles());
    const root = await createRemoteScriptsFolder({
      "Mantra/version.py": "__version__ = '0.3.0'\n",
      "Mantra/old.py": "old\n"
    });

    await installRemoteScript(asHandle(root), pkg, unpackPackage(bytes, pkg));

    expect(filePaths(root)).toEqual(["Mantra/Socket.py", "Mantra/__init__.py", "Mantra/version.py"]);
    expect(await readInstalledVersion(asHandle(root))).toBe(VERSION);
  });
});

describe("pickRemoteScriptsFolder", () => {
  afterEach(() => {
    delete (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker;
  });

  it("opens the picker in Music under a stable id, so Chrome remembers the last folder", () => {
    const picker = vi.fn(() => Promise.resolve(asHandle(new FakeDirectory("Remote Scripts", ""))));
    (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker = picker;

    void pickRemoteScriptsFolder();

    expect(picker).toHaveBeenCalledWith({ id: "mantra-remote-scripts", mode: "readwrite", startIn: "music" });
  });
});
