import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import { cheats, games, profileCheatStates } from '../db/schema.js';
import { requireOwnedProfile } from '../plugins/auth.js';
import { parseLibretroCht } from '../services/cheats.js';
import { isValidUuid } from '../utils/fs.js';

const createCheatSchema = z.object({
  name: z.string().trim().min(1).max(120),
  format: z.string().trim().min(1).max(40),
  code: z.string().trim().min(1).max(2000),
  requiresReboot: z.boolean().default(false),
});

const toggleCheatSchema = z.object({
  enabled: z.boolean(),
});

const importChtSchema = z.object({
  content: z.string().min(1).max(512 * 1024),
});

export async function cheatsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/games/:id/cheats', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { profileId } = request.query as { profileId?: string };

    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const rows = db
      .select()
      .from(cheats)
      .where(eq(cheats.gameId, id))
      .orderBy(asc(cheats.source), asc(cheats.name))
      .all();

    const stateMap = new Map<string, boolean>();
    if (profileId && isValidUuid(profileId)) {
      if (!requireOwnedProfile(request, reply, profileId)) return;
      const states = db
        .select()
        .from(profileCheatStates)
        .where(eq(profileCheatStates.profileId, profileId))
        .all();
      for (const s of states) stateMap.set(s.cheatId, s.enabled);
    }

    return {
      cheats: rows.map((c) => ({
        id: c.id,
        gameId: c.gameId,
        source: c.source,
        name: c.name,
        format: c.format,
        code: c.code,
        requiresReboot: c.requiresReboot,
        createdBy: c.createdBy,
        enabled: stateMap.get(c.id) ?? false,
      })),
    };
  });

  app.post('/api/games/:id/cheats', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const game = db.select().from(games).where(eq(games.id, id)).get();
    if (!game) {
      return reply.code(404).send({ error: 'GAME_NOT_FOUND' });
    }

    const parsed = createCheatSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY', details: parsed.error.flatten() });
    }

    const cheatId = crypto.randomUUID();
    const now = Date.now();
    db.insert(cheats)
      .values({
        id: cheatId,
        gameId: id,
        source: 'custom',
        name: parsed.data.name,
        format: parsed.data.format,
        code: parsed.data.code,
        requiresReboot: parsed.data.requiresReboot,
        createdBy: request.authUser!.email,
        createdAt: now,
      })
      .run();

    return reply.code(201).send({
      id: cheatId,
      gameId: id,
      source: 'custom',
      name: parsed.data.name,
      format: parsed.data.format,
      code: parsed.data.code,
      requiresReboot: parsed.data.requiresReboot,
      createdBy: request.authUser!.email,
      enabled: false,
    });
  });

  app.post('/api/games/:id/cheats/import', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const game = db.select().from(games).where(eq(games.id, id)).get();
    if (!game) {
      return reply.code(404).send({ error: 'GAME_NOT_FOUND' });
    }

    const parsed = importChtSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY' });
    }

    const entries = parseLibretroCht(parsed.data.content, game.systemId);
    if (entries.length === 0) {
      return reply.code(400).send({
        error: 'NO_CHEATS_FOUND',
        message: 'No valid Libretro .cht entries found in uploaded content.',
      });
    }

    const now = Date.now();
    let imported = 0;
    for (const item of entries.slice(0, 250)) {
      db.insert(cheats)
        .values({
          id: crypto.randomUUID(),
          gameId: id,
          source: 'libretro_db',
          name: item.name.slice(0, 120),
          format: item.format,
          code: item.code.slice(0, 2000),
          requiresReboot: item.requiresReboot,
          createdBy: request.authUser!.email,
          createdAt: now,
        })
        .run();
      imported += 1;
    }

    return reply.code(201).send({ ok: true, imported });
  });

  app.put('/api/profiles/:profileId/cheats/:cheatId', async (request, reply) => {
    const { profileId, cheatId } = request.params as { profileId: string; cheatId: string };
    if (!isValidUuid(profileId) || !isValidUuid(cheatId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const profile = requireOwnedProfile(request, reply, profileId);
    if (!profile) return;

    if (profile.isKidLocked && !profile.allowCheatsWhenLocked && request.authUser?.role !== 'admin') {
      return reply.code(403).send({
        error: 'KID_LOCKED',
        message: 'Cheats are disabled for this Kid-Locked profile.',
      });
    }

    const cheat = db.select().from(cheats).where(eq(cheats.id, cheatId)).get();
    if (!cheat) {
      return reply.code(404).send({ error: 'CHEAT_NOT_FOUND' });
    }

    const parsed = toggleCheatSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY' });
    }

    const existing = db
      .select()
      .from(profileCheatStates)
      .where(
        and(
          eq(profileCheatStates.profileId, profileId),
          eq(profileCheatStates.cheatId, cheatId),
        ),
      )
      .get();

    if (existing) {
      db.update(profileCheatStates)
        .set({ enabled: parsed.data.enabled })
        .where(eq(profileCheatStates.id, existing.id))
        .run();
    } else {
      db.insert(profileCheatStates)
        .values({
          id: crypto.randomUUID(),
          profileId,
          cheatId,
          enabled: parsed.data.enabled,
        })
        .run();
    }

    return { ok: true, cheatId, enabled: parsed.data.enabled };
  });

  app.delete('/api/cheats/:cheatId', async (request, reply) => {
    const { cheatId } = request.params as { cheatId: string };
    if (!isValidUuid(cheatId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const existing = db.select().from(cheats).where(eq(cheats.id, cheatId)).get();
    if (!existing) {
      return reply.code(404).send({ error: 'CHEAT_NOT_FOUND' });
    }

    if (existing.source !== 'custom' && request.authUser?.role !== 'admin') {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Only admins can delete built-in Libretro database cheats.',
      });
    }

    db.delete(cheats).where(eq(cheats.id, cheatId)).run();
    return { ok: true, id: cheatId };
  });
}
