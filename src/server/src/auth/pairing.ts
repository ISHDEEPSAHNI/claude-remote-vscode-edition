/**
 * Pairing-code lifecycle.
 *
 * On first boot — or any reboot while config.paired is false — the server
 * generates a short human-readable pairing code, prints it to the terminal,
 * and expects the phone to redeem it via POST /api/auth/pair. The code is
 * stored only in process memory (never on disk), expires after 10 minutes,
 * and is single-use.
 *
 * Why this beats a phone-set PIN:
 *   - There is no public "set my PIN" endpoint anyone can race to.
 *   - The pairing secret is established out-of-band (Mac terminal -> phone),
 *     so a stranger who finds the tunnel URL cannot pair.
 *   - The phone-side PIN is now purely a UI lock and never travels.
 */
import crypto from 'node:crypto';
import { logger } from '../logger.js';

const WORDS = [
  'HAWK', 'RIVER', 'STONE', 'LIGHT', 'EMBER', 'BIRCH', 'CORAL', 'DELTA',
  'FALCON', 'GRANITE', 'HARBOR', 'INDIGO', 'JUNIPER', 'KESTREL', 'LUMEN',
  'MAPLE', 'NEBULA', 'OAK', 'PIVOT', 'QUARTZ', 'RAVEN', 'SUMMIT', 'TINDER',
  'UMBER', 'VESPER', 'WILLOW', 'XENON', 'YONDER', 'ZEPHYR',
];

export const PAIRING_TTL_MS = 10 * 60 * 1000;

interface PendingPairing {
  code: string;
  expires_at: number;
}

let pending: PendingPairing | null = null;

function pickWord(): string {
  const idx = crypto.randomInt(0, WORDS.length);
  return WORDS[idx] ?? 'NODE';
}

export function generatePairingCode(): string {
  const code = `${pickWord()}-${pickWord()}-${pickWord()}-${crypto.randomInt(0, 100)}`;
  pending = { code, expires_at: Date.now() + PAIRING_TTL_MS };
  return code;
}

export function getPendingCode(): PendingPairing | null {
  if (!pending) return null;
  if (Date.now() > pending.expires_at) {
    pending = null;
    return null;
  }
  return pending;
}

export interface ConsumeResult {
  ok: boolean;
  reason?: 'EXPIRED' | 'INVALID' | 'NOT_ARMED';
}

export function consumePairingCode(submitted: string): ConsumeResult {
  if (!pending) return { ok: false, reason: 'NOT_ARMED' };
  if (Date.now() > pending.expires_at) {
    pending = null;
    return { ok: false, reason: 'EXPIRED' };
  }
  // Constant-time compare to defang timing oracles.
  const a = Buffer.from(pending.code, 'utf-8');
  const b = Buffer.from((submitted ?? '').trim().toUpperCase(), 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'INVALID' };
  }
  pending = null;
  return { ok: true };
}

export function clearPendingCode(): void {
  pending = null;
}

export function printPairingBanner(code: string): void {
  const banner = [
    '',
    '═══════════════════════════════════════════════════════',
    '  Claude Remote — pair your phone to continue.',
    `  Pairing code: ${code}`,
    '  Code expires in 10 minutes.',
    '═══════════════════════════════════════════════════════',
    '',
  ].join('\n');
  // Use stdout directly so this is unmissable even with log filters.
  process.stdout.write(banner + '\n');
  logger.info({ codeLength: code.length, ttl_ms: PAIRING_TTL_MS }, 'pairing code generated');
}
