import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ALL_ENABLED_EXTENSIONS, ENABLED_SYSTEMS } from '../../../shared/systems.config.js';
import { config } from '../config.js';
import { db } from '../db/index.js';
import {
  cheats,
  games,
  mods,
  profileCheatStates,
  profileGameStats,
  saves,
} from '../db/schema.js';
import { requireAdmin, requireOwnedProfile } from '../plugins/auth.js';
import { recordAudit } from '../services/audit.js';
import {
  assertPathInside,
  atomicWriteFile,
  isValidUuid,
  resolveContainedPath,
} from '../utils/fs.js';
import { extractZipEntryToMemory, findRomInZip } from '../utils/zip.js';

const enabledSystemIds = new Set(ENABLED_SYSTEMS.map((s) => s.id));

const metadataPatchSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  genre: z.string().trim().min(1).max(48).optional(),
  releaseYear: z.number().int().min(1975).max(2035).nullable().optional(),
  developer: z.string().trim().max(100).nullable().optional(),
});

function detectImageExtAndMime(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: '.png', mime: 'image/png' };
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  // WebP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', mime: 'image/webp' };
  }
  return null;
}

export async function gamesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/games', async (request, reply) => {
    const query = request.query as {
      system?: string;
      genre?: string;
      q?: string;
      favorite?: string;
      recent?: string;
      modded?: string;
      profileId?: string;
      sort?: string;
    };

    const allGames = db.select().from(games).all().filter((g) => enabledSystemIds.has(g.systemId));

    // Aggregate mod counts per game
    const modRows = db
      .select({ gameId: mods.gameId, count: sql<number>`count(*)` })
      .from(mods)
      .groupBy(mods.gameId)
      .all();
    const modCountMap = new Map(modRows.map((r) => [r.gameId, Number(r.count)]));

    // Profile stats & latest visual save thumbnail
    const statsMap = new Map<string, typeof profileGameStats.$inferSelect>();
    const latestSaveMap = new Map<string, typeof saves.$inferSelect>();
    if (query.profileId && isValidUuid(query.profileId)) {
      if (!requireOwnedProfile(request, reply, query.profileId)) return;
      const pStats = db
        .select()
        .from(profileGameStats)
        .where(eq(profileGameStats.profileId, query.profileId))
        .all();
      for (const s of pStats) statsMap.set(s.gameId, s);

      const pSaves = db
        .select()
        .from(saves)
        .where(eq(saves.profileId, query.profileId))
        .orderBy(desc(saves.updatedAt))
        .all();
      for (const sv of pSaves) {
        if (!latestSaveMap.has(sv.gameId) && (sv.saveType === 'autosave' || sv.saveType === 'state')) {
          latestSaveMap.set(sv.gameId, sv);
        }
      }
    }

    const genresSet = new Set<string>();
    for (const g of allGames) genresSet.add(g.genre);

    let enriched = allGames.map((g) => {
      const stat = statsMap.get(g.id);
      const latestSave = latestSaveMap.get(g.id);
      const modCount = modCountMap.get(g.id) ?? 0;
      // Never expose relPath to the client!
      return {
        id: g.id,
        systemId: g.systemId,
        fileName: g.fileName,
        sizeBytes: g.sizeBytes,
        crc32: g.crc32,
        sha1: g.sha1,
        title: g.title,
        genre: g.genre,
        releaseYear: g.releaseYear,
        developer: g.developer,
        hasBoxArt: Boolean(g.boxArtPath && fs.existsSync(g.boxArtPath)),
        hasCartArt: Boolean(g.cartArtPath && fs.existsSync(g.cartArtPath)),
        metadataLocked: g.metadataLocked,
        modCount,
        isFavorite: stat?.isFavorite ?? false,
        lastPlayedAt: stat?.lastPlayedAt ?? null,
        lastModId: stat?.lastModId ?? null,
        playTimeSeconds: stat?.playTimeSeconds ?? 0,
        latestSaveId: latestSave?.id ?? null,
        latestSaveThumbnailUrl:
          latestSave?.thumbnailPath && fs.existsSync(latestSave.thumbnailPath)
            ? `/api/saves/${latestSave.id}/thumbnail?t=${latestSave.updatedAt}`
            : null,
        latestSaveUpdatedAt: latestSave?.updatedAt ?? null,
      };
    });

    // Filtering
    if (query.system && query.system !== 'all') {
      enriched = enriched.filter((g) => g.systemId === query.system);
    }
    if (query.genre && query.genre !== 'all') {
      enriched = enriched.filter((g) => g.genre.toLowerCase() === query.genre!.toLowerCase());
    }
    if (query.q && query.q.trim()) {
      const qLower = query.q.trim().toLowerCase();
      enriched = enriched.filter(
        (g) =>
          g.title.toLowerCase().includes(qLower) ||
          g.genre.toLowerCase().includes(qLower) ||
          (g.developer && g.developer.toLowerCase().includes(qLower)),
      );
    }
    if (query.favorite === 'true' || query.favorite === '1') {
      enriched = enriched.filter((g) => g.isFavorite);
    }
    if (query.recent === 'true' || query.recent === '1') {
      enriched = enriched.filter((g) => g.lastPlayedAt !== null);
    }
    if (query.modded === 'true' || query.modded === '1') {
      enriched = enriched.filter((g) => g.modCount > 0);
    }

    // Sorting
    const sort = query.sort || 'title';
    enriched.sort((a, b) => {
      if (sort === 'recent') {
        return (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0) || a.title.localeCompare(b.title);
      }
      if (sort === 'year') {
        return (b.releaseYear ?? 0) - (a.releaseYear ?? 0) || a.title.localeCompare(b.title);
      }
      return a.title.localeCompare(b.title);
    });

    // Continue Playing shelf (unfiltered by search/genre so top shelf stays stable)
    const continuePlaying = allGames
      .map((g) => {
        const stat = statsMap.get(g.id);
        if (!stat?.lastPlayedAt) return null;
        const latestSave = latestSaveMap.get(g.id);
        return {
          id: g.id,
          systemId: g.systemId,
          title: g.title,
          lastPlayedAt: stat.lastPlayedAt,
          lastModId: stat.lastModId,
          hasBoxArt: Boolean(g.boxArtPath && fs.existsSync(g.boxArtPath)),
          hasCartArt: Boolean(g.cartArtPath && fs.existsSync(g.cartArtPath)),
          latestSaveId: latestSave?.id ?? null,
          latestSaveLabel: latestSave?.customLabel ?? null,
          latestSaveThumbnailUrl:
            latestSave?.thumbnailPath && fs.existsSync(latestSave.thumbnailPath)
              ? `/api/saves/${latestSave.id}/thumbnail?t=${latestSave.updatedAt}`
              : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
      .slice(0, 6);

    return {
      games: enriched,
      genres: Array.from(genresSet).sort((a, b) => a.localeCompare(b)),
      continuePlaying,
    };
  });

  app.get('/api/games/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { profileId } = request.query as { profileId?: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const game = db.select().from(games).where(eq(games.id, id)).get();
    if (!game || !enabledSystemIds.has(game.systemId)) {
      return reply.code(404).send({ error: 'GAME_NOT_FOUND' });
    }

    const gameMods = db
      .select({
        id: mods.id,
        gameId: mods.gameId,
        name: mods.name,
        description: mods.description,
        patchFormat: mods.patchFormat,
        fileSize: mods.fileSize,
        uploadedBy: mods.uploadedBy,
        createdAt: mods.createdAt,
      })
      .from(mods)
      .where(eq(mods.gameId, id))
      .orderBy(desc(mods.createdAt))
      .all();

    const gameCheats = db.select().from(cheats).where(eq(cheats.gameId, id)).all();
    const cheatStateMap = new Map<string, boolean>();
    let profileSaves: Array<Record<string, unknown>> = [];
    let stat: typeof profileGameStats.$inferSelect | undefined;

    if (profileId && isValidUuid(profileId)) {
      if (!requireOwnedProfile(request, reply, profileId)) return;
      const states = db
        .select()
        .from(profileCheatStates)
        .where(eq(profileCheatStates.profileId, profileId))
        .all();
      for (const st of states) cheatStateMap.set(st.cheatId, st.enabled);

      stat = db
        .select()
        .from(profileGameStats)
        .where(and(eq(profileGameStats.profileId, profileId), eq(profileGameStats.gameId, id)))
        .get();

      const rawSaves = db
        .select()
        .from(saves)
        .where(and(eq(saves.profileId, profileId), eq(saves.gameId, id)))
        .orderBy(desc(saves.updatedAt))
        .all();

      profileSaves = rawSaves.map((sv) => ({
        id: sv.id,
        profileId: sv.profileId,
        gameId: sv.gameId,
        modId: sv.modId,
        saveType: sv.saveType,
        slotIndex: sv.slotIndex,
        customLabel: sv.customLabel,
        sizeBytes: sv.sizeBytes,
        updatedAt: sv.updatedAt,
        hasThumbnail: Boolean(sv.thumbnailPath && fs.existsSync(sv.thumbnailPath)),
        thumbnailUrl:
          sv.thumbnailPath && fs.existsSync(sv.thumbnailPath)
            ? `/api/saves/${sv.id}/thumbnail?t=${sv.updatedAt}`
            : null,
      }));
    }

    return {
      game: {
        id: game.id,
        systemId: game.systemId,
        fileName: game.fileName,
        sizeBytes: game.sizeBytes,
        crc32: game.crc32,
        sha1: game.sha1,
        title: game.title,
        genre: game.genre,
        releaseYear: game.releaseYear,
        developer: game.developer,
        hasBoxArt: Boolean(game.boxArtPath && fs.existsSync(game.boxArtPath)),
        hasCartArt: Boolean(game.cartArtPath && fs.existsSync(game.cartArtPath)),
        metadataLocked: game.metadataLocked,
        isFavorite: stat?.isFavorite ?? false,
        lastPlayedAt: stat?.lastPlayedAt ?? null,
        lastModId: stat?.lastModId ?? null,
        playTimeSeconds: stat?.playTimeSeconds ?? 0,
      },
      mods: gameMods,
      cheats: gameCheats.map((c) => ({
        id: c.id,
        gameId: c.gameId,
        source: c.source,
        name: c.name,
        format: c.format,
        code: c.code,
        requiresReboot: c.requiresReboot,
        createdBy: c.createdBy,
        enabled: cheatStateMap.get(c.id) ?? false,
      })),
      saves: profileSaves,
    };
  });

  app.get('/api/games/:id/rom', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const game = db.select().from(games).where(eq(games.id, id)).get();
    if (!game || !enabledSystemIds.has(game.systemId)) {
      return reply.code(404).send({ error: 'GAME_NOT_FOUND' });
    }

    const etag = `"${game.sha1}"`;
    if (request.headers['if-none-match'] === etag) {
      return reply.code(304).send();
    }

    let absPath: string;
    try {
      absPath = resolveContainedPath(config.romsDir, game.relPath);
    } catch {
      return reply.code(403).send({ error: 'INVALID_ROM_PATH' });
    }

    if (!fs.existsSync(absPath)) {
      return reply.code(404).send({ error: 'ROM_FILE_MISSING' });
    }

    reply
      .header('Content-Type', 'application/octet-stream')
      .header('Cache-Control', 'private, max-age=3600')
      .header('ETag', etag)
      .header('X-Rom-Filename', encodeURIComponent(game.fileName));

    if (path.extname(absPath).toLowerCase() === '.zip') {
      const entry = await findRomInZip(absPath, ALL_ENABLED_EXTENSIONS);
      if (!entry) {
        return reply.code(404).send({ error: 'ROM_NOT_FOUND_IN_ZIP' });
      }
      const romBuffer = await extractZipEntryToMemory(absPath, entry);
      return reply.send(romBuffer);
    }

    const stream = fs.createReadStream(absPath);
    return reply.send(stream);
  });

  app.get('/api/games/:id/art/:type', async (request, reply) => {
    const { id, type } = request.params as { id: string; type: string };
    if (!isValidUuid(id) || (type !== 'box' && type !== 'cart')) {
      return reply.code(400).send({ error: 'INVALID_REQUEST' });
    }

    const game = db.select().from(games).where(eq(games.id, id)).get();
    if (!game) {
      return reply.code(404).send({ error: 'GAME_NOT_FOUND' });
    }

    const artPath = type === 'box' ? game.boxArtPath : game.cartArtPath;
    if (!artPath || !fs.existsSync(artPath)) {
      return reply.code(404).send({ error: 'ART_NOT_FOUND' });
    }

    let safePath: string;
    try {
      safePath = assertPathInside(path.join(config.dataDir, 'artwork'), artPath);
    } catch {
      return reply.code(403).send({ error: 'INVALID_ART_PATH' });
    }

    const ext = path.extname(safePath).toLowerCase();
    const mime =
      ext === '.webp' ? 'image/webp' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';

    const buf = await fsp.readFile(safePath);
    return reply
      .header('Content-Type', mime)
      .header('Cache-Control', 'private, max-age=86400')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .send(buf);
  });

  app.patch('/api/games/:id/metadata', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const game = db.select().from(games).where(eq(games.id, id)).get();
    if (!game) {
      return reply.code(404).send({ error: 'GAME_NOT_FOUND' });
    }

    const updates: Partial<typeof games.$inferInsert> = {
      metadataLocked: true,
    };

    if (request.isMultipart()) {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === 'file') {
          if (part.fieldname !== 'boxArt' && part.fieldname !== 'cartArt') {
            await part.toBuffer();
            continue;
          }
          const buf = await part.toBuffer();
          if (buf.length > 8 * 1024 * 1024) {
            return reply.code(400).send({ error: 'ART_TOO_LARGE' });
          }
          const detected = detectImageExtAndMime(buf);
          if (!detected) {
            return reply.code(400).send({ error: 'INVALID_IMAGE_FORMAT' });
          }
          const fileName = part.fieldname === 'boxArt' ? `box${detected.ext}` : `cart${detected.ext}`;
          const destPath = resolveContainedPath(config.dataDir, 'artwork', id, fileName);
          await atomicWriteFile(destPath, buf);
          if (part.fieldname === 'boxArt') updates.boxArtPath = destPath;
          else updates.cartArtPath = destPath;
        } else {
          const val = String(part.value ?? '').trim();
          if (part.fieldname === 'title' && val) updates.title = val.slice(0, 160);
          if (part.fieldname === 'genre' && val) updates.genre = val.slice(0, 48);
          if (part.fieldname === 'developer') updates.developer = val ? val.slice(0, 100) : null;
          if (part.fieldname === 'releaseYear') {
            const yr = val ? Number(val) : null;
            updates.releaseYear = yr && Number.isInteger(yr) ? yr : null;
          }
        }
      }
    } else {
      const parsed = metadataPatchSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_BODY', details: parsed.error.flatten() });
      }
      if (parsed.data.title !== undefined) updates.title = parsed.data.title;
      if (parsed.data.genre !== undefined) updates.genre = parsed.data.genre;
      if (parsed.data.releaseYear !== undefined) updates.releaseYear = parsed.data.releaseYear;
      if (parsed.data.developer !== undefined) updates.developer = parsed.data.developer;
    }

    db.update(games).set(updates).where(eq(games.id, id)).run();
    const updated = db.select().from(games).where(eq(games.id, id)).get()!;

    recordAudit({
      actorEmail: request.authUser!.email,
      action: 'GAME_METADATA_UPDATE',
      targetType: 'game',
      targetId: id,
      details: `Locked metadata for "${updated.title}"`,
    });

    return {
      id: updated.id,
      title: updated.title,
      genre: updated.genre,
      releaseYear: updated.releaseYear,
      developer: updated.developer,
      hasBoxArt: Boolean(updated.boxArtPath && fs.existsSync(updated.boxArtPath)),
      hasCartArt: Boolean(updated.cartArtPath && fs.existsSync(updated.cartArtPath)),
      metadataLocked: updated.metadataLocked,
    };
  });
}
