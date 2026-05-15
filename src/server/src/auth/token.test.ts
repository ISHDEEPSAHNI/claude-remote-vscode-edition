import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { issueToken, verifyToken, blockToken, verifyTokenAllowExpired, TOKEN_TTL_SECONDS } from './token.js';

const secret = crypto.randomBytes(32).toString('base64');

describe('token', () => {
  it('issues and verifies a token', () => {
    const { token, expires_at } = issueToken(secret);
    expect(token).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(new Date(expires_at).getTime()).toBeGreaterThan(Date.now());
    const result = verifyToken(token, secret);
    expect(result.ok).toBe(true);
    expect(result.claims?.scope).toBe('user');
  });

  it('rejects token signed with different secret', () => {
    const { token } = issueToken(secret);
    const otherSecret = crypto.randomBytes(32).toString('base64');
    expect(verifyToken(token, otherSecret).ok).toBe(false);
  });

  it('rejects malformed token', () => {
    expect(verifyToken('not-a-token', secret).ok).toBe(false);
    expect(verifyToken('a.b.c.d', secret).ok).toBe(false);
    expect(verifyToken('a', secret).ok).toBe(false);
  });

  it('blocks tokens via blocklist', () => {
    const { token } = issueToken(secret);
    expect(verifyToken(token, secret).ok).toBe(true);
    blockToken(token);
    const result = verifyToken(token, secret);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('BLOCKED');
  });
});

describe('verifyTokenAllowExpired', () => {
  // Use a fresh secret so we don't pick up tokens blocked by earlier describes,
  // which can collide on millisecond-aligned iat between tests.
  const localSecret = crypto.randomBytes(32).toString('base64');

  it('accepts a not-yet-expired token (same as verifyToken)', () => {
    const { token } = issueToken(localSecret);
    expect(verifyTokenAllowExpired(token, localSecret).ok).toBe(true);
  });

  it('accepts a token expired less than 30 days ago', () => {
    // Forge a token with exp 1 hour in the past, signed correctly.
    const past = Math.floor(Date.now() / 1000) - 3600;
    const claims = { version: 1, iat: past - TOKEN_TTL_SECONDS, exp: past, scope: 'user' };
    const payload = Buffer.from(JSON.stringify(claims), 'utf-8').toString('base64url');
    const sig = crypto.createHmac('sha256', Buffer.from(localSecret, 'base64')).update(payload).digest().toString('base64url');
    const token = `${payload}.${sig}`;
    const r = verifyTokenAllowExpired(token, localSecret);
    expect(r.ok).toBe(true);
  });

  it('rejects a token expired more than 30 days ago', () => {
    const past = Math.floor(Date.now() / 1000) - (31 * 24 * 60 * 60);
    const claims = { version: 1, iat: past - TOKEN_TTL_SECONDS, exp: past, scope: 'user' };
    const payload = Buffer.from(JSON.stringify(claims), 'utf-8').toString('base64url');
    const sig = crypto.createHmac('sha256', Buffer.from(localSecret, 'base64')).update(payload).digest().toString('base64url');
    const token = `${payload}.${sig}`;
    const r = verifyTokenAllowExpired(token, localSecret);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('EXPIRED');
  });

  it('rejects a token with a bad signature even if not expired', () => {
    const { token } = issueToken(localSecret);
    const tampered = token.slice(0, -1) + (token.at(-1) === 'a' ? 'b' : 'a');
    const r = verifyTokenAllowExpired(tampered, localSecret);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('BAD_SIGNATURE');
  });

  it('rejects a blocked token', () => {
    const { token } = issueToken(localSecret);
    blockToken(token);
    const r = verifyTokenAllowExpired(token, localSecret);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('BLOCKED');
  });
});
