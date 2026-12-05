import path from 'node:path';
import fs from 'node:fs';
import { getSystemById } from '../../../shared/systems.config.js';
import { config } from '../config.js';
import { atomicWriteFile, resolveContainedPath } from '../utils/fs.js';

const LIBRETRO_THUMB_BASE = 'https://thumbnails.libretro.com';

function sanitizeLibretroName(name: string): string {
  // Libretro replaces &, *, /, :, `, <, >, ?, \, | with _
  return name.replace(/[&*/:`<>?\\|"]/g, '_');
}

async function downloadImage(url: string, destPath: string): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'PocketVault/1.0' },
    });
    if (!res.ok) return false;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.startsWith('image/')) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 256 || buf.length > 8 * 1024 * 1024) return false;
    await atomicWriteFile(destPath, buf);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetches and caches box art (`Named_Boxarts`) and cartridge/title art (`Named_Titles`)
 * from Libretro Thumbnails into `/data/artwork/<gameId>/` so the browser only ever loads
 * strictly same-origin assets (required under COEP: require-corp).
 */
export async function fetchAndCacheArtwork(params: {
  gameId: string;
  systemId: string;
  libretroName: string;
}): Promise<{ boxArtPath: string | null; cartArtPath: string | null }> {
  if (!config.fetchExternalArtwork) {
    return { boxArtPath: null, cartArtPath: null };
  }

  const sys = getSystemById(params.systemId);
  if (!sys) {
    return { boxArtPath: null, cartArtPath: null };
  }

  const artDir = resolveContainedPath(config.dataDir, 'artwork', params.gameId);
  const boxDest = path.join(artDir, 'box.png');
  const cartDest = path.join(artDir, 'cart.png');

  let boxArtPath = fs.existsSync(boxDest) ? boxDest : null;
  let cartArtPath = fs.existsSync(cartDest) ? cartDest : null;

  const sysEncoded = encodeURIComponent(sys.libretroThumbnailSystem);
  const nameCandidates = [
    params.libretroName,
    `${params.libretroName} (USA)`,
    `${params.libretroName} (USA, Europe)`,
    `${params.libretroName} (World)`,
  ].filter((v, idx, arr) => v && arr.indexOf(v) === idx);

  if (!boxArtPath) {
    for (const candidate of nameCandidates) {
      const encoded = encodeURIComponent(`${sanitizeLibretroName(candidate)}.png`);
      const url = `${LIBRETRO_THUMB_BASE}/${sysEncoded}/Named_Boxarts/${encoded}`;
      if (await downloadImage(url, boxDest)) {
        boxArtPath = boxDest;
        break;
      }
    }
  }

  if (!cartArtPath) {
    for (const candidate of nameCandidates) {
      const encoded = encodeURIComponent(`${sanitizeLibretroName(candidate)}.png`);
      const url = `${LIBRETRO_THUMB_BASE}/${sysEncoded}/Named_Titles/${encoded}`;
      if (await downloadImage(url, cartDest)) {
        cartArtPath = cartDest;
        break;
      }
    }
  }

  return { boxArtPath, cartArtPath };
}
