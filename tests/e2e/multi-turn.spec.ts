/**
 * Multi-turn chat e2e — verifies the chat thread retains prior messages
 * across prompts (i.e. the UI doesn't reset between turns).
 *
 * The full --resume behavior (passing the prior session_id to a real claude
 * subprocess) is exercised by the orchestrator + spawn unit tests. This spec
 * focuses on the user-visible piece: two sequential prompts both render in
 * the same thread.
 */
import { test, expect } from 'playwright/test';
import { BASE, resetServerConfig, setupViaApi, screenshot } from './helpers';

test.describe('Multi-turn chat', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);
  });

  test.afterEach(async ({ page }) => {
    // Sending prompts via WS spawns a claude subprocess which can leak an
    // active session into the next spec (claude isn't installed on this Mac,
    // so the spawn ENOENTs and the handle's exit/error timing is jittery).
    // Explicitly stop + close so the orchestrator's `active` global is clean.
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });
    if (!token) return;
    await fetch(`${BASE}/api/projects/active/stop`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    await fetch(`${BASE}/api/projects/active/close`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  });

  test('two sequential user messages both persist in the chat thread', async ({ page }) => {
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });
    expect(token).toBeTruthy();

    await fetch(`${BASE}/api/projects/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ source: 'local_path', value: process.cwd() }),
    });

    await page.goto(`${BASE}/chat`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1_000);

    // Send first message via the WS path (the same path the InputBar uses).
    // We drive it through the input bar so the UI flow is exercised end-to-end.
    const input = page.locator('input[type="text"]').first();
    await input.fill('first prompt');
    await input.press('Enter');
    await page.waitForTimeout(500);
    await screenshot(page, 'multi-turn-after-first');

    await expect(page.locator('text=first prompt')).toBeVisible({ timeout: 4_000 });

    // Second prompt — should land in the same thread.
    await input.fill('second prompt');
    await input.press('Enter');
    await page.waitForTimeout(500);
    await screenshot(page, 'multi-turn-after-second');

    // BOTH prompts must remain visible — no reset.
    await expect(page.locator('text=first prompt')).toBeVisible();
    await expect(page.locator('text=second prompt')).toBeVisible();
  });
});
