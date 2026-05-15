#!/usr/bin/env node
/**
 * End-to-end test using REAL claude CLI to verify Mode B → transcript watcher
 * → WS broadcast → (in a real PWA) VS Code Activity screen.
 *
 * What this does:
 *   1. Reset server config + setup fresh pairing
 *   2. Enable Mode B (installs user-level PreToolUse hook at ~/.claude/settings.json)
 *   3. Pre-trust THIS dev cwd so the Anthropic Claude Code session that's
 *      running these tests doesn't get locked out by the hook
 *   4. Set offline policy to default-allow so the hook doesn't park
 *      (we have no phone connected, so it would otherwise deny)
 *   5. Spawn `claude --print` in a temp dir (NOT trusted) — its tool calls
 *      will fire the hook, which auto-allows via offline policy
 *   6. Open a WebSocket as an observer; collect events
 *   7. Assert we saw vscode_session_started + at least one token_delta with
 *      source='vscode' targeting the spawned session_id
 *   8. Teardown: disable Mode B (uninstalls hook)
 *
 * Why this exists: Playwright + real claude is finicky (shared browser
 * context + long-running subprocess). A pure Node script is the cleanest way
 * to prove the end-to-end pipe with the actual claude binary.
 */
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';

const BASE = 'http://127.0.0.1:4000';
const PIN = '1234';
const DEV_CWD = process.env.DEV_CWD || '<your-repo-path>';

const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), 'real-claude-e2e-'));
fs.writeFileSync(path.join(tmpProject, 'hello.txt'), 'sample content\n');

async function http(method, urlPath, body, headers = {}) {
  // Only set Content-Type when there's actually a body — Fastify rejects
  // empty JSON bodies otherwise.
  const finalHeaders = body ? { 'Content-Type': 'application/json', ...headers } : { ...headers };
  const res = await fetch(`${BASE}${urlPath}`, {
    method, headers: finalHeaders,
    body: body ? JSON.stringify(body) : undefined,
  });
  let parsed = null;
  try { parsed = await res.json(); } catch { /* may have no body */ }
  return { status: res.status, body: parsed };
}

function log(...args) {
  console.log(`[real-claude-e2e]`, ...args);
}

