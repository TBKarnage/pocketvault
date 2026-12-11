import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import {
  games,
  profileGameStats,
  profilePreferences,
  profiles,
} from '../db/schema.js';
import { requireOwnedProfile } from '../plugins/auth.js';
import { recordAudit } from '../services/audit.js';
import { isValidUuid } from '../utils/fs.js';
import { hashPin, verifyPin } from '../utils/pin.js';
import { serializeProfile } from './auth.js';

const profileRoleEnum = z.enum(['admin', 'regular', 'kids']);

const createProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(32),
  avatarKey: z.string().trim().min(1).max(32).default('gba'),
  accentColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default('#6366f1'),
  profileRole: profileRoleEnum.optional(),
  isKidLocked: z.boolean().optional(),
  allowCheatsWhenLocked: z.boolean().default(true),
  pin: z.string().regex(/^\d{4}$/).optional().nullable(),
  storageMode: z.enum(['server', 'local', 'hybrid']).default('server'),
});

const updateProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(32).optional(),
  avatarKey: z.string().trim().min(1).max(32).optional(),
  accentColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  profileRole: profileRoleEnum.optional(),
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
  deviceClass: z.enum(['desktop', 'tablet', 'mobile', 'tv']),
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
  app.get('/api/profiles', async (request) => {
    const user = request.authUser!;
    const owned = db
      .select()
      .from(profiles)
      .where(eq(profiles.ownerUserId, user.id))
      .orderBy(asc(profiles.createdAt))
      .all();
    return { profiles: owned.map(serializeProfile) };
  });

  app.post('/api/profiles', async (request, reply) => {
    const user = request.authUser!;
    const parsed = createProfileSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY', details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const resolvedRole: 'admin' | 'regular' | 'kids' =
      data.profileRole ?? (data.isKidLocked ? 'kids' : 'regular');

    if (resolvedRole === 'admin' && user.role !== 'admin') {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Only admin accounts can create admin profiles.',
      });
    }

    const resolvedKidLocked = resolvedRole === 'kids';
    const id = crypto.randomUUID();
    const now = Date.now();

    db.insert(profiles)
      .values({
        id,
        ownerUserId: user.id,
        displayName: data.displayName,
        avatarKey: data.avatarKey,
        accentColor: data.accentColor,
        profileRole: resolvedRole,
        isKidLocked: resolvedKidLocked,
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
      details: `Created profile "${data.displayName}" (role=${resolvedRole})`,
    });

    return reply.code(201).send(serializeProfile(created));
  });

  app.patch('/api/profiles/:id', async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const existing = requireOwnedProfile(request, reply, id);
    if (!existing) return;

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

    if (data.profileRole !== undefined) {
      if (data.profileRole === 'admin' && user.role !== 'admin') {
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: 'Only admin accounts can assign the admin role.',
        });
      }
      updates.profileRole = data.profileRole;
      updates.isKidLocked = data.profileRole === 'kids';
    } else if (data.isKidLocked !== undefined) {
      updates.isKidLocked = data.isKidLocked;
      if (data.isKidLocked) {
        updates.profileRole = 'kids';
      } else if (existing.profileRole === 'kids') {
        updates.profileRole = 'regular';
      }
    }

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
      details: `Updated profile "${updated.displayName}" (role=${updated.profileRole})`,
    });

    return serializeProfile(updated);
  });

  app.delete('/api/profiles/:id', async (request, reply) => {
    const user = request.authUser!;
    const { id } = request.params as { id: string };
    if (!isValidUuid(id)) {
      return reply.code(400).send({ error: 'INVALID_ID' });
    }

    const existing = requireOwnedProfile(request, reply, id);
    if (!existing) return;

    const owned = db
      .select({ id: profiles.id })
      .from(profiles)
      .where(eq(profiles.ownerUserId, user.id))
      .all();
    if (owned.length <= 1) {
      return reply.code(400).send({
        error: 'LAST_PROFILE',
        message: 'Cannot delete your last remaining profile.',
      });
    }

    db.delete(profiles).where(eq(profiles.id, id)).run();
    recordAudit({
      actorEmail: user.email,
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

    const existing = requireOwnedProfile(request, reply, id);
    if (!existing) return;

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
    if (!['desktop', 'tablet', 'mobile', 'tv'].includes(deviceClass)) {
      return reply.code(400).send({ error: 'INVALID_DEVICE_CLASS' });
    }

    if (!requireOwnedProfile(request, reply, profileId)) return;

    const pref = db
      .select()
      .from(profilePreferences)
      .where(
        and(
          eq(profilePreferences.profileId, profileId),
          eq(
            profilePreferences.deviceClass,
            deviceClass as 'desktop' | 'tablet' | 'mobile' | 'tv',
          ),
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

    const profile = requireOwnedProfile(request, reply, profileId);
    if (!profile) return;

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

    if (!requireOwnedProfile(request, reply, profileId)) return;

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
