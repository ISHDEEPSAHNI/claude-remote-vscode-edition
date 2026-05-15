/**
 * Story 6.2 — /api/projects/create-repo route logic.
 * Mocks gh + cloneOrPull so we don't hit GitHub or the filesystem.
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
      version: '1',
      pin_hmac: '', pin_salt: '', paired: true,
      hmac_secret: Buffer.alloc(32).toString('base64'),
      tunnel_url: 'http://127.0.0.1:4000',
      vapid: { public_key: 'pub', private_key: 'priv', subject: 'mailto:t@e' },
      approval_timeout_seconds: 60,
      modes: { mode_a_enabled: true, mode_b_enabled: false, default_policy_offline: 'default-deny' },
      theme: 'auto', acknowledge_sleep_risk: false,
      callback_port: 38000, ws_port: 4000, log_level: 'info',
      created_at: new Date().toISOString(), schema_version: '1',
    }),
  );
}

const spawnSyncMock = vi.fn();
const cloneOrPullMock = vi.fn();

vi.mock('node:child_process', async () => {
  const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  return {
    ...actual,
    spawnSync: (...args: unknown[]) => spawnSyncMock(...args),
  };
});

vi.mock('../git/clone-pull.js', () => ({
  cloneOrPull: (...args: unknown[]) => cloneOrPullMock(...args),
  parseGitUrl: (url: string) => {
    const m = url.match(/github\.com\/([^/]+)\/([^/?#.]+)/);
    return m ? { owner: m[1]!, repo: m[2]! } : null;
  },
}));

describe('POST /api/projects/create-repo', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    writeFakeConfig();
    spawnSyncMock.mockReset();
    cloneOrPullMock.mockReset();
    const { projectsRoutes } = await import('./projects.js');
    app = Fastify({ logger: false });
    await app.register(projectsRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
  });

  it('returns 400 for an invalid repo name', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/projects/create-repo',
      payload: { name: 'has spaces', visibility: 'private' },
    });
    expect(res.statusCode).toBe(400);
    expect(spawnSyncMock).not.toHaveBeenCalled();
  });

  it('returns 502 when gh exits non-zero, forwarding stderr', async () => {
    spawnSyncMock.mockReturnValue({ status: 1, stderr: 'GraphQL: Name already exists', stdout: '' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/projects/create-repo',
      payload: { name: 'taken', visibility: 'private' },
    });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: 'GH_CREATE_FAILED', message: 'GraphQL: Name already exists' });
  });

  it('returns 502 when gh succeeds but stdout has no URL', async () => {
    spawnSyncMock.mockReturnValue({ status: 0, stderr: '', stdout: 'no url here' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/projects/create-repo',
      payload: { name: 'weird', visibility: 'private' },
    });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: 'GH_CREATE_FAILED' });
  });

  it('happy path: gh succeeds, URL is extracted, clone runs, project is created', async () => {
    spawnSyncMock.mockReturnValue({
      status: 0,
      stderr: '',
      stdout: 'https://github.com/your-org/test-repo\n',
    });
    cloneOrPullMock.mockResolvedValue({ working_dir: '/tmp/cr/test-repo' });

    const res = await app.inject({
      method: 'POST',
      url: '/api/projects/create-repo',
      payload: { name: 'test-repo', visibility: 'private' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.project).toMatchObject({
      mode: 'git',
      name: 'test-repo',
      git_url: 'https://github.com/your-org/test-repo',
      working_dir: '/tmp/cr/test-repo',
    });

    // gh was invoked with the expected args
    expect(spawnSyncMock).toHaveBeenCalledWith(
      'gh',
      ['repo', 'create', 'test-repo', '--private', '--confirm'],
      expect.objectContaining({ encoding: 'utf-8' }),
    );
  });

  it('respects visibility=public', async () => {
    spawnSyncMock.mockReturnValue({
      status: 0,
      stderr: '',
      stdout: 'https://github.com/your-org/pub-repo\n',
    });
    cloneOrPullMock.mockResolvedValue({ working_dir: '/tmp/cr/pub-repo' });

    await app.inject({
      method: 'POST',
      url: '/api/projects/create-repo',
      payload: { name: 'pub-repo', visibility: 'public' },
    });
    expect(spawnSyncMock).toHaveBeenCalledWith(
      'gh',
      ['repo', 'create', 'pub-repo', '--public', '--confirm'],
      expect.anything(),
    );
  });
});
