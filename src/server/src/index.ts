/**
 * Claude Remote server entry point.
 * Specs: PRD §6 + api-data-spec.md + realtime-protocol-spec.md
 */
import Fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import staticFiles from '@fastify/static';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { logger } from './logger.js';
import { configExists, loadConfig } from './config.js';
import { getDb } from './db.js';
import { installAuthHook } from './auth/middleware.js';
import { authRoutes } from './routes/auth.js';
import { pushRoutes } from './routes/push.js';
import { settingsRoutes } from './routes/settings.js';
import { healthRoutes } from './routes/health.js';
import { projectsRoutes } from './routes/projects.js';
import { filesRoutes } from './routes/files.js';
import { messagesRoutes } from './routes/messages.js';
import { testOnlyRoutes } from './routes/test-only.js';
import { startWsGateway } from './ws/gateway.js';
import { startHookCallbackServer } from './hooks/callback.js';
import { bootSleepCheck, startHeartbeat } from './sleep-guard.js';
import { generatePairingCode, printPairingBanner } from './auth/pairing.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// PWA build: src/server/src/index.ts → dist/ is served from src/pwa/dist/
const PWA_DIST = path.resolve(__dirname, '../../pwa/dist');

// The hook callback server runs on a config-driven port. When config changes
// (first-run setup, pair, or a test wiping ~/.claude-remote and re-setting up)
// the port can change, so we track the active instance and restart it if the
// configured port no longer matches what's running.
let activeCallback: { close: () => Promise<void>; port: number } | null = null;

export async function ensureHookCallbackStarted(): Promise<void> {
  if (!configExists()) return;
  const config = loadConfig();
  if (activeCallback?.port === config.callback_port) return;
  if (activeCallback) await activeCallback.close().catch(() => {});
  const handle = await startHookCallbackServer(config);
  activeCallback = { close: handle.close, port: config.callback_port };
}

async function main(): Promise<void> {
  // 1. Ensure DB is initialized
  getDb();

  // 2. Boot-time sleep check
  bootSleepCheck();

  // 3. Build the main Fastify app (REST API)
  const app = Fastify({
    logger: false,
    bodyLimit: 20 * 1024 * 1024, // 20MB for image attachments
    trustProxy: true, // behind Cloudflare Tunnel
    genReqId: () => crypto.randomUUID(),
  });
  app.setErrorHandler((err, req, reply) => {
    logger.error({ err, url: req.url, request_id: req.id }, 'unhandled route error');
    reply.code(500).send({
      error: 'INTERNAL_ERROR',
      message: err.message,
      request_id: req.id,
    });
  });
  await app.register(cors, {
    origin: true,
    credentials: false,
  });
  await app.register(sensible);
  installAuthHook(app);
  await app.register(authRoutes);
  await app.register(pushRoutes);
  await app.register(settingsRoutes);
  await app.register(healthRoutes);
  await app.register(projectsRoutes);
  await app.register(filesRoutes);
  await app.register(messagesRoutes);
  await app.register(testOnlyRoutes);

  // Serve the PWA static build if it exists
  if (fs.existsSync(PWA_DIST)) {
    const indexHtml = fs.readFileSync(path.join(PWA_DIST, 'index.html'), 'utf-8');
    await app.register(staticFiles, {
      root: PWA_DIST,
      prefix: '/',
      decorateReply: false,
      // Force revalidation of index.html on every load so a rebuilt PWA bundle
      // is never served stale to a cached client. Hashed assets (index-*.js,
      // *.css) still cache forever because their filename changes on rebuild.
      setHeaders: (res, filepath) => {
        if (filepath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-store, must-revalidate');
        }
      },
    });
    // SPA fallback: any non-API, non-asset path returns index.html
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/ws')) {
        reply.code(404).send({ error: 'NOT_FOUND', request_id: req.id });
        return;
      }
      reply.header('Cache-Control', 'no-store, must-revalidate').type('text/html').send(indexHtml);
    });
    logger.info({ root: PWA_DIST }, 'serving PWA static build');
  } else {
    logger.warn({ expected: PWA_DIST }, 'PWA dist not found — run: npm run build --workspace=@claude-remote/pwa');
  }

  // 4. Determine port
  const wsPort = configExists() ? loadConfig().ws_port : 4000;

  // 5. Start REST + WS on the same HTTP server
  await app.listen({ host: '127.0.0.1', port: wsPort });
  logger.info({ port: wsPort }, 'server listening — tunnel this port to expose publicly');
  startWsGateway(app.server);

  // 6. Start hook-callback server on separate 127.0.0.1 port
  if (configExists()) {
    await ensureHookCallbackStarted();
  } else {
    logger.warn('No config yet — hook callback server starts on demand after first pair/setup-pin.');
  }

  // 6b. If unpaired, arm a pairing code and print it to the terminal so the
  //     owner can redeem it from the phone.
  const needsPairing = !configExists() || loadConfig().paired === false || (loadConfig().paired === undefined && !loadConfig().pin_hmac);
  if (needsPairing) {
    const code = generatePairingCode();
    printPairingBanner(code);
  }

  // 7. Heartbeat (sleep detection)
  const heartbeatTimer = startHeartbeat();

  // 8. Graceful shutdown
  const shutdown = async () => {
    logger.info('shutdown');
    clearInterval(heartbeatTimer);
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.fatal({ err }, 'server failed to start');
  process.exit(1);
});
