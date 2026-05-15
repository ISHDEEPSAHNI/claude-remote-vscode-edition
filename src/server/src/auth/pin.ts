/**
 * PIN hashing via PBKDF2.
 * Specs: api-data-spec.md §2.1
 */
import crypto from 'node:crypto';

const ITERATIONS = 100_000;
const KEY_LEN = 32;
const DIGEST = 'sha256';

export function generateSalt(): string {
  return crypto.randomBytes(32).toString('base64');
}

export function hashPin(pin: string, saltB64: string): string {
  const salt = Buffer.from(saltB64, 'base64');
  const hash = crypto.pbkdf2Sync(pin, salt, ITERATIONS, KEY_LEN, DIGEST);
  return hash.toString('base64');
}

/**
 * Timing-safe comparison. Returns true if the provided PIN matches the stored hash.
 */
export function verifyPin(pin: string, saltB64: string, expectedHashB64: string): boolean {
  const candidate = Buffer.from(hashPin(pin, saltB64), 'base64');
  const expected = Buffer.from(expectedHashB64, 'base64');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

export function validatePinFormat(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}
