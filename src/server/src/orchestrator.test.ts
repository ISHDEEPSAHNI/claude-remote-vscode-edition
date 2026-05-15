/**
 * Tests the multi-turn resume-cache lifecycle in the orchestrator without
 * actually spawning claude. We stub createSubprocess to capture the
 * resumeSessionId arg and drive lifecycle events synthetically.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import type { Project } from './types.js';

const CONFIG_DIR = path.join(os.homedir(), '.claude-remote');

function writeFakeConfig() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  const cfg = {
    version: '1',
    pin_hmac: '',
    pin_salt: '',
    paired: true,
    hmac_secret: Buffer.alloc(32).toString('base64'),
    tunnel_url: 'http://127.0.0.1:4000',
    vapid: { public_key: '', private_key: '', subject: 'mailto:test@example.com' },
    approval_timeout_seconds: 60,
    modes: { mode_a_enabled: true, mode_b_enabled: false, default_policy_offline: 'default-deny' },
    theme: 'auto',
    acknowledge_sleep_risk: false,
    callback_port: 38000,
    ws_port: 4000,
    log_level: 'info',
    created_at: new Date().toISOString(),
    schema_version: '1',
  };
  fs.writeFileSync(path.join(CONFIG_DIR, 'config.json'), JSON.stringify(cfg, null, 2));
}

function fakeProject(): Project {
  return {
    project_id: 'proj_test',
    mode: 'local',
    name: 'test',
    git_url: null,
    git_branch: null,
    local_path: '/tmp',
    working_dir: '/tmp',
    added_at: new Date().toISOString(),
    last_opened_at: new Date().toISOString(),
    total_sessions: 0,
  };
}

interface FakeHandle extends EventEmitter {
  send: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

function makeHandle(): FakeHandle {
  const e = new EventEmitter() as FakeHandle;
  e.send = vi.fn();
  e.stop = vi.fn().mockResolvedValue(undefined);
  return e;
}

const spawnSpy = vi.fn();
const spawnedHandles: FakeHandle[] = [];
const autoCommitMock = vi.fn(async () => ({
  committed: true,
  pushed: true,
  sha: 'abc1234',
  message: 'auto commit',
  secretWarnings: [] as string[],
}));

vi.mock('./subprocess/handle.js', () => ({
  createSubprocess: (opts: unknown) => {
    const h = makeHandle();
    spawnedHandles.push(h);
    spawnSpy(opts);
    return h;
  },
}));

vi.mock('./git/commit.js', () => ({
  autoCommitAndPush: (...args: unknown[]) => autoCommitMock(...args as []),
}));

describe('orchestrator multi-turn resume cache', () => {
  beforeEach(async () => {
    writeFakeConfig();
    spawnSpy.mockReset();
    autoCommitMock.mockClear();
    spawnedHandles.length = 0;
    const orch = await import('./orchestrator.js');
    orch.clearActiveProject();
  });

  afterEach(async () => {
    const orch = await import('./orchestrator.js');
    orch.clearActiveProject();
    fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
  });

  it('first prompt spawns without --resume; second prompt resumes after clean exit', async () => {
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } = await import('./orchestrator.js');

    setActiveProject(fakeProject());

    // Prompt #1
    const firstCall: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(firstCall, opts));
    await handlePromptFromPhone('hello');
    expect(firstCall.resumeSessionId).toBeFalsy();
    // Drive lifecycle: emit session_id, then clean exit
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_first');
    h1.emit('exit', 0, null);

    // Prompt #2 — should resume sess_first
    const secondCall: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(secondCall, opts));
    await handlePromptFromPhone('follow up');
    expect(secondCall.resumeSessionId).toBe('sess_first');

    clearActiveProject();
  });

  it('user Stop clears the resume cache', async () => {
    const { setActiveProject, handlePromptFromPhone, stopActiveSession, clearActiveProject } =
      await import('./orchestrator.js');

    setActiveProject(fakeProject());

    const first: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(first, opts));
    await handlePromptFromPhone('one');
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_user_stop');
    h1.emit('exit', 0, null);

    await stopActiveSession(); // user pressed Stop after the session ended

    const second: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(second, opts));
    await handlePromptFromPhone('two');
    expect(second.resumeSessionId).toBeFalsy();

    clearActiveProject();
  });

  it('crashed exit does NOT cache the session_id', async () => {
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } =
      await import('./orchestrator.js');

    setActiveProject(fakeProject());

    const first: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(first, opts));
    await handlePromptFromPhone('one');
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_crashed');
    h1.emit('exit', 1, 'SIGTERM'); // non-zero = crash

    const second: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(second, opts));
    await handlePromptFromPhone('two');
    expect(second.resumeSessionId).toBeFalsy();

    clearActiveProject();
  });

  it('switching projects wipes the resume cache', async () => {
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } =
      await import('./orchestrator.js');

    setActiveProject(fakeProject());

    const first: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(first, opts));
    await handlePromptFromPhone('one');
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_a');
    h1.emit('exit', 0, null);

    // Open a different project — clears cache
    setActiveProject({ ...fakeProject(), project_id: 'proj_other', working_dir: '/tmp/other' });

    const second: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(second, opts));
    await handlePromptFromPhone('two');
    expect(second.resumeSessionId).toBeFalsy();

    clearActiveProject();
  });

  it('subprocess error matching "session not found" resets cache and emits a system message', async () => {
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } =
      await import('./orchestrator.js');
    const { broadcastWs } = await import('./ws/gateway.js');
    const emitSpy = vi.spyOn(broadcastWs, 'emit');

    setActiveProject(fakeProject());

    // Establish a cached session_id first
    const first: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(first, opts));
    await handlePromptFromPhone('one');
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_will_expire');
    h1.emit('exit', 0, null);

    // Next prompt will simulate the CLI rejecting --resume
    const second: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(second, opts));
    await handlePromptFromPhone('two');
    const h2 = spawnedHandles.at(-1)!;
    h2.emit('error', new Error('Session not found: sess_will_expire'));

    const systemMessageEmits = emitSpy.mock.calls.filter((c) => c[0] === 'system_message');
    expect(systemMessageEmits.length).toBeGreaterThan(0);
    expect((systemMessageEmits[0]?.[1] as { text: string }).text).toMatch(/fresh conversation/i);

    // Third prompt should NOT pass the stale id
    const third: Record<string, unknown> = {};
    spawnSpy.mockImplementationOnce((opts: Record<string, unknown>) => Object.assign(third, opts));
    await handlePromptFromPhone('three');
    expect(third.resumeSessionId).toBeFalsy();

    emitSpy.mockRestore();
    clearActiveProject();
  });
});

describe('orchestrator auto-commit on session end (Story 7.2)', () => {
  beforeEach(async () => {
    writeFakeConfig();
    spawnSpy.mockReset();
    autoCommitMock.mockReset();
    autoCommitMock.mockResolvedValue({
      committed: true, pushed: true, sha: 'abc1234', message: 'auto commit', secretWarnings: [],
    });
    spawnedHandles.length = 0;
    const orch = await import('./orchestrator.js');
    orch.clearActiveProject();
  });

  afterEach(async () => {
    const orch = await import('./orchestrator.js');
    orch.clearActiveProject();
    fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
  });

  it('fires autoCommitAndPush when a Git-mode project session exits cleanly', async () => {
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } =
      await import('./orchestrator.js');
    const gitProject: Project = { ...fakeProject(), mode: 'git', working_dir: '/tmp/git_repo' };
    setActiveProject(gitProject);

    await handlePromptFromPhone('hi');
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_git_clean');
    h1.emit('exit', 0, null);

    // The auto-commit is fire-and-forget — give the microtask queue a tick
    await new Promise((r) => setTimeout(r, 10));

    expect(autoCommitMock).toHaveBeenCalledTimes(1);
    expect(autoCommitMock).toHaveBeenCalledWith('/tmp/git_repo');

    clearActiveProject();
  });

  it('does NOT fire autoCommitAndPush for local-mode projects', async () => {
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } =
      await import('./orchestrator.js');
    setActiveProject(fakeProject()); // mode = 'local'

    await handlePromptFromPhone('hi');
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_local_clean');
    h1.emit('exit', 0, null);

    await new Promise((r) => setTimeout(r, 10));
    expect(autoCommitMock).not.toHaveBeenCalled();

    clearActiveProject();
  });

  it('does NOT fire autoCommitAndPush on a crashed exit', async () => {
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } =
      await import('./orchestrator.js');
    setActiveProject({ ...fakeProject(), mode: 'git', working_dir: '/tmp/git_crash' });

    await handlePromptFromPhone('hi');
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_git_crashed');
    h1.emit('exit', 1, 'SIGTERM');

    await new Promise((r) => setTimeout(r, 10));
    expect(autoCommitMock).not.toHaveBeenCalled();

    clearActiveProject();
  });

  it('broadcasts auto_commit WS event with the commit sha on success', async () => {
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } =
      await import('./orchestrator.js');
    const { broadcastWs } = await import('./ws/gateway.js');
    const emitSpy = vi.spyOn(broadcastWs, 'emit');
    setActiveProject({ ...fakeProject(), mode: 'git', working_dir: '/tmp/git_repo' });

    await handlePromptFromPhone('hi');
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_event');
    h1.emit('exit', 0, null);

    await new Promise((r) => setTimeout(r, 20));
    const commits = emitSpy.mock.calls.filter((c) => c[0] === 'auto_commit');
    expect(commits.length).toBeGreaterThan(0);
    expect(commits[0]?.[1]).toMatchObject({ sha: 'abc1234' });

    emitSpy.mockRestore();
    clearActiveProject();
  });

  it('broadcasts auto_commit_skipped when secret patterns are detected', async () => {
    autoCommitMock.mockResolvedValue({
      committed: false, pushed: false, secretWarnings: ['.env'],
    });
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } =
      await import('./orchestrator.js');
    const { broadcastWs } = await import('./ws/gateway.js');
    const emitSpy = vi.spyOn(broadcastWs, 'emit');
    setActiveProject({ ...fakeProject(), mode: 'git', working_dir: '/tmp/git_secret' });

    await handlePromptFromPhone('hi');
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_secret');
    h1.emit('exit', 0, null);

    await new Promise((r) => setTimeout(r, 20));
    const skipped = emitSpy.mock.calls.filter((c) => c[0] === 'auto_commit_skipped');
    expect(skipped.length).toBeGreaterThan(0);
    expect(skipped[0]?.[1]).toMatchObject({ reason: 'secret_pattern_detected' });

    emitSpy.mockRestore();
    clearActiveProject();
  });
});

describe('orchestrator tiered crash respawn (Story 10.1)', () => {
  beforeEach(async () => {
    writeFakeConfig();
    spawnSpy.mockReset();
    autoCommitMock.mockReset();
    spawnedHandles.length = 0;
    const orch = await import('./orchestrator.js');
    orch.clearActiveProject();
  });

  afterEach(async () => {
    const orch = await import('./orchestrator.js');
    orch.clearActiveProject();
    fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
  });

  it('first crash within 60s silently auto-respawns and emits cli_recovered', async () => {
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } =
      await import('./orchestrator.js');
    const { broadcastWs } = await import('./ws/gateway.js');
    const emitSpy = vi.spyOn(broadcastWs, 'emit');

    setActiveProject(fakeProject());
    await handlePromptFromPhone('initial prompt');
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    const h1 = spawnedHandles.at(-1)!;
    h1.emit('session_id', 'sess_first_crash');
    h1.emit('exit', 1, 'SIGTERM');

    await new Promise((r) => setTimeout(r, 30));

    expect(spawnSpy).toHaveBeenCalledTimes(2);
    const respawnArgs = spawnSpy.mock.calls[1]![0] as { prompt: string };
    expect(respawnArgs.prompt).toBe('initial prompt');

    const recoveredEmits = emitSpy.mock.calls.filter((c) => c[0] === 'cli_recovered');
    expect(recoveredEmits.length).toBe(1);
    expect(recoveredEmits[0]?.[1]).toMatchObject({ prompt_replayed: true });

    emitSpy.mockRestore();
    clearActiveProject();
  });

  it('second crash within 60s does NOT respawn and emits cli_fatal_crash', async () => {
    const { setActiveProject, handlePromptFromPhone, clearActiveProject } =
      await import('./orchestrator.js');
    const { broadcastWs } = await import('./ws/gateway.js');
    const emitSpy = vi.spyOn(broadcastWs, 'emit');

    setActiveProject(fakeProject());
    await handlePromptFromPhone('try once');
    spawnedHandles.at(-1)!.emit('exit', 1, null);

    await new Promise((r) => setTimeout(r, 20));
    expect(spawnSpy).toHaveBeenCalledTimes(2);

    spawnedHandles.at(-1)!.emit('exit', 1, null);
    await new Promise((r) => setTimeout(r, 20));

    expect(spawnSpy).toHaveBeenCalledTimes(2);

    const fatalEmits = emitSpy.mock.calls.filter((c) => c[0] === 'cli_fatal_crash');
    expect(fatalEmits.length).toBe(1);
    expect(fatalEmits[0]?.[1]).toMatchObject({ reason: 'repeated_crash', exit_code: 1 });

    emitSpy.mockRestore();
    clearActiveProject();
  });

  it('user Stop interrupts crash respawn cycle', async () => {
    const { setActiveProject, handlePromptFromPhone, stopActiveSession, clearActiveProject } =
      await import('./orchestrator.js');
    setActiveProject(fakeProject());

    await handlePromptFromPhone('long-running');
    await stopActiveSession();

    spawnedHandles.at(-1)!.emit('exit', 1, null);
    await new Promise((r) => setTimeout(r, 20));

    expect(spawnSpy).toHaveBeenCalledTimes(1);
    clearActiveProject();
  });
});
