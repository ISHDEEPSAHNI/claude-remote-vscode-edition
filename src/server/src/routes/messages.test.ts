/**
 * Tests for /api/messages — conversation-history persistence (Item I).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CONFIG_DIR = path.join(os.homedir(), '.claude-remote');

function writeFakeConfig() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(CONFIG_DIR, 'config.json'),
    JSON.stringify({
      version: '1', pin_hmac: '', pin_salt: '', paired: true,
      hmac_secret: Buffer.alloc(32).toString('base64'),
      tunnel_url: 'http://127.0.0.1:4000',
      vapid: { public_key: 'p', private_key: 'pr', subject: 'mailto:t@e' },
      approval_timeout_seconds: 60,
      modes: { mode_a_enabled: true, mode_b_enabled: false, default_policy_offline: 'default-deny' },
      theme: 'auto', acknowledge_sleep_risk: false,
      callback_port: 38000, ws_port: 4000, log_level: 'info',
      created_at: new Date().toISOString(), schema_version: '1',
    }),
  );
}

describe('/api/messages', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    writeFakeConfig();
    const { messagesRoutes } = await import('./messages.js');
    const { getDb } = await import('../db.js');
    // Reset table
    try { getDb().prepare('DELETE FROM messages').run(); } catch {}
    app = Fastify({ logger: false });
    await app.register(messagesRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
  });

  it('POST inserts a message and returns its id + timestamp', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/messages',
      payload: { project_id: 'p1', kind: 'user', text: 'hi' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.message_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(body.created_at).toBeTruthy();
  });

  it('POST rejects an invalid kind', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/messages',
      payload: { project_id: 'p1', kind: 'random', text: 'hi' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('GET returns messages for the given project in chronological order', async () => {
    for (const t of ['one', 'two', 'three']) {
      await app.inject({
        method: 'POST', url: '/api/messages',
        payload: { project_id: 'pchrono', kind: 'user', text: t },
      });
      await new Promise((r) => setTimeout(r, 2));
    }
    const res = await app.inject({ method: 'GET', url: '/api/messages?project_id=pchrono' });
    expect(res.statusCode).toBe(200);
    const msgs = res.json().messages as Array<{ text: string }>;
    expect(msgs.map((m) => m.text)).toEqual(['one', 'two', 'three']);
  });

  it('GET scopes by project_id (no cross-project leakage)', async () => {
    await app.inject({ method: 'POST', url: '/api/messages', payload: { project_id: 'a', kind: 'user', text: 'A' } });
    await app.inject({ method: 'POST', url: '/api/messages', payload: { project_id: 'b', kind: 'user', text: 'B' } });
    const res = await app.inject({ method: 'GET', url: '/api/messages?project_id=a' });
    const msgs = res.json().messages as Array<{ text: string }>;
    expect(msgs.map((m) => m.text)).toEqual(['A']);
  });

  it('GET honors the limit parameter (most-recent N)', async () => {
    for (let i = 0; i < 5; i++) {
      await app.inject({
        method: 'POST', url: '/api/messages',
        payload: { project_id: 'plimit', kind: 'user', text: `m${i}` },
      });
      await new Promise((r) => setTimeout(r, 2));
    }
    const res = await app.inject({ method: 'GET', url: '/api/messages?project_id=plimit&limit=2' });
    const msgs = res.json().messages as Array<{ text: string }>;
    expect(msgs).toHaveLength(2);
    expect(msgs.map((m) => m.text)).toEqual(['m3', 'm4']);
  });

  it('DELETE wipes the project history', async () => {
    await app.inject({ method: 'POST', url: '/api/messages', payload: { project_id: 'pdel', kind: 'user', text: 'x' } });
    const del = await app.inject({ method: 'DELETE', url: '/api/messages?project_id=pdel' });
    expect(del.json()).toMatchObject({ deleted: 1 });
    const after = await app.inject({ method: 'GET', url: '/api/messages?project_id=pdel' });
    expect(after.json().messages).toEqual([]);
  });

});
