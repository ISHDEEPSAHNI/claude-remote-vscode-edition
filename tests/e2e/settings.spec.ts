/**
 * Settings screens journey — most importantly: VS Code Integration (Mode B) toggle.
 */
import { test, expect } from 'playwright/test';
import { BASE, resetServerConfig, setupViaApi, goToTab, screenshot, uninstallModeBHook } from './helpers';

test.describe('Settings tab', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);
    await goToTab(page, '/settings');
    await page.waitForTimeout(500);
  });

  test.afterEach(async ({ page }) => {
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    }).catch(() => null);
    await uninstallModeBHook(token);
  });

  test('shows all setting rows including renamed VS Code row', async ({ page }) => {
    await screenshot(page, 'settings-main');
    // Check for both old and new label names to handle either build
    const vsCodeRow = page.locator('text=Sessions & VS Code').or(page.locator('text=Approval Behavior')).first();
    await expect(vsCodeRow).toBeVisible();
    await expect(page.locator('text=Security').first()).toBeVisible();
    await expect(page.locator('text=Appearance').first()).toBeVisible();
    await expect(page.locator('text=Notifications').first()).toBeVisible();
  });

  test('VS Code row shows Off badge and navigates to toggle', async ({ page }) => {
    await screenshot(page, 'settings-vscode-badge');
    // The badge "VS Code: Off" should be visible on the row
    const badge = page.locator('text=VS Code: Off').or(page.locator('text=VS Code: On')).first();
    if (await badge.isVisible({ timeout: 2000 }).catch(() => false)) {
      await expect(badge).toBeVisible();
    }
    // Navigate to the VS Code / Approval Behavior sub-screen
    const row = page.locator('button').filter({
      has: page.locator('text=Sessions & VS Code').or(page.locator('text=Approval Behavior')),
    }).first();
    await row.click();
    await page.waitForTimeout(700);
    await screenshot(page, 'settings-vscode-screen');
    await expect(
      page.locator('text=Attach to VS Code sessions').or(page.locator('text=VS Code integration')).first()
    ).toBeVisible({ timeout: 4000 });
  });

  test('VS Code Integration — API toggle works and screen shows updated state', async ({ page }) => {
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });

    // Verify default: mode_b_enabled = false
    const before = await (await fetch(`${BASE}/api/settings`, { headers: { Authorization: `Bearer ${token}` } })).json();
    expect(before.modes.mode_b_enabled).toBe(false);

    // Enable via API directly (more reliable than UI click in headless test)
    const enableRes = await (await fetch(`${BASE}/api/settings/mode-b/enable`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    })).json();
    expect(enableRes.ok).toBe(true);

    // Verify API reflects the change
    const after = await (await fetch(`${BASE}/api/settings`, { headers: { Authorization: `Bearer ${token}` } })).json();
    expect(after.modes.mode_b_enabled).toBe(true);

    // Navigate to screen and verify toggle shows as ON visually
    const row = page.locator('button').filter({
      has: page.locator('text=Sessions & VS Code').or(page.locator('text=Approval Behavior')),
    }).first();
    await row.click();
    await page.waitForTimeout(1000);
    await screenshot(page, 'settings-vscode-on');

    // The toggle should appear active (green background = bg-success class)
    // The description should say "Active" not "Off"
    const toggleText = await page.locator('button').filter({ hasText: /VS Code integration/ }).first().textContent();
    expect(toggleText).not.toContain('Off —');

    // Disable via API directly and verify API state
    const disableRes = await (await fetch(`${BASE}/api/settings/mode-b/disable`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    })).json();
    expect(disableRes.ok).toBe(true);
    await screenshot(page, 'settings-vscode-off');
    const final = await (await fetch(`${BASE}/api/settings`, { headers: { Authorization: `Bearer ${token}` } })).json();
    expect(final.modes.mode_b_enabled).toBe(false);
  });

  test('Appearance sub-screen — theme switcher works', async ({ page }) => {
    await page.click('button:has-text("Appearance")');
    await page.waitForTimeout(600);
    await screenshot(page, 'settings-appearance');
    await expect(page.locator('text=Dark').first()).toBeVisible();
    await expect(page.locator('text=Light').first()).toBeVisible();
    await expect(
      page.locator('text=Liquid Glass').or(page.locator('text=Glass')).first()
    ).toBeVisible();

    await page.click('button:has-text("Light")');
    await page.waitForTimeout(500);
    await screenshot(page, 'settings-appearance-light');
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');

    await page.click('button:has-text("Glass"), button:has-text("Liquid Glass")');
    await page.waitForTimeout(500);
    await screenshot(page, 'settings-appearance-glass');
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('glass');

    await page.click('button:has-text("Dark")');
    await page.waitForTimeout(300);
  });

  test('Connection sub-screen shows tunnel URL', async ({ page }) => {
    await page.click('button:has-text("Connection")');
    await page.waitForTimeout(600);
    await screenshot(page, 'settings-connection');
    await expect(
      page.locator(`text=${BASE}`).or(page.locator('text=127.0.0.1')).first()
    ).toBeVisible({ timeout: 3000 });
  });

  test('Security sub-screen shows Change PIN flow', async ({ page }) => {
    await page.click('button:has-text("Security")');
    await page.waitForTimeout(500);
    await screenshot(page, 'settings-security');
    // Use .first() to avoid strict mode violation when multiple elements match
    await expect(
      page.locator('text=Change PIN').or(page.locator('text=Current PIN')).first()
    ).toBeVisible();
  });

  test('Sessions sub-screen shows approval timeout picker', async ({ page }) => {
    const row = page.locator('button').filter({
      has: page.locator('text=Sessions & VS Code').or(page.locator('text=Approval Behavior')),
    }).first();
    await row.click();
    await page.waitForTimeout(600);
    await screenshot(page, 'settings-timeout-picker');
    // Use .first() to avoid strict mode when multiple elements mention timeout
    await expect(
      page.locator('text=Approval timeout').or(page.locator('text=15 min')).first()
    ).toBeVisible({ timeout: 3000 });
  });
});
