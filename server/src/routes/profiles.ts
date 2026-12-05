import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import {
  games,
  profileGameStats,
  profilePreferences,
  profiles,
} from '../db/schema.js';
import { requireAdmin } from '../plugins/auth.js';
import { recordAudit } from '../services/audit.js';
import { isValidUuid } from '../utils/fs.js';
import { hashPin, verifyPin } from '../utils/pin.js';
import { serializeProfile } from './auth.js';

const createProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(32),
  avatarKey: z.string().trim().min(1).max(32).default('gba'),
  accentColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default('#6366f1'),
  isKidLocked: z.boolean().default(false),
  allowCheatsWhenLocked: z.boolean().default(true),
  pin: z.string().regex(/^\d{4}$/).optional().nullable(),
  storageMode: z.enum(['server', 'local', 'hybrid']).default('server'),
});

const updateProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(32).optional(),
  avatarKey: z.string().trim().min(1).max(32).optional(),
  accentColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  isKidLocked: z.boolean().optional(),
  allowCheatsWhenLocked: z.boolean().optional(),
  pin: z.string().regex(/^\d{4}$/).optional().nullable(),
  clearPin: z.boolean().optional(),
  storageMode: z.enum(['server', 'local', 'hybrid']).optional(),
});

const verifyPinSchema = z.object({
  pin: z.string().regex(/^\d{4}$/),
});

const preferencesPutSchema = z.object({
  deviceClass: z.enum(['desktop', 'tablet', 'mobile']),
  layoutJson: z.unknown().optional(),
  videoJson: z.unknown().optional(),
  gamepadMapJson: z.unknown().optional(),
});

