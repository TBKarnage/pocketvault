import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import type { PatchFormat } from '../../../shared/systems.config.js';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { games, mods } from '../db/schema.js';
import { requireAdmin, requireOwnedProfile } from '../plugins/auth.js';
import { recordAudit } from '../services/audit.js';
import {
  assertPathInside,
  atomicWriteFile,
  isValidUuid,
  resolveContainedPath,
  safeUnlink,
} from '../utils/fs.js';

function validatePatchFormatAndMagic(fileName: string, buf: Buffer): PatchFormat | null {
  const ext = path.extname(fileName).toLowerCase();
  if (buf.length < 5) return null;

  if (ext === '.ips') {
    const header = buf.subarray(0, 5).toString('ascii');
    if (header === 'PATCH' || header === 'IPS32') return 'ips';
    return null;
  }
  if (ext === '.bps') {
    if (buf.subarray(0, 4).toString('ascii') === 'BPS1') return 'bps';
    return null;
  }
  if (ext === '.ups') {
    if (buf.subarray(0, 4).toString('ascii') === 'UPS1') return 'ups';
    return null;
  }
  if (ext === '.xdelta' || ext === '.vcdiff') {
    // RFC 3284 VCDIFF magic bytes: 0xD6 0xC3 0xC4 0x00
    if (buf[0] === 0xd6 && buf[1] === 0xc3 && buf[2] === 0xc4) return 'xdelta';
    return null;
  }
  return null;
}

export async function modsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/games/:id/mods', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const rows = db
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

    return { mods: rows };
  });

  app.post('/api/games/:id/mods', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const game = db.select().from(games).where(eq(games.id, id)).get();
    if (!game) {
      return reply.code(404).send({ error: 'GAME_NOT_FOUND' });
    }

    if (!request.isMultipart()) {
      return reply.code(400).send({ error: 'MULTIPART_REQUIRED' });
    }

    let name = '';
    let description = '';
    let profileId = '';
    let patchFileName = '';
    let patchBuf: Buffer | null = null;

    const parts = request.parts();
    for await (const part of parts) {
      if (part.type === 'file') {
        const buf = await part.toBuffer();
        if (buf.length > config.maxModUploadBytes) {
          return reply.code(413).send({
            error: 'MOD_TOO_LARGE',
            message: 'Patch file exceeds 32 MB limit.',
          });
        }
        patchFileName = part.filename || '';
        patchBuf = buf;
      } else {
        const val = String(part.value ?? '').trim();
        if (part.fieldname === 'name') name = val;
        if (part.fieldname === 'description') description = val;
        if (part.fieldname === 'profileId') profileId = val;
      }
    }

    // Enforce profile ownership + Kid-Lock
    if (profileId && isValidUuid(profileId)) {
      const profile = requireOwnedProfile(request, reply, profileId);
      if (!profile) return;
      if (profile.isKidLocked && request.authUser?.role !== 'admin') {
        return reply.code(403).send({
          error: 'KID_LOCKED',
          message: 'Uploading mods is disabled on Kid-Locked profiles.',
        });
      }
    }

    if (!patchBuf || !patchFileName) {
      return reply.code(400).send({ error: 'PATCH_FILE_REQUIRED' });
    }

    const format = validatePatchFormatAndMagic(patchFileName, patchBuf);
    if (!format) {
      return reply.code(400).send({
        error: 'INVALID_PATCH_FILE',
        message:
          'Unsupported or invalid patch file. Allowed formats: .ips (PATCH), .bps (BPS1), .ups (UPS1), .xdelta (VCDIFF).',
      });
    }

    const modId = crypto.randomUUID();
    const safeName = (name || path.basename(patchFileName, path.extname(patchFileName))).slice(
      0,
      120,
    );
    const destPath = resolveContainedPath(config.modsDir, id, `${modId}.${format}`);
    await atomicWriteFile(destPath, patchBuf);

    const now = Date.now();
    db.insert(mods)
      .values({
        id: modId,
        gameId: id,
        name: safeName,
        description: description.slice(0, 500),
        patchFormat: format,
        filePath: destPath,
        fileSize: patchBuf.length,
        uploadedBy: request.authUser!.email,
        createdAt: now,
      })
      .run();

    recordAudit({
      actorEmail: request.authUser!.email,
      action: 'MOD_UPLOAD',
      targetType: 'mod',
      targetId: modId,
      details: `Uploaded ${format.toUpperCase()} mod "${safeName}" for "${game.title}"`,
    });

    return reply.code(201).send({
      id: modId,
      gameId: id,
      name: safeName,
      description: description.slice(0, 500),
      patchFormat: format,
      fileSize: patchBuf.length,
      uploadedBy: request.authUser!.email,
      createdAt: now,
    });
  });

  app.get('/api/mods/:modId/download', async (request, reply) => {
    const { modId } = request.params as { modId: string };
    if (!isValidUuid(modId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const mod = db.select().from(mods).where(eq(mods.id, modId)).get();
    if (!mod) {
      return reply.code(404).send({ error: 'MOD_NOT_FOUND' });
    }

    let safePath: string;
    try {
      safePath = assertPathInside(config.modsDir, mod.filePath);
    } catch {
      return reply.code(403).send({ error: 'INVALID_MOD_PATH' });
    }

    if (!fs.existsSync(safePath)) {
      return reply.code(404).send({ error: 'MOD_FILE_MISSING' });
    }

    reply
      .header('Content-Type', 'application/octet-stream')
      .header('Cache-Control', 'private, max-age=3600')
      .header('X-Patch-Format', mod.patchFormat);

    return reply.send(fs.createReadStream(safePath));
  });

  app.delete('/api/mods/:modId', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { modId } = request.params as { modId: string };
    if (!isValidUuid(modId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const mod = db.select().from(mods).where(eq(mods.id, modId)).get();
    if (!mod) {
      return reply.code(404).send({ error: 'MOD_NOT_FOUND' });
    }

    try {
      const safePath = assertPathInside(config.modsDir, mod.filePath);
      await safeUnlink(safePath);
    } catch {
      // ignore missing file
    }

    db.delete(mods).where(eq(mods.id, modId)).run();
    recordAudit({
      actorEmail: request.authUser!.email,
      action: 'MOD_DELETE',
      targetType: 'mod',
      targetId: modId,
      details: `Deleted mod "${mod.name}"`,
    });

    return { ok: true, id: modId };
  });
}
