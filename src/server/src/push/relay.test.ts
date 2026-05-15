/**
 * Push relay tests — exercise saveSubscription / deleteSubscription against
 * the real sqlite DB (in-memory by way of better-sqlite3 with the test
 * config dir). Send is mocked because we can't reach a real push service in CI.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CONFIG_DIR = path.join(os.homedir(), '.claude-remote');

function writeFakeConfig() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(CONFIG_DIR, 'config.json'),
    JSON.stringify({
      version: '1',
      pin_hmac: '',
      pin_salt: '',
      paired: true,
      hmac_secret: Buffer.alloc(32).toString('base64'),
      tunnel_url: 'http://127.0.0.1:4000',
      vapid: {
        public_key: 'BPublicKey',
        private_key: 'PrivateKey',
        subject: 'mailto:test@example.com',
      },
      approval_timeout_seconds: 60,
      modes: { mode_a_enabled: true, mode_b_enabled: false, default_policy_offline: 'default-deny' },
      theme: 'auto',
      acknowledge_sleep_risk: false,
      callback_port: 38000,
      ws_port: 4000,
      log_level: 'info',
      created_at: new Date().toISOString(),
      schema_version: '1',
    }),
  );
}

const sendNotificationMock = vi.fn();

vi.mock('web-push', () => ({
  default: {
    setVapidDetails: vi.fn(),
    sendNotification: (...args: unknown[]) => sendNotificationMock(...args),
    generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }),
  },
  setVapidDetails: vi.fn(),
  sendNotification: (...args: unknown[]) => sendNotificationMock(...args),
  generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }),
}));

describe('push relay', () => {
  beforeEach(async () => {
    writeFakeConfig();
    sendNotificationMock.mockReset();
    sendNotificationMock.mockResolvedValue({ statusCode: 201 });
    // Wipe the subscriptions table so prior-test rows don't leak into this
    // test's send-to-all counts.
    const { getDb } = await import('../db.js');
    try { getDb().prepare('DELETE FROM push_subscriptions').run(); } catch { /* table may not exist on first run */ }
  });

  afterEach(() => {
    fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
  });

  it('saveSubscription persists, sendPushToAll iterates and reports delivery counts', async () => {
    const { saveSubscription, sendPushToAll } = await import('./relay.js');
    await saveSubscription(
      { endpoint: 'https://fcm/abc', keys: { p256dh: 'p256', auth: 'auth' } },
      'TestUA',
    );
    const result = await sendPushToAll({ title: 'X', body: 'Y', tag: 'tag' });
    expect(result.delivered).toBe(1);
    expect(result.failed).toBe(0);
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
  });

  it('truncates the push topic to ≤32 chars per web-push spec', async () => {
    const { saveSubscription, sendPushToAll } = await import('./relay.js');
    await saveSubscription(
      { endpoint: 'https://fcm/topic_truncate', keys: { p256dh: 'p256', auth: 'auth' } },
      'TestUA',
    );
    await sendPushToAll({
      title: 'X',
      body: 'Y',
      tag: 'a-really-long-tag-that-exceeds-thirty-two-chars-easily',
    });
    const [, , opts] = sendNotificationMock.mock.calls[0]!;
    expect((opts as { topic?: string }).topic?.length).toBeLessThanOrEqual(32);
  });

  it('prunes subscriptions on 410 Gone responses', async () => {
    const { saveSubscription, sendPushToAll } = await import('./relay.js');
    await saveSubscription(
      { endpoint: 'https://fcm/gone', keys: { p256dh: 'p256', auth: 'auth' } },
      'TestUA',
    );
    sendNotificationMock.mockRejectedValueOnce(Object.assign(new Error('Gone'), { statusCode: 410 }));
    const result = await sendPushToAll({ title: 'X', body: 'Y' });
    expect(result.pruned).toBe(1);
    expect(result.delivered).toBe(0);
  });

  it('upserts on duplicate endpoint (re-subscribe replaces keys, no duplicate row)', async () => {
    const { saveSubscription, sendPushToAll } = await import('./relay.js');
    await saveSubscription(
      { endpoint: 'https://fcm/dedupe', keys: { p256dh: 'pA', auth: 'aA' } },
    );
    await saveSubscription(
      { endpoint: 'https://fcm/dedupe', keys: { p256dh: 'pB', auth: 'aB' } },
    );
    const result = await sendPushToAll({ title: 'X', body: 'Y' });
    expect(result.delivered).toBe(1); // only ONE subscription, not two
    const [sub] = sendNotificationMock.mock.calls[0] as Array<{ keys: { p256dh: string } }>;
    expect(sub.keys.p256dh).toBe('pB'); // newest keys won
  });
});
