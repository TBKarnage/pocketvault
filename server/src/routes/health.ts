import type { FastifyInstance } from 'fastify';
import { sqlite } from '../db/index.js';

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', async () => {
    const row = sqlite.prepare('SELECT 1 AS ok').get() as { ok: number };
    return {
      status: row?.ok === 1 ? 'ok' : 'degraded',
      timestamp: Date.now(),
    };
  });
}
