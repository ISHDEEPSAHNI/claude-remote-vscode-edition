/**
 * Item I — conversation-history persistence.
 *
 * What we verify:
 *   1. Sending a prompt POSTs to /api/messages and the row is stored.
 *   2. After a hard reload, the ChatScreen fetches the prior conversation
 *      from the server and renders it (zero in-memory state).
 *   3. Wiping localStorage AND reloading still restores history from the
 *      server (i.e. the source of truth is the DB, not the client cache).
 */
import { test, expect } from 'playwright/test';
import { BASE, resetServerConfig, setupViaApi, goToTab, screenshot } from './helpers';

test.describe('Conversation history persistence', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);
    // Make sure the persisted messages cache from any prior context is gone
    // so the test asserts pure server-side reload behaviour.
    await page.evaluate(() => {
      localStorage.removeItem('claude-remote-messages');
    });

    // Open a local project so activeProject.project_id is real
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });
    await fetch(`${BASE}/api/projects/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ source: 'local_path', value: process.cwd() }),
    });
  });

  test('a sent prompt is persisted to /api/messages', async ({ page }) => {
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });

    await goToTab(page, '/chat');
    await page.waitForTimeout(1_000);

    // We need the PWA's activeProject in the session store to be set —
    // ProjectsScreen normally does this. Use a workaround: navigate via the
    // Projects tab to populate it via the same code path.
    await goToTab(page, '/projects');
    await page.waitForTimeout(400);
    // The "Recent" list will show the opened project — clicking it sets
    // activeProject and navigates to /chat.
    const recentRow = page.locator('button').filter({ hasText: /claude-remote/i }).first();
    if (await recentRow.isVisible({ timeout: 1500 }).catch(() => false)) {
      await recentRow.click();
      await page.waitForTimeout(400);
    } else {
      // Fallback: directly write activeProject into the session store
      const projectInfo = await (await fetch(`${BASE}/api/projects/active`, { headers: { Authorization: `Bearer ${token}` } })).json();
      await page.evaluate((p) => {
        // Reach into the zustand store on the global
        const stores = (window as unknown as { __cr_stores?: { session?: { setState: (s: unknown) => void } } }).__cr_stores;
        if (stores?.session) stores.session.setState({ activeProject: p });
      }, projectInfo.project);
    }
    await goToTab(page, '/chat');
    await page.waitForTimeout(800);

    const input = page.locator('input[type="text"]').first();
    await input.fill('hello persistent chat');
    await input.press('Enter');
    await page.waitForTimeout(800);

    // Verify the message was persisted server-side
    const projectInfo = await (await fetch(`${BASE}/api/projects/active`, { headers: { Authorization: `Bearer ${token}` } })).json();
    const pid = projectInfo.project.project_id;
    const fetched = await (await fetch(`${BASE}/api/messages?project_id=${encodeURIComponent(pid)}`, { headers: { Authorization: `Bearer ${token}` } })).json();
    expect(fetched.messages.length).toBeGreaterThanOrEqual(1);
    expect(fetched.messages.map((m: { text: string }) => m.text)).toContain('hello persistent chat');
  });

  test('after hard reload, server-side history is reloaded', async ({ page }) => {
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });
    const projectInfo = await (await fetch(`${BASE}/api/projects/active`, { headers: { Authorization: `Bearer ${token}` } })).json();
    const pid = projectInfo.project.project_id;

    // Seed the DB directly with three messages from a "prior session"
    for (const t of ['prior 1', 'prior 2', 'prior 3']) {
      await fetch(`${BASE}/api/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ project_id: pid, kind: 'user', text: t }),
      });
    }

    // Make sure activeProject is set in the session store, then navigate to /chat
    await goToTab(page, '/projects');
    await page.waitForTimeout(400);
    const recentRow = page.locator('button').filter({ hasText: /claude-remote/i }).first();
    if (await recentRow.isVisible({ timeout: 1500 }).catch(() => false)) {
      await recentRow.click();
      await page.waitForTimeout(600);
    }
    await goToTab(page, '/chat');
    await page.waitForTimeout(1200);

    await screenshot(page, 'persistence-restored');
    // All three prior messages should be present
    for (const t of ['prior 1', 'prior 2', 'prior 3']) {
      await expect(page.getByText(t, { exact: false })).toBeVisible({ timeout: 5_000 });
    }
  });

  test('wiping localStorage still restores history from the server', async ({ page }) => {
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });
    const projectInfo = await (await fetch(`${BASE}/api/projects/active`, { headers: { Authorization: `Bearer ${token}` } })).json();
    const pid = projectInfo.project.project_id;

    await fetch(`${BASE}/api/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ project_id: pid, kind: 'user', text: 'survives a wipe' }),
    });

    // Wipe localStorage's messages cache (auth + tunnelUrl preserved)
    await page.evaluate(() => {
      localStorage.removeItem('claude-remote-messages');
    });

    await goToTab(page, '/projects');
    await page.waitForTimeout(400);
    const recentRow = page.locator('button').filter({ hasText: /claude-remote/i }).first();
    if (await recentRow.isVisible({ timeout: 1500 }).catch(() => false)) {
      await recentRow.click();
      await page.waitForTimeout(600);
    }
    await goToTab(page, '/chat');
    await page.waitForTimeout(1200);

    await expect(page.getByText('survives a wipe', { exact: false })).toBeVisible({ timeout: 5_000 });
  });
});
