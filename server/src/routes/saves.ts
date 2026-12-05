import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { games, mods, saves } from '../db/schema.js';
import { requireOwnedProfile } from '../plugins/auth.js';
import { recordAudit } from '../services/audit.js';
import {
  assertPathInside,
  atomicWriteFile,
  isValidUuid,
  resolveContainedPath,
  safeUnlink,
} from '../utils/fs.js';
import { buildZipBuffer } from '../utils/zip.js';

const renameSaveSchema = z.object({
  customLabel: z.string().trim().max(80).nullable(),
});

function serializeSave(sv: typeof saves.$inferSelect) {
  return {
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
  };
}

export async function savesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/profiles/:profileId/saves', async (request, reply) => {
    const { profileId } = request.params as { profileId: string };
    const { gameId, modId } = request.query as { gameId?: string; modId?: string };

    if (!isValidUuid(profileId)) {
      return reply.code(400).send({ error: 'INVALID_PROFILE_ID' });
    }

    if (!requireOwnedProfile(request, reply, profileId)) return;

    const conditions = [eq(saves.profileId, profileId)];
    if (gameId) {
      if (!isValidUuid(gameId)) return reply.code(400).send({ error: 'INVALID_GAME_ID' });
      conditions.push(eq(saves.gameId, gameId));
    }
    if (modId !== undefined) {
      if (modId === '' || modId === 'vanilla' || modId === 'null') {
        conditions.push(isNull(saves.modId));
      } else {
        if (!isValidUuid(modId)) return reply.code(400).send({ error: 'INVALID_MOD_ID' });
        conditions.push(eq(saves.modId, modId));
      }
    }

    const rows = db
      .select()
      .from(saves)
      .where(and(...conditions))
      .orderBy(desc(saves.updatedAt))
      .all();

    return { saves: rows.map(serializeSave) };
  });

  app.get('/api/saves/:saveId/file', async (request, reply) => {
    const { saveId } = request.params as { saveId: string };
    if (!isValidUuid(saveId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const sv = db.select().from(saves).where(eq(saves.id, saveId)).get();
    if (!sv) {
      return reply.code(404).send({ error: 'SAVE_NOT_FOUND' });
    }

    if (!requireOwnedProfile(request, reply, sv.profileId)) return;

    let safePath: string;
    try {
      safePath = assertPathInside(config.savesDir, sv.filePath);
    } catch {
      return reply.code(403).send({ error: 'INVALID_SAVE_PATH' });
    }

    if (!fs.existsSync(safePath)) {
      return reply.code(404).send({ error: 'SAVE_FILE_MISSING' });
    }

    reply
      .header('Content-Type', 'application/octet-stream')
      .header('Cache-Control', 'no-store');
    return reply.send(fs.createReadStream(safePath));
  });

  app.get('/api/saves/:saveId/thumbnail', async (request, reply) => {
    const { saveId } = request.params as { saveId: string };
    if (!isValidUuid(saveId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const sv = db.select().from(saves).where(eq(saves.id, saveId)).get();
    if (!sv || !sv.thumbnailPath) {
      return reply.code(404).send({ error: 'THUMBNAIL_NOT_FOUND' });
    }

    if (!requireOwnedProfile(request, reply, sv.profileId)) return;

    let safePath: string;
    try {
      safePath = assertPathInside(config.savesDir, sv.thumbnailPath);
    } catch {
      return reply.code(403).send({ error: 'INVALID_THUMBNAIL_PATH' });
    }

    if (!fs.existsSync(safePath)) {
      return reply.code(404).send({ error: 'THUMBNAIL_FILE_MISSING' });
    }

    const buf = await fsp.readFile(safePath);
    return reply
      .header('Content-Type', 'image/png')
      .header('Cache-Control', 'private, max-age=3600')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .send(buf);
  });

  app.put('/api/profiles/:profileId/saves', async (request, reply) => {
    const { profileId } = request.params as { profileId: string };
    if (!isValidUuid(profileId)) {
      return reply.code(400).send({ error: 'INVALID_PROFILE_ID' });
    }

    const profile = requireOwnedProfile(request, reply, profileId);
    if (!profile) return;

    if (!request.isMultipart()) {
      return reply.code(400).send({ error: 'MULTIPART_REQUIRED' });
    }

    let gameId = '';
    let modId: string | null = null;
    let saveType: 'sram' | 'state' | 'autosave' = 'sram';
    let slotIndex: number | null = null;
    let customLabel: string | null = null;
    let fileBuf: Buffer | null = null;
    let thumbBuf: Buffer | null = null;

    const parts = request.parts();
    for await (const part of parts) {
      if (part.type === 'file') {
        const buf = await part.toBuffer();
        if (buf.length > config.maxSaveUploadBytes) {
          return reply.code(413).send({ error: 'SAVE_TOO_LARGE' });
        }
        if (part.fieldname === 'file') fileBuf = buf;
        else if (part.fieldname === 'thumbnail') thumbBuf = buf;
      } else {
        const val = String(part.value ?? '').trim();
        if (part.fieldname === 'gameId') gameId = val;
        if (part.fieldname === 'modId') {
          modId = val && val !== 'vanilla' && val !== 'null' ? val : null;
        }
        if (part.fieldname === 'saveType' && (val === 'sram' || val === 'state' || val === 'autosave')) {
          saveType = val;
        }
        if (part.fieldname === 'slotIndex' && val !== '') {
          const parsedSlot = Number(val);
          if (Number.isInteger(parsedSlot) && parsedSlot >= 1 && parsedSlot <= 99) {
            slotIndex = parsedSlot;
          }
        }
        if (part.fieldname === 'customLabel') {
          customLabel = val ? val.slice(0, 80) : null;
        }
      }
    }

    if (!gameId || !isValidUuid(gameId)) {
      return reply.code(400).send({ error: 'INVALID_GAME_ID' });
    }
    if (modId && !isValidUuid(modId)) {
      return reply.code(400).send({ error: 'INVALID_MOD_ID' });
    }
    if (!fileBuf || fileBuf.length === 0) {
      return reply.code(400).send({ error: 'SAVE_FILE_REQUIRED' });
    }

    const game = db.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) {
      return reply.code(404).send({ error: 'GAME_NOT_FOUND' });
    }
    if (modId) {
      const mod = db.select().from(mods).where(eq(mods.id, modId)).get();
      if (!mod || mod.gameId !== gameId) {
        return reply.code(404).send({ error: 'MOD_NOT_FOUND' });
      }
    }

    // Isolated namespace: /saves/<profile_id>/<game_id>__<mod_id_or_vanilla>/
    const namespaceDir = `${gameId}__${modId ?? 'vanilla'}`;
    let fileName: string;
    let thumbFileName: string | null = null;

    if (saveType === 'sram') {
      fileName = 'battery.sav';
      slotIndex = null;
    } else if (saveType === 'autosave') {
      fileName = 'autosave.state';
      thumbFileName = 'autosave.png';
      slotIndex = null;
    } else {
      const slot = slotIndex ?? 1;
      slotIndex = slot;
      fileName = `slot-${slot}.state`;
      thumbFileName = `slot-${slot}.png`;
    }

    const targetFilePath = resolveContainedPath(config.savesDir, profileId, namespaceDir, fileName);
    await atomicWriteFile(targetFilePath, fileBuf);

    let targetThumbPath: string | null = null;
    if (thumbFileName && thumbBuf && thumbBuf.length > 0) {
      targetThumbPath = resolveContainedPath(
        config.savesDir,
        profileId,
        namespaceDir,
        thumbFileName,
      );
      await atomicWriteFile(targetThumbPath, thumbBuf);
    }

    // Upsert metadata record for this (profileId, gameId, modId, saveType, slotIndex)
    const matchConditions = [
      eq(saves.profileId, profileId),
      eq(saves.gameId, gameId),
      modId ? eq(saves.modId, modId) : isNull(saves.modId),
      eq(saves.saveType, saveType),
      slotIndex !== null ? eq(saves.slotIndex, slotIndex) : isNull(saves.slotIndex),
    ];

    const existing = db
      .select()
      .from(saves)
      .where(and(...matchConditions))
      .get();

    const now = Date.now();
    let saveId: string;

    if (existing) {
      saveId = existing.id;
      db.update(saves)
        .set({
          filePath: targetFilePath,
          thumbnailPath: targetThumbPath ?? existing.thumbnailPath,
          sizeBytes: fileBuf.length,
          customLabel: customLabel !== null ? customLabel : existing.customLabel,
          updatedAt: now,
        })
        .where(eq(saves.id, existing.id))
        .run();
    } else {
      saveId = crypto.randomUUID();
      db.insert(saves)
        .values({
          id: saveId,
          profileId,
          gameId,
          modId,
          saveType,
          slotIndex,
          customLabel,
          filePath: targetFilePath,
          thumbnailPath: targetThumbPath,
          sizeBytes: fileBuf.length,
          updatedAt: now,
        })
        .run();
    }

    const saved = db.select().from(saves).where(eq(saves.id, saveId)).get()!;
    return serializeSave(saved);
  });

  app.patch('/api/saves/:saveId', async (request, reply) => {
    const { saveId } = request.params as { saveId: string };
    if (!isValidUuid(saveId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const existing = db.select().from(saves).where(eq(saves.id, saveId)).get();
    if (!existing) {
      return reply.code(404).send({ error: 'SAVE_NOT_FOUND' });
    }

    if (!requireOwnedProfile(request, reply, existing.profileId)) return;

    const parsed = renameSaveSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY', details: parsed.error.flatten() });
    }

    db.update(saves)
      .set({ customLabel: parsed.data.customLabel || null })
      .where(eq(saves.id, saveId))
      .run();

    const updated = db.select().from(saves).where(eq(saves.id, saveId)).get()!;
    return serializeSave(updated);
  });

  app.delete('/api/saves/:saveId', async (request, reply) => {
    const { saveId } = request.params as { saveId: string };
    if (!isValidUuid(saveId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const existing = db.select().from(saves).where(eq(saves.id, saveId)).get();
    if (!existing) {
      return reply.code(404).send({ error: 'SAVE_NOT_FOUND' });
    }

    const profile = requireOwnedProfile(request, reply, existing.profileId);
    if (!profile) return;

    if (profile.isKidLocked && request.authUser?.role !== 'admin') {
      return reply.code(403).send({
        error: 'KID_LOCKED',
        message: 'Deleting saves is disabled on Kid-Locked profiles.',
      });
    }

    try {
      await safeUnlink(assertPathInside(config.savesDir, existing.filePath));
    } catch {
      // ignore
    }
    if (existing.thumbnailPath) {
      try {
        await safeUnlink(assertPathInside(config.savesDir, existing.thumbnailPath));
      } catch {
        // ignore
      }
    }

    db.delete(saves).where(eq(saves.id, saveId)).run();
    recordAudit({
      actorEmail: request.authUser!.email,
      action: 'SAVE_DELETE',
      targetType: 'save',
      targetId: saveId,
      details: `Deleted ${existing.saveType} save for profile ${profile.displayName}`,
    });

    return { ok: true, id: saveId };
  });

  // Phase 6: Backup & export all server saves for a profile as a ZIP archive
  app.get('/api/profiles/:profileId/saves/export', async (request, reply) => {
    const { profileId } = request.params as { profileId: string };
    if (!isValidUuid(profileId)) {
      return reply.code(400).send({ error: 'INVALID_PROFILE_ID' });
    }

    const profile = requireOwnedProfile(request, reply, profileId);
    if (!profile) return;

    const profileSaves = db
      .select()
      .from(saves)
      .where(eq(saves.profileId, profileId))
      .all();

    const allGames = db.select().from(games).all();
    const gameTitleMap = new Map(allGames.map((g) => [g.id, g.title]));
    const allMods = db.select().from(mods).all();
    const modNameMap = new Map(allMods.map((m) => [m.id, m.name]));

    const files: Record<string, Uint8Array> = {};
    const manifest: Array<Record<string, unknown>> = [];

    for (const sv of profileSaves) {
      try {
        const safePath = assertPathInside(config.savesDir, sv.filePath);
        if (!fs.existsSync(safePath)) continue;
        const safeGame = (gameTitleMap.get(sv.gameId) || sv.gameId).replace(/[^a-zA-Z0-9._ -]/g, '_');
        const modSuffix = sv.modId
          ? `__${(modNameMap.get(sv.modId) || sv.modId).replace(/[^a-zA-Z0-9._ -]/g, '_')}`
          : '__vanilla';
        const folder = `${safeGame}${modSuffix}`;
        const baseName = path.basename(safePath);

        files[`${folder}/${baseName}`] = await fsp.readFile(safePath);
        if (sv.thumbnailPath && fs.existsSync(sv.thumbnailPath)) {
          const safeThumb = assertPathInside(config.savesDir, sv.thumbnailPath);
          files[`${folder}/${path.basename(safeThumb)}`] = await fsp.readFile(safeThumb);
        }

        manifest.push({
          gameTitle: gameTitleMap.get(sv.gameId) || sv.gameId,
          modName: sv.modId ? modNameMap.get(sv.modId) || sv.modId : null,
          saveType: sv.saveType,
          slotIndex: sv.slotIndex,
          customLabel: sv.customLabel,
          updatedAt: new Date(sv.updatedAt).toISOString(),
          file: `${folder}/${baseName}`,
        });
      } catch {
        // skip unreadable entries
      }
    }

    files['manifest.json'] = Buffer.from(
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          profile: profile.displayName,
          saveCount: manifest.length,
          saves: manifest,
        },
        null,
        2,
      ),
    );

    const zipBuf = buildZipBuffer(files);
    const safeProfileName = profile.displayName.replace(/[^a-zA-Z0-9_-]/g, '_');

    recordAudit({
      actorEmail: request.authUser!.email,
      action: 'SAVES_EXPORT',
      targetType: 'profile',
      targetId: profileId,
      details: `Exported ${manifest.length} save files for "${profile.displayName}"`,
    });

    return reply
      .header('Content-Type', 'application/zip')
      .header(
        'Content-Disposition',
        `attachment; filename="pocketvault-saves-${safeProfileName}.zip"`,
      )
      .send(zipBuf);
  });
}
