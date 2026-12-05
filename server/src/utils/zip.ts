import fsp from 'node:fs/promises';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { zipSync } from 'fflate';

export interface ZipCentralEntry {
  fileName: string;
  compressionMethod: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

/**
 * Inspects a ZIP file's central directory without extracting anything to disk.
 * Works directly on read-only files (e.g. /roms:ro).
 */
export async function listZipEntries(zipPath: string): Promise<ZipCentralEntry[]> {
  const handle = await fsp.open(zipPath, 'r');
  try {
    const stat = await handle.stat();
    const fileSize = stat.size;
    if (fileSize < 22) return [];

    // Read tail to locate End of Central Directory (max comment size 65535 + 22 bytes)
    const tailLen = Math.min(fileSize, 65557);
    const tailBuf = Buffer.alloc(tailLen);
    await handle.read(tailBuf, 0, tailLen, fileSize - tailLen);

    let eocdOffset = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tailBuf.readUInt32LE(i) === EOCD_SIG) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) return [];

    const totalEntries = tailBuf.readUInt16LE(eocdOffset + 10);
    const cdSize = tailBuf.readUInt32LE(eocdOffset + 12);
    const cdOffset = tailBuf.readUInt32LE(eocdOffset + 16);

    if (cdOffset + cdSize > fileSize || cdSize > 64 * 1024 * 1024) {
      return [];
    }

    const cdBuf = Buffer.alloc(cdSize);
    await handle.read(cdBuf, 0, cdSize, cdOffset);

    const entries: ZipCentralEntry[] = [];
    let pos = 0;
    for (let i = 0; i < totalEntries && pos + 46 <= cdBuf.length; i++) {
      if (cdBuf.readUInt32LE(pos) !== CD_SIG) break;
      const compressionMethod = cdBuf.readUInt16LE(pos + 10);
      const crc32 = cdBuf.readUInt32LE(pos + 16);
      const compressedSize = cdBuf.readUInt32LE(pos + 20);
      const uncompressedSize = cdBuf.readUInt32LE(pos + 24);
      const nameLen = cdBuf.readUInt16LE(pos + 28);
      const extraLen = cdBuf.readUInt16LE(pos + 30);
      const commentLen = cdBuf.readUInt16LE(pos + 32);
      const localHeaderOffset = cdBuf.readUInt32LE(pos + 42);

      const fileName = cdBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
      entries.push({
        fileName,
        compressionMethod,
        crc32,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
      pos += 46 + nameLen + extraLen + commentLen;
    }

    return entries;
  } finally {
    await handle.close();
  }
}

/**
 * Extracts a specific entry from a ZIP file strictly into memory (never touches disk).
 */
export async function extractZipEntryToMemory(
  zipPath: string,
  entry: ZipCentralEntry,
): Promise<Buffer> {
  // Guard against zip bombs (GBA ROMs are max 32MB; allow up to 64MB)
  if (entry.uncompressedSize > 64 * 1024 * 1024) {
    throw new Error(`ZIP entry ${entry.fileName} exceeds maximum allowed ROM size (64MB)`);
  }

  const handle = await fsp.open(zipPath, 'r');
  try {
    const headerBuf = Buffer.alloc(30);
    await handle.read(headerBuf, 0, 30, entry.localHeaderOffset);
    if (headerBuf.readUInt32LE(0) !== LOCAL_SIG) {
      throw new Error('Invalid ZIP local file header');
    }
    const nameLen = headerBuf.readUInt16LE(26);
    const extraLen = headerBuf.readUInt16LE(28);
    const dataOffset = entry.localHeaderOffset + 30 + nameLen + extraLen;

    const compBuf = Buffer.alloc(entry.compressedSize);
    await handle.read(compBuf, 0, entry.compressedSize, dataOffset);

    if (entry.compressionMethod === 0) {
      return compBuf;
    }
    if (entry.compressionMethod === 8) {
      return inflateRawSync(compBuf);
    }
    throw new Error(`Unsupported ZIP compression method: ${entry.compressionMethod}`);
  } finally {
    await handle.close();
  }
}

/**
 * Finds the first entry inside a ZIP archive matching one of the allowed ROM extensions.
 */
export async function findRomInZip(
  zipPath: string,
  allowedExtensions: string[],
): Promise<ZipCentralEntry | null> {
  const entries = await listZipEntries(zipPath);
  for (const entry of entries) {
    const base = path.basename(entry.fileName);
    if (!base || base.startsWith('.') || base.startsWith('._') || entry.fileName.includes('__MACOSX')) {
      continue;
    }
    const ext = path.extname(base).toLowerCase();
    if (allowedExtensions.includes(ext)) {
      return entry;
    }
  }
  return null;
}

/**
 * Builds an in-memory ZIP archive from a map of relative paths to file buffers
 * (used for exporting a profile's saves backup).
 */
export function buildZipBuffer(files: Record<string, Uint8Array>): Buffer {
  return Buffer.from(zipSync(files, { level: 6 }));
}
