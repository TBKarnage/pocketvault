import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { config } from './config.js';
import { runMigrations } from './db/index.js';
import { registerAuthHook } from './plugins/auth.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { cheatsRoutes } from './routes/cheats.js';
import { gamesRoutes } from './routes/games.js';
import { healthRoutes } from './routes/health.js';
import { linkRoutes } from './routes/link.js';
import { modsRoutes } from './routes/mods.js';
import { profileRoutes } from './routes/profiles.js';
import { savesRoutes } from './routes/saves.js';
import { systemsRoutes } from './routes/systems.js';
import { scanRomsLibrary } from './services/scanner.js';

async function bootstrap(): Promise<void> {
  runMigrations();

  const app = Fastify({
    logger: {
      level: config.nodeEnv === 'production' ? 'info' : 'warn',
    },
    bodyLimit: 64 * 1024 * 1024,
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: config.nodeEnv === 'production' ? false : true,
    credentials: true,
  });
  await app.register(multipart, {
    limits: {
      fileSize: 32 * 1024 * 1024, // 32 MB max file size
      files: 4,
      fields: 20,
    },
  });
  await app.register(websocket, {
    options: {
      maxPayload: 2 * 1024 * 1024, // 2 MB max WS frame (plenty for .sav sync & signaling)
    },
  });

  // Cross-Origin Isolation headers required for threaded Libretro WASM (SharedArrayBuffer)
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Cross-Origin-Embedder-Policy', 'require-corp');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header('X-Content-Type-Options', 'nosniff');
    return payload;
  });

  // Cloudflare Access JWT verification (or local dev bypass)
  registerAuthHook(app);

  // Register REST & WebSocket API routes
  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(profileRoutes);
  await app.register(systemsRoutes);
  await app.register(gamesRoutes);
  await app.register(modsRoutes);
  await app.register(savesRoutes);
  await app.register(cheatsRoutes);
  await app.register(adminRoutes);
  await app.register(linkRoutes);

  // Serve built React PWA static bundle in production (or when dist exists)
  if (fs.existsSync(config.publicDir)) {
    await app.register(fastifyStatic, {
      root: config.publicDir,
      prefix: '/',
      wildcard: false,
      setHeaders: (res, filePath) => {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        if (filePath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    });

    // SPA client-side route fallback (never hijack /api/*)
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'NOT_FOUND' });
      }
      const indexHtml = path.join(config.publicDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        return reply.type('text/html; charset=utf-8').sendFile('index.html');
      }
      return reply.code(404).send({ error: 'FRONTEND_NOT_BUILT' });
    });
  }

  await app.listen({ port: config.port, host: config.host });
  console.log(
    `[PocketVault] Server listening on http://${config.host}:${config.port} (auth=${config.authMode}, roms=${config.romsDir})`,
  );

  // Startup & periodic ROM library scan
  if (config.scanOnStartup) {
    void scanRomsLibrary().then((res) => {
      console.log(
        `[PocketVault] Initial scan complete: ${res.filesFound} files (${res.gamesAdded} added, ${res.gamesUpdated} updated, ${res.gamesRemoved} removed)`,
      );
    });
  }

  let scanTimer: NodeJS.Timeout | null = null;
  if (config.scanIntervalMinutes > 0) {
    scanTimer = setInterval(
      () => {
        void scanRomsLibrary();
      },
      config.scanIntervalMinutes * 60 * 1000,
    );
    scanTimer.unref();
  }

  const shutdown = async () => {
    if (scanTimer) clearInterval(scanTimer);
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('[PocketVault] Fatal startup error:', err);
  process.exit(1);
});
