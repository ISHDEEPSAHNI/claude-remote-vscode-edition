/**
 * Push notification relay — Web Push (VAPID) for all platforms incl. iOS PWA.
 * Specs: 05P push pipeline + api-data-spec.md §5.2
 */
import webpush from 'web-push';
import { getDb } from '../db.js';
import { loadConfig } from '../config.js';
import { logger } from '../logger.js';
import type { PushSubscriptionRecord } from '../types.js';

let vapidConfigured = false;

function ensureVapid(): void {
  if (vapidConfigured) return;
  const config = loadConfig();
  webpush.setVapidDetails(config.vapid.subject, config.vapid.public_key, config.vapid.private_key);
  vapidConfigured = true;
}

export interface PushPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  data?: Record<string, unknown>;
}

export async function saveSubscription(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, ua?: string, isIosInstalled = false): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO push_subscriptions (endpoint, p256dh_key, auth_key, user_agent, is_ios_installed_pwa, subscribed_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh_key = excluded.p256dh_key, auth_key = excluded.auth_key, state = 'active', consecutive_failures = 0
  `).run(sub.endpoint, sub.keys.p256dh, sub.keys.auth, ua ?? null, isIosInstalled ? 1 : 0, now);
}

export function deleteSubscription(endpoint: string): void {
  const db = getDb();
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
}

function activeSubscriptions(): PushSubscriptionRecord[] {
  const db = getDb();
  return db.prepare(`SELECT endpoint, p256dh_key, auth_key, user_agent, is_ios_installed_pwa, subscribed_at, last_delivered_at, consecutive_failures, state FROM push_subscriptions WHERE state IN ('active', 'degraded')`).all() as PushSubscriptionRecord[];
}

export async function sendPushToAll(payload: PushPayload): Promise<{ delivered: number; failed: number; pruned: number }> {
  ensureVapid();
  const subs = activeSubscriptions();
  if (subs.length === 0) return { delivered: 0, failed: 0, pruned: 0 };

  let delivered = 0, failed = 0, pruned = 0;
  await Promise.allSettled(subs.map(async (s) => {
    try {
      await webpush.sendNotification(
        {
          endpoint: s.endpoint,
          keys: { p256dh: s.p256dh_key, auth: s.auth_key },
        },
        JSON.stringify(payload),
        {
          TTL: 60,
          urgency: 'high',
          // topic must be ≤32 URL-safe base64 chars per web-push spec
          topic: payload.tag ? payload.tag.slice(-32) : undefined,
        },
      );
      delivered++;
      const db = getDb();
      db.prepare(`UPDATE push_subscriptions SET last_delivered_at = ?, consecutive_failures = 0, state = 'active' WHERE endpoint = ?`).run(new Date().toISOString(), s.endpoint);
    } catch (err: unknown) {
      const e = err as { statusCode?: number; message?: string };
      if (e.statusCode === 410 || e.statusCode === 404) {
        deleteSubscription(s.endpoint);
        pruned++;
      } else {
        failed++;
        const db = getDb();
        db.prepare(`UPDATE push_subscriptions SET consecutive_failures = consecutive_failures + 1, state = CASE WHEN consecutive_failures + 1 >= 3 THEN 'degraded' ELSE state END WHERE endpoint = ?`).run(s.endpoint);
        logger.warn({ err: e.message, status: e.statusCode, endpoint_suffix: s.endpoint.slice(-16) }, 'push send failed');
      }
    }
  }));
  return { delivered, failed, pruned };
}
