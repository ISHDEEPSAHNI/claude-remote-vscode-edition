/**
 * Tests for the hook callback server — focused on the trusted Mode A bypass.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import http from 'node:http';
import { startHookCallbackServer } from './callback.js';
import { sessionRegistry } from '../sessions.js';
import { pendingApprovals } from './pending-approvals.js';
import { broadcastWs } from '../ws/gateway.js';
import type { AppConfig, Session } from '../types.js';

function buildSession(overrides: Partial<Session> = {}): Session {
  return {
    session_id: 'sess_test',
    source: 'phone',
    mode: 'a',
    started_at: new Date().toISOString(),
    ended_at: null,
    project_id: null,
    cwd: '/tmp',
    permission_mode: 'default',
    subprocess_pid: null,
    settings_file_path: null,
    pending_approval_ids: [],
    status: 'thinking',
    total_tool_calls: 0,
    total_approvals_granted: 0,
    total_approvals_denied: 0,
    total_approvals_timed_out: 0,
    ...overrides,
  };
}

function buildConfig(callbackPort: number, trusted_cwds: string[] = []): AppConfig {
  return {
    version: '1',
    hmac_secret: 'test-secret',
    pin_hmac: '',
    pin_salt: '',
    vapid: { public_key: '', private_key: '', subject: 'mailto:test@example.com' },
    approval_timeout_seconds: 5,
    modes: {
      mode_a_enabled: true,
      mode_b_enabled: true,
      default_policy_offline: 'default-deny',
      trusted_cwds,
    },
    theme: 'auto',
    acknowledge_sleep_risk: false,
    tunnel_url: 'http://127.0.0.1:4000',
    callback_port: callbackPort,
    ws_port: 4000,
    log_level: 'info',
    created_at: new Date().toISOString(),
    schema_version: '1',
  };
}

function postHook(port: number, payload: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/hooks/pretooluse',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode ?? 0, body: body ? JSON.parse(body) : null });
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

describe('hook callback — trusted Mode A bypass', () => {
  let server: { close: () => Promise<void> };
  let port: number;

  beforeEach(async () => {
    // Pick a random unused port for each test
    port = 38000 + Math.floor(Math.random() * 1000);
    server = await startHookCallbackServer(buildConfig(port));
  });

  afterEach(async () => {
    await server.close();
    // Wipe registry between tests
    for (const s of sessionRegistry.list()) sessionRegistry.end(s.session_id, 'ended');
  });

  it('auto-allows when session is registered as mode=a (server-spawned)', async () => {
    sessionRegistry.register(buildSession({ session_id: 'sess_mode_a_known', mode: 'a', source: 'phone' }));

    const spy = vi.spyOn(broadcastWs, 'emit');
    const res = await postHook(port, {
      session_id: 'sess_mode_a_known',
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'ls' },
      tool_use_id: 'tu_bypass_1',
      cwd: '/tmp',
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: expect.stringMatching(/trusted mode a/i),
      },
    });
    // No approval_request should have been broadcast for a bypassed Mode A call
    const approvalEmits = spy.mock.calls.filter((c) => c[0] === 'approval_request');
    expect(approvalEmits).toHaveLength(0);
    // No pending approval entry should have been created
    expect(pendingApprovals.list().find((a) => a.tool_use_id === 'tu_bypass_1')).toBeUndefined();
    spy.mockRestore();
  });

  it('does NOT auto-allow when session is registered as mode=b (external)', async () => {
    sessionRegistry.register(buildSession({ session_id: 'sess_mode_b_known', mode: 'b', source: 'vscode' }));

    // With zero WS clients connected AND mode_b_enabled, offline default-deny policy fires —
    // so the callback returns deny synchronously without parking. This still proves the
    // bypass branch did NOT take it (otherwise the decision would be 'allow').
    const res = await postHook(port, {
      session_id: 'sess_mode_b_known',
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'ls' },
      tool_use_id: 'tu_no_bypass_1',
      cwd: '/tmp',
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: expect.stringMatching(/offline/i),
      },
    });
  });

  it('treats unknown session_ids as Mode B (no bypass)', async () => {
    const res = await postHook(port, {
      session_id: 'sess_never_seen',
      hook_event_name: 'PreToolUse',
      tool_name: 'Read',
      tool_input: { file_path: '/etc/hosts' },
      tool_use_id: 'tu_unknown_1',
      cwd: '/tmp',
    });

    // Offline policy denies (no WS clients, mode_b enabled in test config)
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
    // The session should have been implicitly registered as mode='b'
    const reg = sessionRegistry.get('sess_never_seen');
    expect(reg?.mode).toBe('b');
    expect(reg?.source).toBe('vscode');
  });
});

describe('hook callback — trusted-cwd bypass for Mode B', () => {
  let server: { close: () => Promise<void> };
  let port: number;

  afterEach(async () => {
    await server.close();
    for (const s of sessionRegistry.list()) sessionRegistry.end(s.session_id, 'ended');
  });

  it('auto-allows when cwd starts with a trusted prefix', async () => {
    port = 39000 + Math.floor(Math.random() * 1000);
    server = await startHookCallbackServer(buildConfig(port, ['/Users/dev/work']));

    const res = await postHook(port, {
      session_id: 'sess_trusted_cwd',
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'ls' },
      tool_use_id: 'tu_trusted_cwd_1',
      cwd: '/Users/dev/work/some-project',
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      hookSpecificOutput: {
        permissionDecision: 'allow',
        permissionDecisionReason: expect.stringMatching(/trusted working directory/i),
      },
    });
  });

  it('does NOT bypass when cwd does not match any trusted prefix', async () => {
    port = 39000 + Math.floor(Math.random() * 1000);
    server = await startHookCallbackServer(buildConfig(port, ['/Users/dev/work']));

    const res = await postHook(port, {
      session_id: 'sess_untrusted_cwd',
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'rm -rf /' },
      tool_use_id: 'tu_untrusted_cwd',
      cwd: '/Users/other/somewhere',
    });

    expect(res.status).toBe(200);
    // Falls through to offline policy (mode_b enabled, no clients) → deny
    expect(res.body).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
  });

  it('ignores empty-string entries in the trusted_cwds list', async () => {
    port = 39000 + Math.floor(Math.random() * 1000);
    // An empty prefix would match EVERYTHING — guard against accidental
    // wide-open trust if the user submits a blank row.
    server = await startHookCallbackServer(buildConfig(port, ['']));

    const res = await postHook(port, {
      session_id: 'sess_empty_prefix',
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'ls' },
      tool_use_id: 'tu_empty_prefix',
      cwd: '/anywhere',
    });

    expect(res.body).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
  });
});

describe('hook callback — VS Code Activity stream wiring', () => {
  let server: { close: () => Promise<void> };
  let port: number;

  afterEach(async () => {
    await server.close();
    for (const s of sessionRegistry.list()) sessionRegistry.end(s.session_id, 'ended');
  });

  it('starts the transcript watcher AND emits vscode_session_started even for trusted-cwd sessions', async () => {
    port = 40000 + Math.floor(Math.random() * 1000);
    server = await startHookCallbackServer(buildConfig(port, ['/Users/dev/trusted']));
    const { transcriptWatcher } = await import('../transcript-watcher.js');
    const emitSpy = vi.spyOn(broadcastWs, 'emit');

    const fakeTranscript = `/tmp/transcript-${Date.now()}.jsonl`;
    require('node:fs').writeFileSync(fakeTranscript, '');

    const res = await postHook(port, {
      session_id: 'sess_trusted_with_stream',
      transcript_path: fakeTranscript,
      hook_event_name: 'PreToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: 'README.md' },
      tool_use_id: 'tu_trusted_stream_1',
      cwd: '/Users/dev/trusted/myapp',
    });

    // Approval still auto-allows via the trusted-cwd path
    expect(res.body).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'allow' },
    });
    // AND the transcript watcher started so the stream is observable
    expect(transcriptWatcher.isWatching('sess_trusted_with_stream')).toBe(true);
    // AND a vscode_session_started event was broadcast
    const startEvents = emitSpy.mock.calls.filter((c) => c[0] === 'vscode_session_started');
    expect(startEvents.length).toBe(1);
    expect(startEvents[0]?.[1]).toMatchObject({
      session_id: 'sess_trusted_with_stream',
      cwd: '/Users/dev/trusted/myapp',
      first_tool: 'Edit',
    });

    transcriptWatcher.stop('sess_trusted_with_stream');
    emitSpy.mockRestore();
    require('node:fs').rmSync(fakeTranscript, { force: true });
  });

  it('does NOT start a watcher or emit vscode_session_started for Mode A sessions', async () => {
    port = 40000 + Math.floor(Math.random() * 1000);
    server = await startHookCallbackServer(buildConfig(port, []));
    sessionRegistry.register(buildSession({ session_id: 'sess_mode_a_ignored', mode: 'a', source: 'phone' }));
    const { transcriptWatcher } = await import('../transcript-watcher.js');
    const emitSpy = vi.spyOn(broadcastWs, 'emit');

    await postHook(port, {
      session_id: 'sess_mode_a_ignored',
      transcript_path: '/tmp/should-not-watch.jsonl',
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'ls' },
      tool_use_id: 'tu_mode_a_no_stream',
      cwd: '/tmp',
    });

    expect(transcriptWatcher.isWatching('sess_mode_a_ignored')).toBe(false);
    const startEvents = emitSpy.mock.calls.filter((c) => c[0] === 'vscode_session_started');
    expect(startEvents.length).toBe(0);
    emitSpy.mockRestore();
  });

  it('emits vscode_session_started only on the FIRST hook fire (subsequent fires are no-ops)', async () => {
    port = 40000 + Math.floor(Math.random() * 1000);
    server = await startHookCallbackServer(buildConfig(port, ['/Users/dev/trusted']));
    const { transcriptWatcher } = await import('../transcript-watcher.js');
    const emitSpy = vi.spyOn(broadcastWs, 'emit');

    const fakeTranscript = `/tmp/transcript-dup-${Date.now()}.jsonl`;
    require('node:fs').writeFileSync(fakeTranscript, '');

    // First hook fire
    await postHook(port, {
      session_id: 'sess_dup', transcript_path: fakeTranscript,
      hook_event_name: 'PreToolUse', tool_name: 'Bash',
      tool_input: { command: 'ls' }, tool_use_id: 'tu_dup_1',
      cwd: '/Users/dev/trusted/myapp',
    });
    // Second fire for the same session
    await postHook(port, {
      session_id: 'sess_dup', transcript_path: fakeTranscript,
      hook_event_name: 'PreToolUse', tool_name: 'Edit',
      tool_input: { file_path: 'a.md' }, tool_use_id: 'tu_dup_2',
      cwd: '/Users/dev/trusted/myapp',
    });

    const startEvents = emitSpy.mock.calls.filter((c) => c[0] === 'vscode_session_started');
    expect(startEvents.length).toBe(1);

    transcriptWatcher.stop('sess_dup');
    emitSpy.mockRestore();
    require('node:fs').rmSync(fakeTranscript, { force: true });
  });
});
