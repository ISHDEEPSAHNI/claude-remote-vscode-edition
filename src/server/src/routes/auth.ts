/**
 * /api/auth/* routes.
 * Specs: api-data-spec.md §3.1
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { generateSalt, hashPin, validatePinFormat, verifyPin } from '../auth/pin.js';
import { issueToken, blockToken, verifyTokenAllowExpired } from '../auth/token.js';
import { failuresInWindow, lockoutSeconds, logAttempt } from '../auth/brute-force.js';
import { configExists, loadConfig, saveConfig, newConfigSkeleton } from '../config.js';
import { consumePairingCode, generatePairingCode, getPendingCode, printPairingBanner } from '../auth/pairing.js';
import type { AppConfig } from '../types.js';
import { logger } from '../logger.js';

export async function authRoutes(app: FastifyInstance) {
  app.get('/api/auth/state', async (_req, _reply) => {
    const unpaired = !configExists()
      || (() => {
        const c = loadConfig();
        return c.paired === false || (c.paired === undefined && !c.pin_hmac);
      })();
    if (unpaired) {
      // Make sure a pairing code is armed and visible in the terminal banner
      // — covers the case where the user wiped their config and never
      // restarted the server.
      if (!getPendingCode()) {
        const code = generatePairingCode();
        printPairingBanner(code);
      }
      return { state: 'needs_setup', method: 'pairing_code' as const };
    }
    const lockout = lockoutSeconds();
    if (lockout > 0) return { state: 'locked', retry_after_seconds: lockout };
    return { state: 'ready' };
  });

  const pairSchema = z.object({
    code: z.string().min(1),
    tunnel_url: z.string().optional().default(''),
  });

  app.post('/api/auth/pair', async (req, reply) => {
    const parse = pairSchema.safeParse(req.body);
    if (!parse.success) {
      return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    }
    const lockout = lockoutSeconds();
    if (lockout > 0) {
      logAttempt('locked', req.ip);
      return reply.code(429).send({ error: 'RATE_LIMITED', retry_after_seconds: lockout, request_id: req.id });
    }
    const result = consumePairingCode(parse.data.code);
    if (!result.ok) {
      logAttempt('fail', req.ip);
      return reply.code(401).send({
        error: 'INVALID_PAIRING_CODE',
        reason: result.reason ?? 'INVALID',
        request_id: req.id,
      });
    }

    // First-pair path: write a fresh config marked as paired. PIN fields stay
    // empty — the PIN is purely a phone-local UI lock from this point on.
    let config: AppConfig;
    if (!configExists()) {
      const skeleton = newConfigSkeleton();
      config = {
        ...skeleton,
        pin_hmac: '',
        pin_salt: '',
        paired: true,
        tunnel_url: parse.data.tunnel_url,
      };
      saveConfig(config);
    } else {
      const existing = loadConfig();
      config = { ...existing, paired: true, tunnel_url: parse.data.tunnel_url || existing.tunnel_url };
      saveConfig(config);
    }
    logAttempt('success', req.ip);
    const { ensureHookCallbackStarted } = await import('../index.js');
    await ensureHookCallbackStarted();
    const issued = issueToken(config.hmac_secret);
    return reply.code(201).send({ session_token: issued.token, expires_at: issued.expires_at });
  });

  // Re-arm the pairing code (e.g., for "pair another device") — only callable
  // by an already-authenticated device. The auth hook gates this.
  app.post('/api/auth/regenerate-pairing-code', async (_req) => {
    const code = generatePairingCode();
    printPairingBanner(code);
    const pending = getPendingCode();
    return { ok: true, expires_at: pending ? new Date(pending.expires_at).toISOString() : null };
  });

  const setupSchema = z.object({
    pin: z.string(),
    // tunnel_url is optional — the client already stores it locally.
    // We store it server-side only for the Settings → Connection display.
    tunnel_url: z.string().optional().default(''),
  });

  app.post('/api/auth/setup-pin', async (req, reply) => {
    if (configExists()) {
      return reply.code(409).send({
        error: 'ALREADY_CONFIGURED',
        message: 'Use /api/auth/verify-pin to unlock instead.',
        request_id: req.id,
      });
    }
    const parse = setupSchema.safeParse(req.body);
    if (!parse.success || !validatePinFormat(parse.data.pin)) {
      return reply.code(400).send({
        error: 'INVALID_INPUT',
        message: 'PIN must be exactly 4 digits.',
        request_id: req.id,
      });
    }
    const skeleton = newConfigSkeleton();
    const pin_salt = generateSalt();
    const pin_hmac = hashPin(parse.data.pin, pin_salt);
    const config: AppConfig = {
      ...skeleton,
      pin_hmac,
      pin_salt,
      paired: true,
      tunnel_url: parse.data.tunnel_url,
    };
    saveConfig(config);
    logAttempt('success', req.ip);
    const { ensureHookCallbackStarted } = await import('../index.js');
    await ensureHookCallbackStarted();
    const issued = issueToken(config.hmac_secret);
    return reply.code(201).send({ session_token: issued.token, expires_at: issued.expires_at });
  });

  const verifySchema = z.object({ pin: z.string() });

  app.post('/api/auth/verify-pin', async (req, reply) => {
    if (!configExists()) {
      return reply.code(404).send({
        error: 'NOT_CONFIGURED',
        message: 'No PIN configured. Run /api/auth/setup-pin first.',
        request_id: req.id,
      });
    }
    const lockout = lockoutSeconds();
    if (lockout > 0) {
      logAttempt('locked', req.ip);
      return reply.code(429).send({
        error: 'RATE_LIMITED',
        retry_after_seconds: lockout,
        attempts_in_window: failuresInWindow(),
        request_id: req.id,
      });
    }
    const parse = verifySchema.safeParse(req.body);
    if (!parse.success) {
      return reply.code(400).send({
        error: 'INVALID_INPUT',
        message: 'Provide { pin: "1234" }',
        request_id: req.id,
      });
    }
    const config = loadConfig();
    const ok = verifyPin(parse.data.pin, config.pin_salt, config.pin_hmac);
    if (!ok) {
      logAttempt('fail', req.ip);
      const remaining = Math.max(0, 5 - failuresInWindow());
      return reply.code(401).send({
        error: 'INVALID_PIN',
        attempts_remaining: remaining,
        request_id: req.id,
      });
    }
    logAttempt('success', req.ip);
    const issued = issueToken(config.hmac_secret);
    return { session_token: issued.token, expires_at: issued.expires_at };
  });

  const changeSchema = z.object({
    current_pin: z.string(),
    new_pin: z.string(),
  });

  app.post('/api/auth/change-pin', async (req, reply) => {
    const parse = changeSchema.safeParse(req.body);
    if (!parse.success || !validatePinFormat(parse.data.new_pin)) {
      return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    }
    const config = loadConfig();
    if (!verifyPin(parse.data.current_pin, config.pin_salt, config.pin_hmac)) {
      logAttempt('fail', req.ip);
      return reply.code(401).send({ error: 'INVALID_PIN', request_id: req.id });
    }
    const new_salt = generateSalt();
    const new_hmac = hashPin(parse.data.new_pin, new_salt);
    saveConfig({ ...config, pin_salt: new_salt, pin_hmac: new_hmac });
    logger.info('PIN changed');
    return { ok: true };
  });

  app.post('/api/auth/refresh', async (req) => {
    const config = loadConfig();
    const issued = issueToken(config.hmac_secret);
    return { session_token: issued.token, expires_at: issued.expires_at };
  });

  // Unauthenticated endpoint: trade a stale-but-signature-valid token for a
  // fresh one. Used by the lock screen for paired devices, where the PIN is
  // phone-local and the server has no PIN to verify. We burn the stale token
  // on success so it can't be replayed. Tokens expired > 30 days ago are
  // rejected and the user must re-pair.
  const refreshStaleSchema = z.object({ stale_token: z.string() });
  app.post('/api/auth/refresh-stale', async (req, reply) => {
    const parse = refreshStaleSchema.safeParse(req.body);
    if (!parse.success) return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    if (!configExists()) return reply.code(503).send({ error: 'NOT_CONFIGURED', request_id: req.id });
    const config = loadConfig();
    const lockout = lockoutSeconds();
    if (lockout > 0) {
      logAttempt('locked', req.ip);
      return reply.code(429).send({ error: 'RATE_LIMITED', retry_after_seconds: lockout, request_id: req.id });
    }
    const result = verifyTokenAllowExpired(parse.data.stale_token, config.hmac_secret);
    if (!result.ok) {
      logAttempt('fail', req.ip);
      return reply.code(401).send({ error: 'INVALID_TOKEN', reason: result.reason, request_id: req.id });
    }
    blockToken(parse.data.stale_token);
    logAttempt('success', req.ip);
    const issued = issueToken(config.hmac_secret);
    return { session_token: issued.token, expires_at: issued.expires_at };
  });

  app.get('/api/auth/log', async (req) => {
    const limit = Math.min(parseInt((req.query as { limit?: string }).limit ?? '100', 10) || 100, 500);
    const { getDb } = await import('../db.js');
    const rows = getDb()
      .prepare('SELECT attempt_at, ip_address, result FROM auth_log ORDER BY attempt_at DESC LIMIT ?')
      .all(limit) as Array<{ attempt_at: string; ip_address: string | null; result: string }>;
    const maskIp = (ip: string | null): string | null => {
      if (!ip) return null;
      if (ip.includes(':')) {
        const parts = ip.split(':');
        if (parts.length >= 4) return `${parts.slice(0, 2).join(':')}::****`;
        return ip;
      }
      const parts = ip.split('.');
      if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
      return ip;
    };
    return {
      entries: rows.map((r) => ({
        attempt_at: r.attempt_at,
        ip_address_masked: maskIp(r.ip_address),
        result: r.result,
      })),
    };
  });

  app.post('/api/auth/logout', async (req) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (token) blockToken(token);
    return { ok: true };
  });
}
