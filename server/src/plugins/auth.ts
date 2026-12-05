import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { profiles, users } from '../db/schema.js';

export interface AuthUser {
  id: string;
  email: string;
  role: 'admin' | 'member';
  authMode: 'cloudflare' | 'dev';
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

let cachedJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getCloudflareJwks(): ReturnType<typeof createRemoteJWKSet> {
  if (!cachedJwks) {
    if (!config.cfTeamDomain) {
      throw new Error('CF_TEAM_DOMAIN must be configured when AUTH_MODE=cloudflare');
    }
    const jwksUrl = new URL(`${config.cfTeamDomain}/cdn-cgi/access/certs`);
    cachedJwks = createRemoteJWKSet(jwksUrl, {
      cacheMaxAge: 10 * 60 * 1000, // 10 minutes
      cooldownDuration: 30 * 1000,
    });
  }
  return cachedJwks;
}

function upsertUserAndStarterProfile(email: string, forceAdmin = false): AuthUser {
  const normalized = email.trim().toLowerCase();
  const isAdmin =
    forceAdmin ||
    config.adminEmails.includes(normalized) ||
    config.authMode === 'dev';
  const targetRole: 'admin' | 'member' = isAdmin ? 'admin' : 'member';

  let existing = db.select().from(users).where(eq(users.email, normalized)).get();
  const now = Date.now();

  if (!existing) {
    const id = crypto.randomUUID();
    db.insert(users)
      .values({
        id,
        email: normalized,
        role: targetRole,
        createdAt: now,
      })
      .run();
    existing = { id, email: normalized, role: targetRole, createdAt: now };
  } else if (existing.role !== targetRole) {
    db.update(users).set({ role: targetRole }).where(eq(users.id, existing.id)).run();
    existing = { ...existing, role: targetRole };
  }

  // Ensure this specific user has at least one default profile on first login
  const userProfiles = db
    .select()
    .from(profiles)
    .where(eq(profiles.ownerUserId, existing.id))
    .all();

  if (userProfiles.length === 0) {
    const rawName = (normalized.split('@')[0] || 'Player 1').replace(/[._-]+/g, ' ').trim();
    const displayName = rawName
      ? rawName.charAt(0).toUpperCase() + rawName.slice(1, 24)
      : 'Player 1';
    db.insert(profiles)
      .values({
        id: crypto.randomUUID(),
        ownerUserId: existing.id,
        displayName,
        avatarKey: 'gba',
        accentColor: '#6366f1',
        profileRole: existing.role === 'admin' ? 'admin' : 'regular',
        isKidLocked: false,
        allowCheatsWhenLocked: true,
        pinHash: null,
        storageMode: 'server',
        createdAt: now,
      })
      .run();
  }

  return {
    id: existing.id,
    email: existing.email,
    role: existing.role,
    authMode: config.authMode,
  };
}

export async function verifyCloudflareRequest(request: FastifyRequest): Promise<AuthUser | null> {
  if (config.authMode === 'dev') {
    return upsertUserAndStarterProfile(config.devUserEmail, true);
  }

  const headerToken = request.headers['cf-access-jwt-assertion'];
  const cookieToken = request.cookies?.['CF_Authorization'];
  const token =
    typeof headerToken === 'string' && headerToken.trim().length > 0
      ? headerToken.trim()
      : typeof cookieToken === 'string' && cookieToken.trim().length > 0
        ? cookieToken.trim()
        : null;

  if (!token) {
    return null;
  }

  if (!config.cfTeamDomain || !config.cfAudTag) {
    request.log.error('AUTH_MODE=cloudflare requires CF_TEAM_DOMAIN and CF_AUD_TAG');
    return null;
  }

  try {
    const jwks = getCloudflareJwks();
    const { payload } = await jwtVerify(token, jwks, {
      issuer: config.cfTeamDomain,
      audience: config.cfAudTag,
      algorithms: ['RS256'],
    });

    const email = typeof payload.email === 'string' ? payload.email : null;
    if (!email) {
      request.log.warn('Cloudflare Access JWT missing email claim');
      return null;
    }

    return upsertUserAndStarterProfile(email, false);
  } catch (err) {
    request.log.warn({ err }, 'Cloudflare Access JWT verification failed');
    return null;
  }
}

export async function authMiddleware(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  // Public health check endpoint for Docker HEALTHCHECK
  if (request.url === '/api/health' || request.url.startsWith('/api/health?')) {
    return;
  }

  // Only guard /api/* routes; static frontend assets load so the Access-Required screen can render
  if (!request.url.startsWith('/api/')) {
    return;
  }

  const user = await verifyCloudflareRequest(request);
  if (!user) {
    reply.code(401).send({
      error: 'AUTH_REQUIRED',
      message: 'Valid Cloudflare Access session required.',
      authMode: config.authMode,
    });
    return;
  }

  request.authUser = user;
}

export function registerAuthHook(app: FastifyInstance): void {
  app.addHook('preHandler', authMiddleware);
}

export function requireAdmin(request: FastifyRequest, reply: FastifyReply): boolean {
  if (!request.authUser || request.authUser.role !== 'admin') {
    reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'Admin privileges required for this action.',
    });
    return false;
  }
  return true;
}

/**
 * Enforces strict per-user ownership on any profile-scoped request.
 * Returns the profile row if owned by `request.authUser`, or sends 404/403 and returns null.
 */
export function requireOwnedProfile(
  request: FastifyRequest,
  reply: FastifyReply,
  profileId: string,
): typeof profiles.$inferSelect | null {
  const profile = db.select().from(profiles).where(eq(profiles.id, profileId)).get();
  if (!profile) {
    reply.code(404).send({ error: 'PROFILE_NOT_FOUND' });
    return null;
  }
  if (!request.authUser || profile.ownerUserId !== request.authUser.id) {
    reply.code(403).send({
      error: 'FORBIDDEN',
      message: 'You do not have permission to access this profile.',
    });
    return null;
  }
  return profile;
}
