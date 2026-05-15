/**
 * End-to-end: approval flow exercised through the GlobalApprovalOverlay.
 *
 * Why this is not invoking the real claude CLI:
 *   The MVP claude binary requires subscription auth and would issue real tokens.
 *   The approval pipeline post-spawn (hook callback -> WS broadcast -> phone overlay
 *   -> WS approval_response -> hook decision) is identical regardless of which
 *   process fired the hook. We exercise that pipeline by POSTing a synthetic
 *   PreToolUse payload directly to the local hook callback port, with the same
 *   shape claude itself emits. The trusted Mode A bypass is covered separately by
 *   src/server/src/hooks/callback.test.ts.
 */
import { test, expect } from 'playwright/test';
import http from 'node:http';
import { BASE, resetServerConfig, setupViaApi, screenshot } from './helpers';

type SettingsResponse = { callback_port: number };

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

test.describe('Approval overlay end-to-end', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);
  });

  test('GlobalApprovalOverlay appears for a hook fire and Approve resolves the hook', async ({ page }) => {
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });
    expect(token).toBeTruthy();

    // Discover the callback port (random per-config in dev). publicConfig exposes it.
    const settings = (await (await fetch(`${BASE}/api/settings`, {
      headers: { Authorization: `Bearer ${token}` },
    })).json()) as SettingsResponse;
    expect(settings.callback_port).toBeGreaterThan(0);

    // Open a project so the chat area is interactive and the WS is connected.
    const projectPath = process.cwd();
    const openRes = await fetch(`${BASE}/api/projects/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ source: 'local_path', value: projectPath }),
    });
    expect(openRes.ok).toBe(true);

    // The PWA must be connected to the WS before the hook fires, otherwise the
    // server's "no clients connected" offline policy will deny immediately.
    await page.goto(`${BASE}/chat`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => {
        const s = (window as unknown as { __wsConnected?: boolean }).__wsConnected;
        return s === true || document.querySelectorAll('[data-ws-status="connected"]').length > 0
          || !document.body.textContent?.includes('Connecting');
      },
      { timeout: 8_000 },
    ).catch(() => { /* fall through — server may not expose this; small wait below */ });
    await page.waitForTimeout(1_500);

    const toolUseId = `tu_e2e_${Date.now()}`;
    const sessionId = `sess_e2e_${Date.now()}`;

    // Fire the hook in a background HTTP request — it will park until the phone responds.
    const hookPromise = postHook(settings.callback_port, {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'ls -la' },
      tool_use_id: toolUseId,
      cwd: projectPath,
    });

    // Overlay should pop up. The ApprovalCard renders the tool name and command.
    const overlay = page.locator('div.fixed.inset-0').filter({ hasText: /Bash/i });
    await expect(overlay).toBeVisible({ timeout: 10_000 });
    await screenshot(page, 'mode-a-approval-overlay');

    await expect(page.locator('text=ls -la')).toBeVisible();

    // Click Approve. Card buttons are typically labelled Approve / Deny.
    const approveBtn = page.locator('button', { hasText: /^Approve$/i }).first();
    await approveBtn.click();

    // The parked hook request now resolves with the allow decision.
    const result = await Promise.race([
      hookPromise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('hook timed out waiting for approval')), 10_000)),
    ]);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
      },
    });

    // Overlay disappears once the approval is resolved.
    await expect(overlay).not.toBeVisible({ timeout: 4_000 });
    await screenshot(page, 'mode-a-approval-resolved');
  });

  test('Deny path returns deny to the hook and clears the overlay', async ({ page }) => {
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });

    const settings = (await (await fetch(`${BASE}/api/settings`, {
      headers: { Authorization: `Bearer ${token}` },
    })).json()) as SettingsResponse;

    const projectPath = process.cwd();
    await fetch(`${BASE}/api/projects/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ source: 'local_path', value: projectPath }),
    });

    await page.goto(`${BASE}/chat`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1_500);

    const toolUseId = `tu_deny_${Date.now()}`;
    const sessionId = `sess_deny_${Date.now()}`;

    const hookPromise = postHook(settings.callback_port, {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: '.env', new_string: 'leak' },
      tool_use_id: toolUseId,
      cwd: projectPath,
    });

    const overlay = page.locator('div.fixed.inset-0').filter({ hasText: /Edit/i });
    await expect(overlay).toBeVisible({ timeout: 10_000 });
    await screenshot(page, 'mode-a-deny-overlay');

    const denyBtn = page.locator('button', { hasText: /^Deny$/i }).first();
    await denyBtn.click();

    const result = await hookPromise;
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });

    await expect(overlay).not.toBeVisible({ timeout: 4_000 });
  });
});
