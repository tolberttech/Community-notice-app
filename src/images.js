import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { randomToken } from './auth.js';

sharp.cache(false);
sharp.concurrency(1);

const MAX_PIXELS = 40_000_000;

// Re-encodes every photo. This keeps downloads small and strips hidden camera
// data, including the GPS position of whoever took the picture.
export async function savePhoto(dataDir, buffer) {
  let full, thumb;
  try {
    const open = () => sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).rotate();
    const { format } = await sharp(buffer, { limitInputPixels: MAX_PIXELS }).metadata();
    if (!['jpeg', 'png', 'webp', 'heif'].includes(format)) return null;
    full = await open().resize(960, 960, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 62 }).toBuffer({ resolveWithObject: true });
    thumb = await open().resize(176, 176, { fit: 'cover' }).webp({ quality: 50 }).toBuffer();
  } catch {
    return null;
  }
  const name = randomToken(12);
  const dir = path.join(dataDir, 'uploads');
  await fs.writeFile(path.join(dir, `${name}.webp`), full.data);
  await fs.writeFile(path.join(dir, `${name}.t.webp`), thumb);
  return { name, w: full.info.width, h: full.info.height, bytes: full.data.length };
}

export async function deletePhoto(dataDir, name) {
  if (!name) return;
  for (const file of [`${name}.webp`, `${name}.t.webp`]) {
    await fs.rm(path.join(dataDir, 'uploads', file), { force: true });
  }
}
