/**
 * Fastify auth middleware — validates `Authorization: Bearer <token>` on every protected route.
 * Called DIRECTLY (not via app.register) so the hook is on the root context and applies to all routes.
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { verifyToken } from './token.js';
import { loadConfig } from '../config.js';

const PUBLIC_PATHS = new Set<string>([
  '/api/auth/state',
  '/api/auth/pair',
  '/api/auth/refresh-stale',
  '/api/auth/setup-pin', // kept for backward compatibility; new clients prefer /pair
  '/api/auth/verify-pin',
  '/api/health',
  '/api/__test/reset', // gated to non-production by the routes module itself
  '/api/__test/emit',
]);

function isPublicPath(url: string): boolean {
  const path = url.split('?')[0]!;
  // Only guard /api/* paths — PWA assets, /ws, and everything else is handled elsewhere
  if (!path.startsWith('/api/')) return true;
  return PUBLIC_PATHS.has(path) || path.startsWith('/api/health');
}

export function installAuthHook(app: FastifyInstance): void {
  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    if (isPublicPath(req.url)) return;

    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      return reply.code(401).send({
        error: 'NOT_AUTHENTICATED',
        message: 'Missing Authorization: Bearer <token> header',
        request_id: req.id,
      });
    }
    const token = header.slice('Bearer '.length).trim();
    let config;
    try {
      config = loadConfig();
    } catch {
      return reply.code(503).send({
        error: 'NOT_CONFIGURED',
        message: 'Server not configured. Run first-run setup.',
        request_id: req.id,
      });
    }
    const result = verifyToken(token, config.hmac_secret);
    if (!result.ok) {
      return reply.code(result.reason === 'EXPIRED' ? 401 : 401).send({
        error: result.reason === 'EXPIRED' ? 'TOKEN_EXPIRED' : 'NOT_AUTHENTICATED',
        message: 'Token invalid or expired',
        request_id: req.id,
      });
    }
    // Attach claims for downstream use
    (req as FastifyRequest & { _claims?: typeof result.claims })._claims = result.claims;
  });
}
