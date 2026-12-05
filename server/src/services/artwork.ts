import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { getSystemById } from '../../../shared/systems.config.js';
import { config } from '../config.js';
import { atomicWriteFile, resolveContainedPath } from '../utils/fs.js';

const GITHUB_RAW_BASE = 'https://raw.githubusercontent.com/libretro-thumbnails';
const GITHUB_API_BASE = 'https://api.github.com/repos/libretro-thumbnails';
const INDEX_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const INDEX_RETRY_COOLDOWN_MS = 10 * 60 * 1000; // 10 min on transient GitHub API error

interface CategoryLookup {
  exact: Map<string, string>;
  byNormTitle: Map<string, string[]>;
}

interface SystemThumbnailIndex {
  boxarts: CategoryLookup;
  titles: CategoryLookup;
}

interface CachedIndexFile {
  fetchedAt: number;
  boxarts: string[];
  titles: string[];
}

const memoryIndexCache = new Map<string, SystemThumbnailIndex>();
const pendingIndexFetches = new Map<string, Promise<SystemThumbnailIndex | null>>();
const indexFailedAt = new Map<string, number>();

/**
 * Clears in-memory and on-disk Libretro thumbnail repo indexes and retry cooldowns
 * so an admin-triggered artwork sync fetches a fresh index from GitHub.
 */
export async function clearArtworkIndexCache(): Promise<void> {
  memoryIndexCache.clear();
  indexFailedAt.clear();
  const artworkRoot = resolveContainedPath(config.dataDir, 'artwork');
  try {
    if (!fs.existsSync(artworkRoot)) return;
    const entries = await fsp.readdir(artworkRoot);
    await Promise.all(
      entries
        .filter((name) => name.startsWith('_index_') && name.endsWith('.json'))
        .map((name) => fsp.unlink(path.join(artworkRoot, name)).catch(() => {})),
    );
  } catch {
    // ignore cache cleanup errors
  }
}

