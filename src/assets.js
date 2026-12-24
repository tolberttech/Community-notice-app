import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public');
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

export function compressed(body) {
  return {
    br: zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }),
    gzip: zlib.gzipSync(body, { level: 9 }),
  };
}

// Files are held in memory, compressed once, and served under a name that
// contains their hash, so a phone downloads each version only once.
const byName = new Map();
const byUrl = new Map();
for (const name of fs.readdirSync(PUBLIC)) {
  const ext = path.extname(name);
  if (!TYPES[ext] || name === 'sw.js') continue;
  const body = fs.readFileSync(path.join(PUBLIC, name));
  const text = ext !== '.png';
  const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 10);
  const url = text ? `/assets/${path.basename(name, ext)}.${hash}${ext}` : `/assets/${name}`;
  byName.set(name, url);
  byUrl.set(url, { body, type: TYPES[ext], immutable: text, ...(text ? compressed(body) : {}) });
}

export const asset = (name) => byName.get(name);
export const assetFile = (url) => byUrl.get(url);

const shell = [...byUrl.keys()].filter((u) => !u.endsWith('.png'));
const swSource = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
export const serviceWorker = swSource.replace('__SHELL__', JSON.stringify(shell));
