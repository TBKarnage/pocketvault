import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { cheats } from '../db/schema.js';
import { config } from '../config.js';
import { normalizeTitleKey } from '../utils/hash.js';
import { getSystemById } from '../../../shared/systems.config.js';

const require = createRequire(import.meta.url);

interface BundledCheatSet {
  titleMatch: string;
  system: string;
  cheats: Array<{
    name: string;
    format: string;
    code: string;
    requiresReboot: boolean;
  }>;
}

const bundledCheats: BundledCheatSet[] = require('../data/cheats-index.json');

export interface ParsedChtEntry {
  name: string;
  code: string;
  format: string;
  requiresReboot: boolean;
}

/**
 * Infers cheat code format from syntax when importing raw Libretro `.cht` files.
 */
export function inferCheatFormat(code: string, systemId: string): string {
  const trimmed = code.trim();
  if (/^[0-9A-Fa-f]{3}-[0-9A-Fa-f]{3}(-[0-9A-Fa-f]{3})?$/.test(trimmed)) {
    return 'GameGenie';
  }
  if (systemId === 'gba') {
    if (/^[0-9A-Fa-f]{8}\s+[0-9A-Fa-f]{4}$/.test(trimmed.split(/[+\n]/)[0]?.trim() || '')) {
      return 'CodeBreaker';
    }
    if (/^[0-9A-Fa-f]{8}\s+[0-9A-Fa-f]{8}$/.test(trimmed.split(/[+\n]/)[0]?.trim() || '')) {
      return 'ActionReplay';
    }
    return 'GameShark';
  }
  return 'GameShark';
}

/**
 * Parses a standard Libretro `.cht` file into individual cheat entries.
 */
export function parseLibretroCht(content: string, systemId: string): ParsedChtEntry[] {
  const kv = new Map<string, string>();
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    kv.set(key, val);
  }

  const count = Number(kv.get('cheats') || 0);
  const results: ParsedChtEntry[] = [];

  for (let i = 0; i < count; i++) {
    const desc = kv.get(`cheat${i}_desc`);
    const code = kv.get(`cheat${i}_code`);
    if (!desc || !code) continue;
    const format = inferCheatFormat(code, systemId);
    results.push({
      name: desc.trim(),
      code: code.trim().replace(/\+/g, '\n'),
      format,
      requiresReboot: format === 'GameGenie',
    });
  }

  return results;
}

/**
 * Auto-matches bundled cheats and any local `.cht` files in `/data/cheats/`
 * for a newly scanned game without duplicating existing libretro_db entries.
 */
export function syncAutoMatchedCheatsForGame(params: {
  gameId: string;
  systemId: string;
  title: string;
}): number {
  const existing = db
    .select()
    .from(cheats)
    .where(and(eq(cheats.gameId, params.gameId), eq(cheats.source, 'libretro_db')))
    .all();

  if (existing.length > 0) {
    return 0;
  }

  const normTitle = normalizeTitleKey(params.title);
  const toInsert: ParsedChtEntry[] = [];

  // 1. Check bundled cheat sets
  for (const set of bundledCheats) {
    if (set.system !== params.systemId) continue;
    if (normTitle.includes(set.titleMatch)) {
      toInsert.push(...set.cheats);
      break;
    }
  }

  // 2. Check local /data/cheats/<system>/ directory for matching .cht files
  const sys = getSystemById(params.systemId);
  if (sys && toInsert.length === 0) {
    const sysCheatDir = path.join(config.dataDir, 'cheats', sys.libretroCheatSystem);
    if (fs.existsSync(sysCheatDir)) {
      const files = fs.readdirSync(sysCheatDir).filter((f) => f.toLowerCase().endsWith('.cht'));
      const matched = files.find((f) => {
        const base = normalizeTitleKey(path.basename(f, '.cht').replace(/\([^)]*\)/g, ''));
        return base === normTitle || normTitle.includes(base) || base.includes(normTitle);
      });
      if (matched) {
        try {
          const raw = fs.readFileSync(path.join(sysCheatDir, matched), 'utf8');
          toInsert.push(...parseLibretroCht(raw, params.systemId));
        } catch {
          // ignore malformed cheat file
        }
      }
    }
  }

  if (toInsert.length === 0) return 0;

  const now = Date.now();
  for (const item of toInsert) {
    db.insert(cheats)
      .values({
        id: crypto.randomUUID(),
        gameId: params.gameId,
        source: 'libretro_db',
        name: item.name,
        format: item.format,
        code: item.code,
        requiresReboot: item.requiresReboot,
        createdBy: 'libretro_db',
        createdAt: now,
      })
      .run();
  }

  return toInsert.length;
}