function sanitizeLibretroName(name: string): string {
  // Libretro replaces &, *, /, :, `, <, >, ?, \, |, " with _
  return name.replace(/[&*/:`<>?\\|"]/g, '_');
}

function stripTags(name: string): string {
  return name
    .replace(/^\s*\d{3,5}\s*[-–—.]\s*/, '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*\[[^\]]*\]/g, '')
    .trim();
}

/**
 * Normalizes a title for fuzzy matching against Libretro thumbnail filenames:
 * - Strips leading ROM catalog numbers (e.g. "1986 - ") and region/revision tags `(...)` and `[...]`
 * - Handles "The Foo" vs "Foo, The"
 * - Treats `&`, `+`, `_`, and `and` equivalently (e.g. "Dr. Mario & Puzzle League" vs "+")
 */
function normalizeArtTitle(name: string): string {
  const base = stripTags(name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^the\s+/i, '')
    .replace(/,\s*the\b/gi, '')
    .replace(/[&+_]/g, ' ')
    .replace(/\band\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return base;
}

function scoreRegionCandidate(entry: string): number {
  let score = 0;
  if (/\(USA\)/i.test(entry)) score += 100;
  else if (/\(USA,\s*Europe\)/i.test(entry)) score += 95;
  else if (/\(World\)/i.test(entry)) score += 90;
  else if (/\(USA,\s*Australia\)/i.test(entry)) score += 85;
  else if (/\(USA,/i.test(entry)) score += 80;
  else if (/\(Europe\)/i.test(entry)) score += 60;
  else if (/\(Japan\)/i.test(entry)) score += 30;
  else score += 40;

  // Prefer standard retail releases over Virtual Console / Beta / Proto / Demo
  if (/\((Beta|Proto|Demo|Sample|Unl|Virtual Console|Switch Online|Castlevania Advance Collection)\b/i.test(entry)) {
    score -= 40;
  }
  // Prefer fewer extra tags when region is equal
  score -= (entry.match(/\(/g)?.length ?? 0) * 2;
  return score;
}

function buildCategoryLookup(names: string[]): CategoryLookup {
  const exact = new Map<string, string>();
  const byNormTitle = new Map<string, string[]>();

  for (const name of names) {
    exact.set(name.toLowerCase(), name);
    const norm = normalizeArtTitle(name);
    if (!norm) continue;
    let list = byNormTitle.get(norm);
    if (!list) {
      list = [];
      byNormTitle.set(norm, list);
    }
    list.push(name);
  }

  for (const list of byNormTitle.values()) {
    if (list.length > 1) {
      list.sort((a, b) => scoreRegionCandidate(b) - scoreRegionCandidate(a));
    }
  }

  return { exact, byNormTitle };
}

function repoNameForSystem(libretroThumbnailSystem: string): string {
  return libretroThumbnailSystem.replace(/ /g, '_');
}

async function getSystemThumbnailIndex(
  systemId: string,
  libretroThumbnailSystem: string,
): Promise<SystemThumbnailIndex | null> {
  const cached = memoryIndexCache.get(systemId);
  if (cached) return cached;

  const lastFail = indexFailedAt.get(systemId);
  if (lastFail && Date.now() - lastFail < INDEX_RETRY_COOLDOWN_MS) {
    return null;
  }

  const inflight = pendingIndexFetches.get(systemId);
  if (inflight) return inflight;

  const task = (async (): Promise<SystemThumbnailIndex | null> => {
    const cacheFilePath = resolveContainedPath(config.dataDir, 'artwork', `_index_${systemId}.json`);

    // 1. Try disk cache first
    try {
      if (fs.existsSync(cacheFilePath)) {
        const raw = await fsp.readFile(cacheFilePath, 'utf8');
        const parsed = JSON.parse(raw) as CachedIndexFile;
        if (
          parsed &&
          typeof parsed.fetchedAt === 'number' &&
          Date.now() - parsed.fetchedAt < INDEX_TTL_MS &&
          Array.isArray(parsed.boxarts) &&
          Array.isArray(parsed.titles)
        ) {
          const idx: SystemThumbnailIndex = {
            boxarts: buildCategoryLookup(parsed.boxarts),
            titles: buildCategoryLookup(parsed.titles),
          };
          memoryIndexCache.set(systemId, idx);
          return idx;
        }
      }
    } catch {
      // ignore corrupt cache file and refetch
    }

    // 2. Fetch full repo tree from GitHub API (1 request per system)
    const repo = repoNameForSystem(libretroThumbnailSystem);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(`${GITHUB_API_BASE}/${repo}/git/trees/master?recursive=1`, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'PocketVault/1.0',
          Accept: 'application/vnd.github+json',
        },
      });
      if (!res.ok) {
        indexFailedAt.set(systemId, Date.now());
        return null;
      }
      const data = (await res.json()) as { tree?: Array<{ path?: string; type?: string }> };
      const tree = data.tree ?? [];
      const boxarts: string[] = [];
      const titles: string[] = [];

      for (const item of tree) {
        if (!item.path || !item.path.endsWith('.png')) continue;
        if (item.path.startsWith('Named_Boxarts/')) {
          boxarts.push(item.path.slice('Named_Boxarts/'.length, -4));
        } else if (item.path.startsWith('Named_Titles/')) {
          titles.push(item.path.slice('Named_Titles/'.length, -4));
        }
      }

      if (boxarts.length === 0 && titles.length === 0) {
        indexFailedAt.set(systemId, Date.now());
        return null;
      }

      const payload: CachedIndexFile = {
        fetchedAt: Date.now(),
        boxarts,
        titles,
      };
      await atomicWriteFile(cacheFilePath, Buffer.from(JSON.stringify(payload), 'utf8')).catch(
        () => {},
      );

      const idx: SystemThumbnailIndex = {
        boxarts: buildCategoryLookup(boxarts),
        titles: buildCategoryLookup(titles),
      };
      memoryIndexCache.set(systemId, idx);
      indexFailedAt.delete(systemId);
      return idx;
    } catch {
      indexFailedAt.set(systemId, Date.now());
      return null;
    } finally {
      clearTimeout(timeout);
    }
  })();

  pendingIndexFetches.set(systemId, task);
  try {
    return await task;
  } finally {
    pendingIndexFetches.delete(systemId);
  }
}

function resolveBestMatchFromIndex(
  lookup: CategoryLookup,
  candidates: string[],
): string | null {
  // 1. Exact sanitized filename match (preserves region/revision tags from ROM filename)
  for (const cand of candidates) {
    if (!cand) continue;
    const exact = lookup.exact.get(sanitizeLibretroName(cand).toLowerCase());
    if (exact) return exact;
  }

  // 2. Normalized title match (best region first)
  for (const cand of candidates) {
    if (!cand) continue;
    const norm = normalizeArtTitle(cand);
    if (!norm) continue;
    const matches = lookup.byNormTitle.get(norm);
    if (matches && matches.length > 0) {
      return matches[0];
    }
    // Also try with/without trailing "version" (e.g. "Pokemon FireRed" <-> "Pokemon - FireRed Version")
    const altNorm = norm.endsWith(' version') ? norm.slice(0, -' version'.length).trim() : `${norm} version`;
    const altMatches = lookup.byNormTitle.get(altNorm);
    if (altMatches && altMatches.length > 0) {
      return altMatches[0];
    }
  }

  return null;
}

async function downloadImage(url: string, destPath: string): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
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
 * from the official Libretro Thumbnails GitHub repositories into `/data/artwork/<gameId>/`
 * so the browser only ever loads strictly same-origin assets (required under COEP: require-corp).
 */
export async function fetchAndCacheArtwork(params: {
  gameId: string;
  systemId: string;
  libretroName: string;
  rawFileName?: string;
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
  if (boxArtPath && cartArtPath) {
    return { boxArtPath, cartArtPath };
  }

  const repo = repoNameForSystem(sys.libretroThumbnailSystem);
  const rawStem = params.rawFileName
    ? path.basename(params.rawFileName, path.extname(params.rawFileName))
    : '';
  const baseTitle = stripTags(params.libretroName || rawStem);

  const index = await getSystemThumbnailIndex(params.systemId, sys.libretroThumbnailSystem);

  const buildFallbackCandidates = (): string[] => {
    return [
      rawStem,
      params.libretroName,
      baseTitle ? `${baseTitle} (USA)` : '',
      baseTitle ? `${baseTitle} (USA, Europe)` : '',
      baseTitle ? `${baseTitle} (World)` : '',
      baseTitle ? `${baseTitle} (USA, Australia)` : '',
      baseTitle ? `${baseTitle} (Europe)` : '',
    ].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
  };

  const fetchCategory = async (
    folder: 'Named_Boxarts' | 'Named_Titles',
    destPath: string,
    lookup?: CategoryLookup,
  ): Promise<string | null> => {
    if (lookup) {
      const matched = resolveBestMatchFromIndex(lookup, [rawStem, params.libretroName]);
      if (matched) {
        const url = `${GITHUB_RAW_BASE}/${repo}/master/${folder}/${encodeURIComponent(`${matched}.png`)}`;
        if (await downloadImage(url, destPath)) {
          return destPath;
        }
      }
      return null;
    }

    for (const candidate of buildFallbackCandidates()) {
      const encoded = encodeURIComponent(`${sanitizeLibretroName(candidate)}.png`);
      const url = `${GITHUB_RAW_BASE}/${repo}/master/${folder}/${encoded}`;
      if (await downloadImage(url, destPath)) {
        return destPath;
      }
    }
    return null;
  };

  const [fetchedBox, fetchedCart] = await Promise.all([
    boxArtPath ? Promise.resolve(boxArtPath) : fetchCategory('Named_Boxarts', boxDest, index?.boxarts),
    cartArtPath ? Promise.resolve(cartArtPath) : fetchCategory('Named_Titles', cartDest, index?.titles),
  ]);

  boxArtPath = fetchedBox;
  cartArtPath = fetchedCart;

  return { boxArtPath, cartArtPath };
}
