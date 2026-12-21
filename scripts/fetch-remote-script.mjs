// Copies the Remote Script release pinned in compatibility.json into public/downloads, so the static export serves
// it from the app's own origin. The build fails if the download does not match the pinned SHA-256.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const { remoteScript } = JSON.parse(await readFile(join(root, "src/domains/compatibility/compatibility.json"), "utf8"));
const { version, url, sha256 } = remoteScript.package;

// MANTRA_REMOTE_SCRIPT_RELEASES overrides the release host, e.g. a local server for testing unreleased packages.
const releases = (process.env.MANTRA_REMOTE_SCRIPT_RELEASES ?? "https://github.com/jbflow/mantra-remote-script/releases/download")
  .replace(/\/$/u, "");
const fileName = basename(url);
const source = `${releases}/v${version}/${fileName}`;

const response = await fetch(source);
if (!response.ok) throw new Error(`Could not download ${source} (HTTP ${response.status})`);
const bytes = new Uint8Array(await response.arrayBuffer());
const digest = createHash("sha256").update(bytes).digest("hex");
if (digest !== sha256) {
  throw new Error(`${fileName} has SHA-256 ${digest}, but compatibility.json pins ${sha256}`);
}

await mkdir(join(root, "public/downloads"), { recursive: true });
await writeFile(join(root, "public/downloads", fileName), bytes);
console.log(`Fetched ${fileName} (Remote Script ${version}) into public/downloads`);
