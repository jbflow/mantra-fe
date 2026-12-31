// Fills the CSP hash placeholders in out/_headers (or out-phone/_headers for the phone build) with the sha256 hashes of
// every inline <script> and <style> emitted by the static export. Static export
// cannot use per-request nonces, so hashes are the only way to drop 'unsafe-inline'.
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const phoneBuild = process.env.NEXT_PUBLIC_MANTRA_PHONE === '1';
const outDirName = phoneBuild ? 'out-phone' : 'out';
const outDir = path.resolve(outDirName);
const headersPath = path.join(outDir, '_headers');
// The phone build talks to the Remote Script's TLS port on the page's own host, which 'self' does not cover.
const PHONE_CONNECT_SOURCE = "wss://*:39041 ";

const NON_EXECUTABLE_SCRIPT_TYPES = new Set(['application/json', 'application/ld+json', 'text/template']);

async function listHtmlFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return listHtmlFiles(full);
      return entry.name.endsWith('.html') ? [full] : [];
    }),
  );
  return files.flat();
}

function hashOf(content) {
  return `'sha256-${createHash('sha256').update(content, 'utf8').digest('base64')}'`;
}

function collectInlineHashes(html, scriptHashes, styleHashes) {
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const [, attrs, body] of html.matchAll(scriptPattern)) {
    if (/\ssrc\s*=/i.test(attrs)) continue;
    const type = attrs.match(/\stype\s*=\s*["']?([^"'\s>]+)/i)?.[1]?.toLowerCase();
    if (type && NON_EXECUTABLE_SCRIPT_TYPES.has(type)) continue;
    scriptHashes.add(hashOf(body));
  }
  const stylePattern = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  for (const [, body] of html.matchAll(stylePattern)) {
    styleHashes.add(hashOf(body));
  }
}

const htmlFiles = await listHtmlFiles(outDir);
if (htmlFiles.length === 0) {
  throw new Error(`No HTML files found in ${outDirName}/; run the static export before writing CSP hashes.`);
}

const scriptHashes = new Set();
const styleHashes = new Set();
for (const file of htmlFiles) {
  collectInlineHashes(await readFile(file, 'utf8'), scriptHashes, styleHashes);
}

if (scriptHashes.size === 0) {
  throw new Error(`Found no inline scripts in ${outDirName}/*.html; refusing to write a CSP without script hashes.`);
}

const headers = await readFile(headersPath, 'utf8');
if (!headers.includes('{{SCRIPT_HASHES}}') || !headers.includes('{{STYLE_HASHES}}')) {
  throw new Error(`${outDirName}/_headers is missing the {{SCRIPT_HASHES}} or {{STYLE_HASHES}} placeholder.`);
}

const withPhoneConnect = phoneBuild
  ? headers.replace("connect-src 'self' ", `connect-src 'self' ${PHONE_CONNECT_SOURCE}`)
  : headers;
const filled = withPhoneConnect
  .replace('{{SCRIPT_HASHES}}', [...scriptHashes].sort().join(' '))
  .replace('{{STYLE_HASHES}}', [...styleHashes].sort().join(' '));

await writeFile(headersPath, filled);
console.log(
  `CSP: ${scriptHashes.size} inline script hash(es), ${styleHashes.size} inline style hash(es) written to ${outDirName}/_headers`,
);
