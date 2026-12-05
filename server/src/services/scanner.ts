import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { eq } from 'drizzle-orm';
import {
  ALL_ENABLED_EXTENSIONS,
  getSystemByExtension,
} from '../../../shared/systems.config.js';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { games } from '../db/schema.js';
import { cleanRomTitle, computeCrc32, computeSha1, normalizeTitleKey } from '../utils/hash.js';
import { extractZipEntryToMemory, findRomInZip } from '../utils/zip.js';
import { clearArtworkIndexCache, fetchAndCacheArtwork } from './artwork.js';
import { syncAutoMatchedCheatsForGame } from './cheats.js';

const require = createRequire(import.meta.url);

interface MetadataEntry {
  title: string;
  system: string;
  crc32: string[];
  genre: string;
  releaseYear: number;
  developer: string;
  libretroName: string;
}

const metadataIndex: MetadataEntry[] = require('../data/metadata-index.json');

export interface ScanStatus {
  isScanning: boolean;
  lastScanStartedAt: number | null;
  lastScanCompletedAt: number | null;
  filesFound: number;
  gamesAdded: number;
  gamesUpdated: number;
  gamesRemoved: number;
  errors: string[];
}

const scanStatus: ScanStatus = {
  isScanning: false,
  lastScanStartedAt: null,
  lastScanCompletedAt: null,
  filesFound: 0,
  gamesAdded: 0,
  gamesUpdated: 0,
  gamesRemoved: 0,
  errors: [],
};

export function getScanStatus(): ScanStatus {
  return { ...scanStatus };
}

function inferGenreFromTitle(title: string): string {
  const lower = title.toLowerCase();
  if (/pokemon|final fantasy|golden sun|dragon quest|mother|earthbound|breath of fire|rpg|tactics|mario & luigi|megaman battle/.test(lower)) {
    return 'RPG';
  }
  if (/zelda|adventure|castlevania|sword of mana/.test(lower)) {
    return 'Adventure';
  }
  if (/mario kart|f-zero|racing|racer|gt advance|top gear|need for speed/.test(lower)) {
    return 'Racing';
  }
  if (/tetris|dr\. mario|puzzle|warioware|puyo|lumines|columns|chu chu|yoshi's cookie/.test(lower)) {
    return 'Puzzle';
  }
  if (/advance wars|fire emblem|tactics|card|chess|strategy|yu-gi-oh/.test(lower)) {
    return 'Strategy';
  }
  if (/tennis|golf|soccer|baseball|basketball|fifa|nba|tony hawk|sports/.test(lower)) {
    return 'Sports';
  }
  if (/street fighter|mortal kombat|tekken|king of fighters|guilty gear|fight/.test(lower)) {
    return 'Fighting';
  }
  if (/mario|kirby|sonic|wario land|donkey kong|shantae|yoshi|klonoa|rayman|megaman zero/.test(lower)) {
    return 'Platformer';
  }
  return 'Action';
}

function matchMetadata(systemId: string, crc32: string, cleanedTitle: string): MetadataEntry | null {
  const byCrc = metadataIndex.find(
    (entry) => entry.system === systemId && entry.crc32.includes(crc32),
  );
  if (byCrc) return byCrc;

  const norm = normalizeTitleKey(cleanedTitle);
  const byTitle = metadataIndex.find((entry) => {
    if (entry.system !== systemId) return false;
    const entryNorm = normalizeTitleKey(entry.title);
    return entryNorm === norm || norm.startsWith(entryNorm) || entryNorm.startsWith(norm);
  });
  return byTitle || null;
}

async function walkDirectory(dir: string, results: string[] = []): Promise<string[]> {
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    // Ignore hidden files and macOS resource forks
    if (entry.name.startsWith('.') || entry.name.startsWith('._') || entry.name === '__MACOSX') {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkDirectory(fullPath, results);
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (ALL_ENABLED_EXTENSIONS.includes(ext) || ext === '.zip') {
        results.push(fullPath);
      }
    }
  }
  return results;
}

/**
 * Recursively scans the strictly read-only `/roms` directory, indexes ROMs matching
 * `ENABLED_SYSTEMS`, computes CRC32/SHA1, enriches metadata & artwork, and matches cheats.
 * Never writes to `/roms`.
 */