const statsUpdateSchema = z.object({
  isFavorite: z.boolean().optional(),
  touchLastPlayed: z.boolean().optional(),
  lastModId: z.string().nullable().optional(),
  addPlayTimeSeconds: z.number().int().min(0).max(86400).optional(),
});

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/profiles', async (request, reply) => {
    const user = request.authUser!;
    const parsed = createProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY', details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const id = crypto.randomUUID();
    const now = Date.now();

    db.insert(profiles)
      .values({
        id,
        ownerUserId: user.id,
        displayName: data.displayName,
        avatarKey: data.avatarKey,
        accentColor: data.accentColor,
        isKidLocked: data.isKidLocked,
        allowCheatsWhenLocked: data.allowCheatsWhenLocked,
        pinHash: data.pin ? hashPin(data.pin) : null,
        storageMode: data.storageMode,
        createdAt: now,
      })
      .run();

    const created = db.select().from(profiles).where(eq(profiles.id, id)).get()!;
    recordAudit({
      actorEmail: user.email,
      action: 'PROFILE_CREATE',
      targetType: 'profile',
      targetId: id,
      details: `Created profile "${data.displayName}" (kidLocked=${data.isKidLocked})`,
    });

    return reply.code(201).send(serializeProfile(created));
  });

  app.patch('/api/profiles/:id', async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const existing = db.select().from(profiles).where(eq(profiles.id, id)).get();
    if (!existing) {
      return reply.code(404).send({ error: 'PROFILE_NOT_FOUND' });
    }

    if (user.role !== 'admin' && existing.ownerUserId !== user.id) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const parsed = updateProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY', details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const updates: Partial<typeof profiles.$inferInsert> = {};

    if (data.displayName !== undefined) updates.displayName = data.displayName;
    if (data.avatarKey !== undefined) updates.avatarKey = data.avatarKey;
    if (data.accentColor !== undefined) updates.accentColor = data.accentColor;
    if (data.storageMode !== undefined) updates.storageMode = data.storageMode;

    // Only admin or profile owner can change Kid-Lock & PIN settings
    if (data.isKidLocked !== undefined) updates.isKidLocked = data.isKidLocked;
    if (data.allowCheatsWhenLocked !== undefined) {
      updates.allowCheatsWhenLocked = data.allowCheatsWhenLocked;
    }
    if (data.clearPin) {
      updates.pinHash = null;
    } else if (data.pin) {
      updates.pinHash = hashPin(data.pin);
    }

    if (Object.keys(updates).length > 0) {
      db.update(profiles).set(updates).where(eq(profiles.id, id)).run();
    }

    const updated = db.select().from(profiles).where(eq(profiles.id, id)).get()!;
    recordAudit({
      actorEmail: user.email,
      action: 'PROFILE_UPDATE',
      targetType: 'profile',
      targetId: id,
      details: `Updated profile "${updated.displayName}"`,
    });

    return serializeProfile(updated);
  });

  app.delete('/api/profiles/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const existing = db.select().from(profiles).where(eq(profiles.id, id)).get();
    if (!existing) {
      return reply.code(404).send({ error: 'PROFILE_NOT_FOUND' });
    }

    const all = db.select().from(profiles).all();
    if (all.length <= 1) {
      return reply.code(400).send({
        error: 'LAST_PROFILE',
        message: 'Cannot delete the last remaining family profile.',
      });
    }

    db.delete(profiles).where(eq(profiles.id, id)).run();
    recordAudit({
      actorEmail: request.authUser!.email,
      action: 'PROFILE_DELETE',
      targetType: 'profile',
      targetId: id,
      details: `Deleted profile "${existing.displayName}"`,
    });

    return { ok: true, id };
  });

  app.post('/api/profiles/:id/verify-pin', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const existing = db.select().from(profiles).where(eq(profiles.id, id)).get();
    if (!existing) {
      return reply.code(404).send({ error: 'PROFILE_NOT_FOUND' });
    }

    if (!existing.pinHash) {
      return { valid: true };
    }

    const parsed = verifyPinSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_PIN_FORMAT' });
    }

    const valid = verifyPin(parsed.data.pin, existing.pinHash);
    if (!valid) {
      return reply.code(401).send({ valid: false, error: 'WRONG_PIN' });
    }

    return { valid: true };
  });

  app.get('/api/profiles/:profileId/preferences', async (request, reply) => {
    const { profileId } = request.params as { profileId: string };
    const { deviceClass = 'desktop' } = request.query as { deviceClass?: string };
    if (!isValidUuid(profileId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }
    if (!['desktop', 'tablet', 'mobile'].includes(deviceClass)) {
      return reply.code(400).send({ error: 'INVALID_DEVICE_CLASS' });
    }

    const pref = db
      .select()
      .from(profilePreferences)
      .where(
        and(
          eq(profilePreferences.profileId, profileId),
          eq(profilePreferences.deviceClass, deviceClass as 'desktop' | 'tablet' | 'mobile'),
        ),
      )
      .get();

    return {
      profileId,
      deviceClass,
      layoutJson: pref?.layoutJson ? JSON.parse(pref.layoutJson) : null,
      videoJson: pref?.videoJson ? JSON.parse(pref.videoJson) : null,
      gamepadMapJson: pref?.gamepadMapJson ? JSON.parse(pref.gamepadMapJson) : null,
      updatedAt: pref?.updatedAt ?? null,
    };
  });

  app.put('/api/profiles/:profileId/preferences', async (request, reply) => {
    const { profileId } = request.params as { profileId: string };
    if (!isValidUuid(profileId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const profile = db.select().from(profiles).where(eq(profiles.id, profileId)).get();
    if (!profile) {
      return reply.code(404).send({ error: 'PROFILE_NOT_FOUND' });
    }

    const parsed = preferencesPutSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY', details: parsed.error.flatten() });
    }

    const { deviceClass, layoutJson, videoJson, gamepadMapJson } = parsed.data;

    // Kid-Lock blocks modifying layout overrides unless user is Admin
    if (profile.isKidLocked && layoutJson !== undefined && request.authUser?.role !== 'admin') {
      return reply.code(403).send({
        error: 'KID_LOCKED',
        message: 'Layout editing is disabled on Kid-Locked profiles.',
      });
    }

    const existing = db
      .select()
      .from(profilePreferences)
      .where(
        and(
          eq(profilePreferences.profileId, profileId),
          eq(profilePreferences.deviceClass, deviceClass),
        ),
      )
      .get();

    const now = Date.now();
    if (existing) {
      db.update(profilePreferences)
        .set({
          layoutJson:
            layoutJson !== undefined ? JSON.stringify(layoutJson) : existing.layoutJson,
          videoJson: videoJson !== undefined ? JSON.stringify(videoJson) : existing.videoJson,
          gamepadMapJson:
            gamepadMapJson !== undefined
              ? JSON.stringify(gamepadMapJson)
              : existing.gamepadMapJson,
          updatedAt: now,
        })
        .where(eq(profilePreferences.id, existing.id))
        .run();
    } else {
      db.insert(profilePreferences)
        .values({
          id: crypto.randomUUID(),
          profileId,
          deviceClass,
          layoutJson: layoutJson !== undefined ? JSON.stringify(layoutJson) : null,
          videoJson: videoJson !== undefined ? JSON.stringify(videoJson) : null,
          gamepadMapJson: gamepadMapJson !== undefined ? JSON.stringify(gamepadMapJson) : null,
          updatedAt: now,
        })
        .run();
    }

    return { ok: true, updatedAt: now };
  });

  app.post('/api/profiles/:profileId/stats/:gameId', async (request, reply) => {
    const { profileId, gameId } = request.params as { profileId: string; gameId: string };
    if (!isValidUuid(profileId) || !isValidUuid(gameId)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const game = db.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) {
      return reply.code(404).send({ error: 'GAME_NOT_FOUND' });
    }

    const parsed = statsUpdateSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY', details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const existing = db
      .select()
      .from(profileGameStats)
      .where(and(eq(profileGameStats.profileId, profileId), eq(profileGameStats.gameId, gameId)))
      .get();

    const now = Date.now();
    if (existing) {
      db.update(profileGameStats)
        .set({
          isFavorite: data.isFavorite !== undefined ? data.isFavorite : existing.isFavorite,
          lastPlayedAt: data.touchLastPlayed ? now : existing.lastPlayedAt,
          lastModId: data.lastModId !== undefined ? data.lastModId : existing.lastModId,
          playTimeSeconds: existing.playTimeSeconds + (data.addPlayTimeSeconds ?? 0),
        })
        .where(eq(profileGameStats.id, existing.id))
        .run();
    } else {
      db.insert(profileGameStats)
        .values({
          id: crypto.randomUUID(),
          profileId,
          gameId,
          isFavorite: data.isFavorite ?? false,
          lastPlayedAt: data.touchLastPlayed ? now : null,
          lastModId: data.lastModId ?? null,
          playTimeSeconds: data.addPlayTimeSeconds ?? 0,
        })
        .run();
    }

    const updated = db
      .select()
      .from(profileGameStats)
      .where(and(eq(profileGameStats.profileId, profileId), eq(profileGameStats.gameId, gameId)))
      .get();

    return updated;
  });
}
