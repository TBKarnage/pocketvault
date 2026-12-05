import crypto from 'node:crypto';
import path from 'node:path';

// Precomputed IEEE 802.3 CRC32 lookup table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function computeCrc32(data: Uint8Array | Buffer): string {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

export function computeSha1(data: Uint8Array | Buffer): string {
  return crypto.createHash('sha1').update(data).digest('hex').toLowerCase();
}

/**
 * Strips No-Intro / GoodTools region, revision, and verification tags
 * e.g. "Pokemon - Emerald Version (USA, Europe) (Rev 1) [!].gba" -> "Pokemon - Emerald Version"
 */
export function cleanRomTitle(fileName: string): string {
  const base = path.basename(fileName, path.extname(fileName));
  return base
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/_/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Produces a normalized lookup key for fuzzy title matching against metadata & cheat databases.
 */
export function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
