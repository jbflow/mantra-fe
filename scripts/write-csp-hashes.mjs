// Fills the CSP hash placeholders in out/_headers with the sha256 hashes of
// every inline <script> and <style> emitted by the static export. Static export
// cannot use per-request nonces, so hashes are the only way to drop 'unsafe-inline'.
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('out');
const headersPath = path.join(outDir, '_headers');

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
  throw new Error('No HTML files found in out/; run the static export before writing CSP hashes.');
}

const scriptHashes = new Set();
const styleHashes = new Set();
for (const file of htmlFiles) {
  collectInlineHashes(await readFile(file, 'utf8'), scriptHashes, styleHashes);
}

if (scriptHashes.size === 0) {
  throw new Error('Found no inline scripts in out/*.html; refusing to write a CSP without script hashes.');
}

const headers = await readFile(headersPath, 'utf8');
if (!headers.includes('{{SCRIPT_HASHES}}') || !headers.includes('{{STYLE_HASHES}}')) {
  throw new Error('out/_headers is missing the {{SCRIPT_HASHES}} or {{STYLE_HASHES}} placeholder.');
}

const filled = headers
  .replace('{{SCRIPT_HASHES}}', [...scriptHashes].sort().join(' '))
  .replace('{{STYLE_HASHES}}', [...styleHashes].sort().join(' '));

await writeFile(headersPath, filled);
console.log(
  `CSP: ${scriptHashes.size} inline script hash(es), ${styleHashes.size} inline style hash(es) written to out/_headers`,
);
