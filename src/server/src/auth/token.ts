/**
 * HMAC-signed session tokens (HS256-ish, simplified).
 * Specs: api-data-spec.md §2.1
 */
import crypto from 'node:crypto';
import type { SessionTokenClaims } from '../types.js';

// 4-hour TTL — short enough that a stolen token has limited useful life.
// The PWA silently refreshes via /api/auth/refresh roughly at the halfway mark.
export const TOKEN_TTL_SECONDS = 60 * 60 * 4;

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

function b64urlDecode(str: string): Buffer {
  return Buffer.from(str, 'base64url');
}

export interface IssuedToken {
  token: string;
  expires_at: string; // ISO-8601
}

export function issueToken(hmacSecretB64: string): IssuedToken {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + TOKEN_TTL_SECONDS;
  const claims: SessionTokenClaims = { version: 1, iat, exp, scope: 'user' };
  const payload = b64url(Buffer.from(JSON.stringify(claims), 'utf-8'));
  const secret = Buffer.from(hmacSecretB64, 'base64');
  const sig = b64url(crypto.createHmac('sha256', secret).update(payload).digest());
  return {
    token: `${payload}.${sig}`,
    expires_at: new Date(exp * 1000).toISOString(),
  };
}

const blocklist = new Set<string>();
const blocklistTTL = new Map<string, number>();

export function blockToken(token: string): void {
  blocklist.add(token);
  // GC after 24h
  blocklistTTL.set(token, Date.now() + TOKEN_TTL_SECONDS * 1000);
  pruneBlocklist();
}

function pruneBlocklist(): void {
  const now = Date.now();
  for (const [t, expiry] of blocklistTTL) {
    if (expiry < now) {
      blocklist.delete(t);
      blocklistTTL.delete(t);
    }
  }
}

export interface VerifyResult {
  ok: boolean;
  reason?: 'BAD_SHAPE' | 'BAD_SIGNATURE' | 'EXPIRED' | 'BLOCKED';
  claims?: SessionTokenClaims;
}

export function verifyToken(token: string, hmacSecretB64: string): VerifyResult {
  if (blocklist.has(token)) return { ok: false, reason: 'BLOCKED' };
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, reason: 'BAD_SHAPE' };
  const [payload, sig] = parts as [string, string];
  const secret = Buffer.from(hmacSecretB64, 'base64');
  const expectedSig = b64url(crypto.createHmac('sha256', secret).update(payload).digest());
  if (
    sig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))
  ) {
    return { ok: false, reason: 'BAD_SIGNATURE' };
  }
  let claims: SessionTokenClaims;
  try {
    claims = JSON.parse(b64urlDecode(payload).toString('utf-8')) as SessionTokenClaims;
  } catch {
    return { ok: false, reason: 'BAD_SHAPE' };
  }
  if (claims.exp < Math.floor(Date.now() / 1000)) {
    return { ok: false, reason: 'EXPIRED' };
  }
  return { ok: true, claims };
}

/**
 * Verify signature + blocklist + shape, but ignore expiry. Used only by the
 * "refresh stale token after local-PIN unlock" path. Reject tokens that
 * expired more than `maxStaleSeconds` ago — beyond that the user must re-pair.
 */
export function verifyTokenAllowExpired(
  token: string,
  hmacSecretB64: string,
  maxStaleSeconds: number = 30 * 24 * 60 * 60,
): VerifyResult {
  const base = verifyToken(token, hmacSecretB64);
  if (base.ok) return base;
  if (base.reason !== 'EXPIRED') return base;
  // Re-decode claims to inspect exp
  const [payload] = token.split('.') as [string];
  let claims: SessionTokenClaims;
  try {
    claims = JSON.parse(b64urlDecode(payload).toString('utf-8')) as SessionTokenClaims;
  } catch {
    return { ok: false, reason: 'BAD_SHAPE' };
  }
  const expiredFor = Math.floor(Date.now() / 1000) - claims.exp;
  if (expiredFor > maxStaleSeconds) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, claims };
}
