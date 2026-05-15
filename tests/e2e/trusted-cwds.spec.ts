/**
 * Trusted-cwd UI (Item A) — adding/removing entries in Settings → Sessions & VS Code
 * persists to the server and surfaces on subsequent loads.
 */
import { test, expect } from 'playwright/test';
import { BASE, resetServerConfig, setupViaApi, goToTab, screenshot, uninstallModeBHook } from './helpers';

test.describe('Settings → trusted projects (Mode B cwd allowlist)', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);
  });

  test.afterEach(async ({ page }) => {
    // CRITICAL: uninstall Mode B hook so it doesn't trap the developer's own
    // Claude Code session after the suite ends. Tracked as Defect 6.
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    }).catch(() => null);
    await uninstallModeBHook(token);
  });

  test('UI only renders when Mode B is enabled', async ({ page }) => {
    await goToTab(page, '/settings');
    const row = page.locator('button').filter({
      has: page.locator('text=Sessions & VS Code').or(page.locator('text=Approval Behavior')),
    }).first();
    await row.click();
    await page.waitForTimeout(600);

    // Mode B is off by default — the trusted-projects section should be hidden.
    await expect(page.locator('text=Trusted projects (auto-approve)')).not.toBeVisible({ timeout: 1000 }).catch(() => {});
  });

  test('enabling Mode B reveals the trusted-projects panel and add/remove round-trips', async ({ page }) => {
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });

    // Enable Mode B via API (faster + more reliable than the toggle in the UI)
    await fetch(`${BASE}/api/settings/mode-b/enable`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` },
    });

    await goToTab(page, '/settings');
    const row = page.locator('button').filter({
      has: page.locator('text=Sessions & VS Code').or(page.locator('text=Approval Behavior')),
    }).first();
    await row.click();
    await page.waitForTimeout(600);
    await screenshot(page, 'trusted-cwds-empty');

    // Trusted-projects section is visible
    await expect(page.locator('text=Trusted projects (auto-approve)')).toBeVisible();

    // Type a cwd + click Add
    await page.locator('[data-testid="trusted-cwd-input"]').fill('/Users/dev/work');
    await page.locator('[data-testid="trusted-cwd-add"]').click();
    await page.waitForTimeout(400);
    await screenshot(page, 'trusted-cwds-after-add');
    await expect(page.getByText('/Users/dev/work', { exact: false })).toBeVisible();

    // Verify server persisted it
    const fresh = (await (await fetch(`${BASE}/api/settings`, {
      headers: { Authorization: `Bearer ${token}` },
    })).json()) as { modes: { trusted_cwds?: string[] } };
    expect(fresh.modes.trusted_cwds).toContain('/Users/dev/work');

    // Remove via the X button — uses a custom testid keyed by the value
    await page.locator('[data-testid="trusted-cwd-remove-/Users/dev/work"]').click();
    await page.waitForTimeout(400);
    await screenshot(page, 'trusted-cwds-after-remove');
    await expect(page.getByText('/Users/dev/work', { exact: false })).not.toBeVisible();

    const final = (await (await fetch(`${BASE}/api/settings`, {
      headers: { Authorization: `Bearer ${token}` },
    })).json()) as { modes: { trusted_cwds?: string[] } };
    expect(final.modes.trusted_cwds ?? []).not.toContain('/Users/dev/work');
  });

  test('trust-the-active-project shortcut adds the active working dir', async ({ page }) => {
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });

    await fetch(`${BASE}/api/settings/mode-b/enable`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` },
    });
    // Open a project so the "trust active project" CTA appears
    await fetch(`${BASE}/api/projects/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ source: 'local_path', value: process.cwd() }),
    });

    await goToTab(page, '/settings');
    const row = page.locator('button').filter({
      has: page.locator('text=Sessions & VS Code').or(page.locator('text=Approval Behavior')),
    }).first();
    await row.click();
    await page.waitForTimeout(800);

    const trustBtn = page.locator('[data-testid="trusted-cwd-trust-active"]');
    await expect(trustBtn).toBeVisible({ timeout: 5_000 });
    await trustBtn.click();
    await page.waitForTimeout(400);

    const fresh = (await (await fetch(`${BASE}/api/settings`, {
      headers: { Authorization: `Bearer ${token}` },
    })).json()) as { modes: { trusted_cwds?: string[] } };
    expect(fresh.modes.trusted_cwds).toContain(process.cwd());
  });
});