async function main() {
  log(`tmp project: ${tmpProject}`);
  log(`dev cwd (trusted): ${DEV_CWD}`);

  // 1. Reset
  try { execSync('rm -rf ~/.claude-remote', { stdio: 'ignore' }); } catch {}
  try { execSync('rm -f ~/.claude/settings.json', { stdio: 'ignore' }); } catch {}
  await http('POST', '/api/__test/reset');
  log('reset done');

  // 2. Setup auth (legacy setup-pin path)
  const setup = await http('POST', '/api/auth/setup-pin', { pin: PIN });
  if (!setup.body?.session_token) throw new Error(`setup failed: ${JSON.stringify(setup)}`);
  const token = setup.body.session_token;
  const auth = { Authorization: `Bearer ${token}` };
  log('token issued');

  // 3. Enable Mode B (installs hook)
  const enable = await http('POST', '/api/settings/mode-b/enable', null, auth);
  if (enable.status !== 200) throw new Error(`mode-b enable failed: ${JSON.stringify(enable)}`);
  log('mode B enabled');

  // 4. Trust the dev cwd + set offline default-allow
  await http('PATCH', '/api/settings', {
    modes: {
      default_policy_offline: 'default-allow',
      trusted_cwds: [DEV_CWD],
    },
  }, auth);
  log('trusted_cwds + offline policy set');

  // 5. Open the WS as an observer BEFORE spawning claude so we don't miss events
  const events = [];
  const ws = new WebSocket(`ws://127.0.0.1:4000/ws?token=${encodeURIComponent(token)}`);
  await new Promise((resolve, reject) => {
    ws.on('open', () => {
      log('ws connected');
      resolve();
    });
    ws.on('error', reject);
    setTimeout(() => reject(new Error('ws open timeout')), 5000);
  });
  ws.on('message', (data) => {
    try {
      const ev = JSON.parse(data.toString());
      events.push(ev);
      if (ev.source === 'vscode' || ev.type === 'vscode_session_started') {
        log(`<- ws ${ev.type} source=${ev.source ?? '-'} session_id=${(ev.session_id ?? '').slice(0, 12)}…`);
      }
    } catch { /* ignore */ }
  });

  // 6. Spawn claude — prompt is designed to trigger at least one tool call
  log('spawning real claude in temp project…');
  const t0 = Date.now();
  const claudeOut = [];
  const claudeErr = [];
  const proc = spawn('claude', [
    '--print',
    '--output-format', 'stream-json',
    '--verbose',
    '--permission-mode', 'default',
    'Use the Read tool to read hello.txt in the current directory, then say done.',
  ], { cwd: tmpProject, env: { ...process.env, ANTHROPIC_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });

  // Auto-approve incoming approval requests via WS so claude can proceed.
  // Real users would approve from the phone; the test plays that role.
  const pendingApprovals = new Set();
  ws.on('message', (data) => {
    try {
      const ev = JSON.parse(data.toString());
      if (ev.type === 'approval_request' && ev.data?.tool_use_id && !pendingApprovals.has(ev.data.tool_use_id)) {
        pendingApprovals.add(ev.data.tool_use_id);
        ws.send(JSON.stringify({
          type: 'approval_response',
          data: { tool_use_id: ev.data.tool_use_id, decision: 'allow', reason: 'auto-approved by e2e observer' },
        }));
        log(`-> auto-approved ${ev.data.tool_name} (${String(ev.data.tool_use_id).slice(0, 12)}…)`);
      }
    } catch { /* ignore */ }
  });
  proc.stdout.on('data', (b) => claudeOut.push(b));
  proc.stderr.on('data', (b) => claudeErr.push(b));

  const exitCode = await new Promise((resolve) => {
    proc.on('exit', (code) => resolve(code));
    // Give it a generous timeout — first claude invocation can take time
    setTimeout(() => { proc.kill('SIGTERM'); resolve(null); }, 120_000);
  });
  const claudeDuration = Date.now() - t0;
  log(`claude exited with ${exitCode} in ${claudeDuration}ms`);

  if (exitCode !== 0) {
    log(`stderr: ${Buffer.concat(claudeErr).toString().slice(0, 500)}`);
  }

  // 7. Wait an extra moment for transcript watcher to flush
  await new Promise((r) => setTimeout(r, 1500));
  ws.close();

  // 8. Assertions
  log('---');
  log(`events received: ${events.length}`);
  const vscodeStarted = events.filter((e) => e.type === 'vscode_session_started');
  const tokenDeltas = events.filter((e) => e.type === 'token_delta' && e.source === 'vscode');
  const toolUses = events.filter((e) => e.type === 'tool_use' && e.source === 'vscode');
  log(`vscode_session_started: ${vscodeStarted.length}`);
  log(`token_delta (vscode):   ${tokenDeltas.length}`);
  log(`tool_use (vscode):      ${toolUses.length}`);

  let failures = 0;
  if (vscodeStarted.length === 0) { log('FAIL: no vscode_session_started event'); failures++; }
  if (tokenDeltas.length === 0 && toolUses.length === 0) {
    log('FAIL: no streamed events (token_delta or tool_use) with source=vscode');
    failures++;
  }
  if (failures === 0) {
    log('PASS: real claude session → server transcript watcher → WS broadcast all working');
  }

  // 9. Teardown
  try {
    await http('POST', '/api/settings/mode-b/disable', null, auth);
    log('mode B disabled');
  } catch (e) { log(`mode B disable failed: ${e.message}`); }
  try { execSync('rm -f ~/.claude/settings.json', { stdio: 'ignore' }); } catch {}
  try { fs.rmSync(tmpProject, { recursive: true, force: true }); } catch {}

  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('[real-claude-e2e] fatal:', err);
  // Try to clean up even on fatal error
  try { execSync('rm -f ~/.claude/settings.json', { stdio: 'ignore' }); } catch {}
  try { fs.rmSync(tmpProject, { recursive: true, force: true }); } catch {}
  process.exit(2);
});