export async function scanRomsLibrary(): Promise<ScanStatus> {
  if (scanStatus.isScanning) {
    return getScanStatus();
  }

  scanStatus.isScanning = true;
  scanStatus.lastScanStartedAt = Date.now();
  scanStatus.filesFound = 0;
  scanStatus.gamesAdded = 0;
  scanStatus.gamesUpdated = 0;
  scanStatus.gamesRemoved = 0;
  scanStatus.errors = [];

  try {
    if (!fs.existsSync(config.romsDir)) {
      scanStatus.errors.push(`ROMs directory does not exist: ${config.romsDir}`);
      return getScanStatus();
    }

    const candidateFiles = await walkDirectory(config.romsDir);
    scanStatus.filesFound = candidateFiles.length;

    const seenRelPaths = new Set<string>();
    const now = Date.now();

    for (const fullPath of candidateFiles) {
      try {
        const relPath = path.relative(config.romsDir, fullPath).replace(/\\/g, '/');
        const ext = path.extname(fullPath).toLowerCase();

        let romBytes: Buffer;
        let systemId: string;
        let fileName = path.basename(fullPath);
        let zipEntryName: string | null = null;
        let sizeBytes = 0;

        if (ext === '.zip') {
          const zipEntry = await findRomInZip(fullPath, ALL_ENABLED_EXTENSIONS);
          if (!zipEntry) continue;
          const innerExt = path.extname(zipEntry.fileName).toLowerCase();
          const sys = getSystemByExtension(innerExt);
          if (!sys) continue;

          romBytes = await extractZipEntryToMemory(fullPath, zipEntry);
          systemId = sys.id;
          zipEntryName = zipEntry.fileName;
          fileName = path.basename(zipEntry.fileName);
          sizeBytes = romBytes.length;
        } else {
          const sys = getSystemByExtension(ext);
          if (!sys) continue;
          const stat = await fsp.stat(fullPath);
          if (stat.size === 0 || stat.size > 64 * 1024 * 1024) continue;
          romBytes = await fsp.readFile(fullPath);
          systemId = sys.id;
          sizeBytes = romBytes.length;
        }

        seenRelPaths.add(relPath);

        const crc32 = computeCrc32(romBytes);
        const sha1 = computeSha1(romBytes);
        const cleanedTitle = cleanRomTitle(fileName);
        const meta = matchMetadata(systemId, crc32, cleanedTitle);

        const existing = db.select().from(games).where(eq(games.relPath, relPath)).get();

        if (existing) {
          const updates: Partial<typeof games.$inferInsert> = {
            systemId,
            zipEntryName,
            fileName,
            sizeBytes,
            crc32,
            sha1,
            lastScannedAt: now,
          };

          if (!existing.metadataLocked) {
            updates.title = meta?.title || cleanedTitle || existing.title;
            updates.genre = meta?.genre || inferGenreFromTitle(updates.title);
            updates.releaseYear = meta?.releaseYear ?? existing.releaseYear;
            updates.developer = meta?.developer ?? existing.developer;

            if (!existing.boxArtPath || !existing.cartArtPath) {
              const art = await fetchAndCacheArtwork({
                gameId: existing.id,
                systemId,
                libretroName: meta?.libretroName || cleanedTitle,
                rawFileName: fileName,
              });
              if (art.boxArtPath && !existing.boxArtPath) updates.boxArtPath = art.boxArtPath;
              if (art.cartArtPath && !existing.cartArtPath) updates.cartArtPath = art.cartArtPath;
            }
          }

          db.update(games).set(updates).where(eq(games.id, existing.id)).run();
          syncAutoMatchedCheatsForGame({
            gameId: existing.id,
            systemId,
            title: updates.title || existing.title,
          });
          scanStatus.gamesUpdated += 1;
        } else {
          const gameId = crypto.randomUUID();
          const title = meta?.title || cleanedTitle || fileName;
          const genre = meta?.genre || inferGenreFromTitle(title);

          const art = await fetchAndCacheArtwork({
            gameId,
            systemId,
            libretroName: meta?.libretroName || cleanedTitle,
            rawFileName: fileName,
          });

          db.insert(games)
            .values({
              id: gameId,
              systemId,
              relPath,
              zipEntryName,
              fileName,
              sizeBytes,
              crc32,
              sha1,
              title,
              genre,
              releaseYear: meta?.releaseYear ?? null,
              developer: meta?.developer ?? null,
              boxArtPath: art.boxArtPath,
              cartArtPath: art.cartArtPath,
              metadataLocked: false,
              lastScannedAt: now,
            })
            .run();

          syncAutoMatchedCheatsForGame({ gameId, systemId, title });
          scanStatus.gamesAdded += 1;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        scanStatus.errors.push(`${path.basename(fullPath)}: ${msg}`);
      }
    }

    // Remove catalog entries whose ROM files are no longer present in /roms
    const allDbGames = db.select({ id: games.id, relPath: games.relPath }).from(games).all();
    for (const row of allDbGames) {
      if (!seenRelPaths.has(row.relPath)) {
        db.delete(games).where(eq(games.id, row.id)).run();
        scanStatus.gamesRemoved += 1;
      }
    }
  } finally {
    scanStatus.isScanning = false;
    scanStatus.lastScanCompletedAt = Date.now();
  }

  return getScanStatus();
}

export interface ArtworkSyncStatus {
  isSyncing: boolean;
  lastSyncStartedAt: number | null;
  lastSyncCompletedAt: number | null;
  totalChecked: number;
  artworkFound: number;
  stillMissing: number;
  missingTitles: string[];
  errors: string[];
}

const artworkSyncStatus: ArtworkSyncStatus = {
  isSyncing: false,
  lastSyncStartedAt: null,
  lastSyncCompletedAt: null,
  totalChecked: 0,
  artworkFound: 0,
  stillMissing: 0,
  missingTitles: [],
  errors: [],
};

export function getArtworkSyncStatus(): ArtworkSyncStatus {
  return {
    ...artworkSyncStatus,
    missingTitles: [...artworkSyncStatus.missingTitles],
    errors: [...artworkSyncStatus.errors],
  };
}

/**
 * Re-checks indexed games that are missing box art or title/cart art against the
 * Libretro Thumbnails repositories. When `refreshIndex` is true, clears the cached
 * GitHub repo trees and retry cooldowns first.
 */
export async function syncLibraryArtwork(options?: {
  refreshIndex?: boolean;
}): Promise<ArtworkSyncStatus> {
  if (artworkSyncStatus.isSyncing) {
    return getArtworkSyncStatus();
  }

  artworkSyncStatus.isSyncing = true;
  artworkSyncStatus.lastSyncStartedAt = Date.now();
  artworkSyncStatus.totalChecked = 0;
  artworkSyncStatus.artworkFound = 0;
  artworkSyncStatus.stillMissing = 0;
  artworkSyncStatus.missingTitles = [];
  artworkSyncStatus.errors = [];

  try {
    if (options?.refreshIndex !== false) {
      await clearArtworkIndexCache();
    }

    const allGames = db.select().from(games).all();
    const candidates = allGames.filter((g) => {
      if (g.metadataLocked) return false;
      const hasBox = Boolean(g.boxArtPath && fs.existsSync(g.boxArtPath));
      const hasCart = Boolean(g.cartArtPath && fs.existsSync(g.cartArtPath));
      return !hasBox || !hasCart;
    });

    artworkSyncStatus.totalChecked = candidates.length;

    for (const g of candidates) {
      try {
        const cleanedTitle = cleanRomTitle(g.fileName);
        const meta = matchMetadata(g.systemId, g.crc32, cleanedTitle);
        const art = await fetchAndCacheArtwork({
          gameId: g.id,
          systemId: g.systemId,
          libretroName: meta?.libretroName || g.title || cleanedTitle,
          rawFileName: g.fileName,
        });

        const updates: Partial<typeof games.$inferInsert> = {};
        let foundNew = false;

        if (art.boxArtPath && art.boxArtPath !== g.boxArtPath) {
          updates.boxArtPath = art.boxArtPath;
          foundNew = true;
        }
        if (art.cartArtPath && art.cartArtPath !== g.cartArtPath) {
          updates.cartArtPath = art.cartArtPath;
          foundNew = true;
        }

        if (foundNew) {
          db.update(games).set(updates).where(eq(games.id, g.id)).run();
          artworkSyncStatus.artworkFound += 1;
        }

        const finalHasBox = Boolean(updates.boxArtPath || (g.boxArtPath && fs.existsSync(g.boxArtPath)));
        const finalHasCart = Boolean(updates.cartArtPath || (g.cartArtPath && fs.existsSync(g.cartArtPath)));
        if (!finalHasBox && !finalHasCart) {
          artworkSyncStatus.stillMissing += 1;
          artworkSyncStatus.missingTitles.push(g.title);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        artworkSyncStatus.errors.push(`${g.title}: ${msg}`);
      }
    }
  } finally {
    artworkSyncStatus.isSyncing = false;
    artworkSyncStatus.lastSyncCompletedAt = Date.now();
  }

  return getArtworkSyncStatus();
}

