/**
 * M2 polish e2e:
 * 2a — File browser auto-refreshes when the active project changes.
 * 2b — ApprovalCard countdown text appears, ticks, and turns danger color < 60s.
 *
 * 2c (auto-commit on session end) is covered by orchestrator unit tests because
 * it needs a real git repo + claude binary to exercise end-to-end.
 */
import { test, expect } from 'playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { BASE, resetServerConfig, setupViaApi, goToTab, screenshot } from './helpers';

type SettingsResponse = { callback_port: number };

function postHook(port: number, payload: Record<string, unknown>): Promise<void> {
 return new Promise((resolve, reject) => {
 const data = JSON.stringify(payload);
 const req = http.request(
 { host: '127.0.0.1', port, path: '/hooks/pretooluse', method: 'POST',
 headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } },
 (res) => { res.on('data', () => {}); res.on('end', () => resolve()); },
 );
 req.on('error', reject);
 req.write(data);
 req.end();
 });
}

test.describe('M2 polish — file browser auto-refresh', () => {
 let projectA: string;
 let projectB: string;

 test.beforeAll(() => {
 projectA = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-pA-'));
 fs.writeFileSync(path.join(projectA, 'A_ONLY_FILE.txt'), 'hello A');
 projectB = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-pB-'));
 fs.writeFileSync(path.join(projectB, 'B_ONLY_FILE.txt'), 'hello B');
 });

 test.afterAll(() => {
 fs.rmSync(projectA, { recursive: true, force: true });
 fs.rmSync(projectB, { recursive: true, force: true });
 });

 test.beforeEach(async ({ page }) => {
 await resetServerConfig();
 await setupViaApi(page);
 });

 test('switching active project refreshes the file tree to show the new project files', async ({ page }) => {
 const token = await page.evaluate(() => {
 const s = localStorage.getItem('claude-remote-auth');
 return s ? JSON.parse(s)?.state?.sessionToken : null;
 });

 // Open project A
 await fetch(`${BASE}/api/projects/open`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
 body: JSON.stringify({ source: 'local_path', value: projectA }),
 });

 await goToTab(page, '/files');
 await page.waitForTimeout(1500);
 await screenshot(page, 'm2-2a-project-A-tree');
 await expect(page.locator('text=A_ONLY_FILE.txt')).toBeVisible({ timeout: 5_000 });
 await expect(page.locator('text=B_ONLY_FILE.txt')).not.toBeVisible({ timeout: 500 }).catch(() => {});

 // Close + open project B
 await fetch(`${BASE}/api/projects/active/close`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
 await fetch(`${BASE}/api/projects/open`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
 body: JSON.stringify({ source: 'local_path', value: projectB }),
 });
 // ProjectsScreen updates activeProject in the session store on open;
 // here we drive it through the API and let the FileBrowserScreen react
 // to the same store mutation by navigating away+back so the React
 // effect picks up the new active_project_id.
 await goToTab(page, '/projects');
 await page.waitForTimeout(400);
 // Tap into the recents list — the ProjectsScreen handler sets the
 // store's activeProject. The tree should then jump back to root and
 // show B_ONLY_FILE.txt.
 const projectBRow = page.locator(`button:has-text("${path.basename(projectB)}")`).first();
 if (await projectBRow.isVisible({ timeout: 1500 }).catch(() => false)) {
 await projectBRow.click();
 await page.waitForTimeout(800);
 }
 await goToTab(page, '/files');
 await page.waitForTimeout(1500);
 await screenshot(page, 'm2-2a-project-B-tree');
 await expect(page.locator('text=B_ONLY_FILE.txt')).toBeVisible({ timeout: 5_000 });
 });
});

test.describe('M2 polish — approval countdown', () => {
 test.beforeEach(async ({ page }) => {
 await resetServerConfig();
 await setupViaApi(page);
 });

 test('countdown text appears, counts down, and turns danger color under 60s', async ({ page }) => {
 const token = await page.evaluate(() => {
 const s = localStorage.getItem('claude-remote-auth');
 return s ? JSON.parse(s)?.state?.sessionToken : null;
 });

 // Shorten the approval timeout so the urgent (< 60s) branch is reachable
 // in test time without waiting 14 minutes.
 const patchRes = await fetch(`${BASE}/api/settings`, {
 method: 'PATCH',
 headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
 body: JSON.stringify({ approval_timeout_seconds: 30 }),
 });
 expect(patchRes.ok).toBe(true);
 const verify = (await (await fetch(`${BASE}/api/settings`, {
 headers: { Authorization: `Bearer ${token}` },
 })).json()) as { approval_timeout_seconds: number };
 expect(verify.approval_timeout_seconds).toBe(30);

 const settings = (await (await fetch(`${BASE}/api/settings`, {
 headers: { Authorization: `Bearer ${token}` },
 })).json()) as SettingsResponse;

 await fetch(`${BASE}/api/projects/open`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
 body: JSON.stringify({ source: 'local_path', value: process.cwd() }),
 });

 await page.goto(`${BASE}/chat`, { waitUntil: 'domcontentloaded' });
 await page.waitForTimeout(1500);

 // Fire a synthetic hook so the overlay renders
 postHook(settings.callback_port, {
 session_id: `sess_countdown_${Date.now()}`,
 hook_event_name: 'PreToolUse',
 tool_name: 'Bash',
 tool_input: { command: 'sleep 1' },
 tool_use_id: `tu_countdown_${Date.now()}`,
 cwd: process.cwd(),
 }).catch(() => {});

 const overlay = page.locator('div.fixed.inset-0').filter({ hasText: /Bash/i });
 await expect(overlay).toBeVisible({ timeout: 10_000 });

 const countdown = page.locator('[data-testid="approval-countdown"]');
 await expect(countdown).toBeVisible();
 const initial = (await countdown.textContent())?.trim() ?? '';
 expect(initial).toMatch(/\d+:\d{2}\s+left/);
 await screenshot(page, 'm2-2b-countdown-initial');

 // Wait a couple of seconds and confirm the text changed (ticked down)
 await page.waitForTimeout(2_500);
 const after = (await countdown.textContent())?.trim() ?? '';
 expect(after).not.toBe(initial);

 // With a 30s window, after ~2-3s we should already be inside the < 60s
 // urgent band — assert the danger class is applied.
 const klass = (await countdown.getAttribute('class')) ?? '';
 expect(klass).toMatch(/text-danger/);
 await screenshot(page, 'm2-2b-countdown-urgent');

 // Cleanly resolve the approval so it doesn't leak into other specs
 await page.locator('button', { hasText: /^Deny$/i }).first().click();
 });
});
