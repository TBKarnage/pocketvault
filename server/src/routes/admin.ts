import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { desc, sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { auditLogs, cheats, games, mods, profiles, saves } from '../db/schema.js';
import { requireAdmin } from '../plugins/auth.js';
import { recordAudit } from '../services/audit.js';
import {
  getArtworkSyncStatus,
  getScanStatus,
  scanRomsLibrary,
  syncLibraryArtwork,
} from '../services/scanner.js';

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/admin/scan', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;

    const current = getScanStatus();
    if (current.isScanning) {
      return reply.code(202).send({ status: current, message: 'Scan already in progress' });
    }

    recordAudit({
      actorEmail: request.authUser!.email,
      action: 'LIBRARY_SCAN',
      targetType: 'library',
      details: 'Triggered ROM library rescan',
    });

    // Run scan asynchronously or await if ?sync=true
    const { sync } = request.query as { sync?: string };
    if (sync === 'true') {
      const result = await scanRomsLibrary();
      return { status: result };
    }

    void scanRomsLibrary();
    return reply.code(202).send({ status: getScanStatus(), message: 'Scan started' });
  });

  app.get('/api/admin/scan/status', async () => {
    return { status: getScanStatus() };
  });

  app.post('/api/admin/artwork/sync', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;

    const current = getArtworkSyncStatus();
    if (current.isSyncing) {
      return reply.code(202).send({ status: current, message: 'Artwork sync already in progress' });
    }

    const { sync, refresh } = request.query as { sync?: string; refresh?: string };
    const refreshIndex = refresh !== 'false';

    recordAudit({
      actorEmail: request.authUser!.email,
      action: 'ARTWORK_SYNC',
      targetType: 'library',
      details: refreshIndex
        ? 'Triggered artwork sync (refreshing Libretro index)'
        : 'Triggered artwork sync for missing covers',
    });

    if (sync === 'true') {
      const result = await syncLibraryArtwork({ refreshIndex });
      return { status: result };
    }

    void syncLibraryArtwork({ refreshIndex });
    return reply.code(202).send({ status: getArtworkSyncStatus(), message: 'Artwork sync started' });
  });

  app.get('/api/admin/artwork/status', async () => {
    return { status: getArtworkSyncStatus() };
  });

  app.get('/api/admin/audit', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const logs = db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(100)
      .all();

    return { logs };
  });

  app.get('/api/admin/stats', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;

    const allGames = db
      .select({ id: games.id, boxArtPath: games.boxArtPath, cartArtPath: games.cartArtPath })
      .from(games)
      .all();
    const gameCount = allGames.length;
    const missingArtworkCount = allGames.filter((g) => {
      const hasBox = Boolean(g.boxArtPath && fs.existsSync(g.boxArtPath));
      const hasCart = Boolean(g.cartArtPath && fs.existsSync(g.cartArtPath));
      return !hasBox && !hasCart;
    }).length;

    const profileCount = db.select({ c: sql<number>`count(*)` }).from(profiles).get()?.c ?? 0;
    const saveCount = db.select({ c: sql<number>`count(*)` }).from(saves).get()?.c ?? 0;
    const saveBytes = db.select({ s: sql<number>`coalesce(sum(size_bytes), 0)` }).from(saves).get()?.s ?? 0;
    const modCount = db.select({ c: sql<number>`count(*)` }).from(mods).get()?.c ?? 0;
    const cheatCount = db.select({ c: sql<number>`count(*)` }).from(cheats).get()?.c ?? 0;

    return {
      authMode: config.authMode,
      romsDir: config.romsDir,
      counts: {
        games: Number(gameCount),
        missingArtwork: missingArtworkCount,
        profiles: Number(profileCount),
        saves: Number(saveCount),
        saveBytes: Number(saveBytes),
        mods: Number(modCount),
        cheats: Number(cheatCount),
      },
      scanStatus: getScanStatus(),
      artworkSyncStatus: getArtworkSyncStatus(),
    };
  });
}
