import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { ENABLED_SYSTEMS } from '../../../shared/systems.config.js';
import { db } from '../db/index.js';
import { games } from '../db/schema.js';

export async function systemsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/systems', async () => {
    const counts = db
      .select({
        systemId: games.systemId,
        count: sql<number>`count(*)`,
      })
      .from(games)
      .groupBy(games.systemId)
      .all();

    const countMap = new Map(counts.map((c) => [c.systemId, Number(c.count)]));

    return {
      systems: ENABLED_SYSTEMS.map((sys) => ({
        ...sys,
        gameCount: countMap.get(sys.id) ?? 0,
      })),
    };
  });
}
