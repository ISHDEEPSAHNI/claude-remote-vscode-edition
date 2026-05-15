/**
 * PIN brute-force protection.
 * Specs: feature-spec.md Story 1.5 + api-data-spec.md §2.2
 */
import { getDb } from '../db.js';

const WINDOW_MS = 60_000;

export function logAttempt(result: 'success' | 'fail' | 'locked', ipAddress: string | null): void {
  const db = getDb();
  db.prepare('INSERT INTO auth_log (attempt_at, ip_address, result) VALUES (?, ?, ?)').run(
    new Date().toISOString(),
    ipAddress,
    result,
  );
}

export function failuresInWindow(): number {
  const db = getDb();
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM auth_log WHERE attempt_at >= ? AND result IN ('fail', 'locked')`)
    .get(since) as { n: number } | undefined;
  return row?.n ?? 0;
}

/**
 * Returns the seconds the user must wait before they can try again.
 * 0 = not locked.
 */
export function lockoutSeconds(): number {
  const fails = failuresInWindow();
  if (fails < 5) return 0;
  if (fails === 5) return 30;
  if (fails === 6) return 60;
  if (fails === 7) return 120;
  if (fails === 8) return 300;
  if (fails === 9) return 900;
  return 3600;
}
