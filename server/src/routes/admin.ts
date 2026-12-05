import type { FastifyInstance } from 'fastify';
import { desc, sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { auditLogs, cheats, games, mods, profiles, saves } from '../db/schema.js';
import { requireAdmin } from '../plugins/auth.js';
import { recordAudit } from '../services/audit.js';
import { getScanStatus, scanRomsLibrary } from '../services/scanner.js';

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

    const gameCount = db.select({ c: sql<number>`count(*)` }).from(games).get()?.c ?? 0;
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
        profiles: Number(profileCount),
        saves: Number(saveCount),
        saveBytes: Number(saveBytes),
        mods: Number(modCount),
        cheats: Number(cheatCount),
      },
      scanStatus: getScanStatus(),
    };
  });
}
