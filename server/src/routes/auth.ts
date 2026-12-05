import type { FastifyInstance } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { profiles } from '../db/schema.js';

export function serializeProfile(p: typeof profiles.$inferSelect) {
  return {
    id: p.id,
    ownerUserId: p.ownerUserId,
    displayName: p.displayName,
    avatarKey: p.avatarKey,
    accentColor: p.accentColor,
    profileRole: p.profileRole,
    isKidLocked: p.isKidLocked,
    allowCheatsWhenLocked: p.allowCheatsWhenLocked,
    hasPin: Boolean(p.pinHash),
    storageMode: p.storageMode,
    createdAt: p.createdAt,
  };
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/auth/me', async (request) => {
    const user = request.authUser!;
    const ownedProfiles = db
      .select()
      .from(profiles)
      .where(eq(profiles.ownerUserId, user.id))
      .orderBy(asc(profiles.createdAt))
      .all();
    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
      authMode: user.authMode,
      profiles: ownedProfiles.map(serializeProfile),
    };
  });
}
