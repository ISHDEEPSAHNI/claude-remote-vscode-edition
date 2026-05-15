/**
 * Tests for POST /api/files/content (file editing on phone) — focused on
 * the safety boundary (path-traversal, target-is-directory, size limit) and
 * atomic write semantics.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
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

const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-file-edit-'));

vi.mock('../orchestrator.js', () => ({
  getActiveProject: () => ({
    project_id: 'p1', mode: 'local', name: 'test', git_url: null, git_branch: null,
    local_path: projectDir, working_dir: projectDir,
    added_at: new Date().toISOString(), last_opened_at: new Date().toISOString(),
    total_sessions: 0,
  }),
  getActiveSessionId: () => null,
  setActiveProject: () => {},
  clearActiveProject: () => {},
  stopActiveSession: async () => ({ stopped: false }),
  handlePromptFromPhone: async () => {},
}));

describe('POST /api/files/content (file editing)', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    writeFakeConfig();
    const { filesRoutes } = await import('./files.js');
    app = Fastify({ logger: false });
    await app.register(filesRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
    // Clean test files but keep the tmpdir for the next test
    for (const f of fs.readdirSync(projectDir)) {
      fs.rmSync(path.join(projectDir, f), { recursive: true, force: true });
    }
  });

  it('writes a new file inside the project', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/files/content',
      payload: { path: 'note.txt', content: 'hello world' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, size: 'hello world'.length });
    expect(fs.readFileSync(path.join(projectDir, 'note.txt'), 'utf-8')).toBe('hello world');
  });

  it('overwrites an existing file atomically (tmp + rename)', async () => {
    fs.writeFileSync(path.join(projectDir, 'a.md'), 'original');
    const res = await app.inject({
      method: 'POST', url: '/api/files/content',
      payload: { path: 'a.md', content: 'overwritten' },
    });
    expect(res.statusCode).toBe(200);
    expect(fs.readFileSync(path.join(projectDir, 'a.md'), 'utf-8')).toBe('overwritten');
    // No stray .tmp files left behind
    const stragglers = fs.readdirSync(projectDir).filter((n) => n.includes('.tmp.'));
    expect(stragglers).toEqual([]);
  });

  it('creates parent dirs as needed', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/files/content',
      payload: { path: 'nested/dir/here/x.txt', content: 'x' },
    });
    expect(res.statusCode).toBe(200);
    expect(fs.existsSync(path.join(projectDir, 'nested/dir/here/x.txt'))).toBe(true);
  });

  it('rejects path traversal outside the project', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/files/content',
      payload: { path: '../escape.txt', content: 'evil' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'PATH_TRAVERSAL_REJECTED' });
  });

  it('rejects writes targeting an existing directory', async () => {
    fs.mkdirSync(path.join(projectDir, 'mydir'));
    const res = await app.inject({
      method: 'POST', url: '/api/files/content',
      payload: { path: 'mydir', content: 'x' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'TARGET_IS_DIRECTORY' });
  });

  it('rejects content larger than 1 MB', async () => {
    const big = 'a'.repeat(1_000_001);
    const res = await app.inject({
      method: 'POST', url: '/api/files/content',
      payload: { path: 'big.txt', content: big },
    });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ error: 'CONTENT_TOO_LARGE' });
  });

  it('rejects missing path or content', async () => {
    const r1 = await app.inject({ method: 'POST', url: '/api/files/content', payload: { content: 'x' } });
    const r2 = await app.inject({ method: 'POST', url: '/api/files/content', payload: { path: 'x.txt' } });
    expect(r1.statusCode).toBe(400);
    expect(r2.statusCode).toBe(400);
  });
});
