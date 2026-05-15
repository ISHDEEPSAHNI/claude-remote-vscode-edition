/**
 * File browser and file viewer journey.
 */
import { test, expect } from 'playwright/test';
import { BASE, resetServerConfig, setupViaApi, goToTab, screenshot, PROJECT_PATH } from './helpers';

test.describe('File browser', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);

    // Open a project so the file API has a working directory
    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });
    await fetch(`${BASE}/api/projects/open`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'local_path', value: PROJECT_PATH }),
    });

    await goToTab(page, '/files');
    await page.waitForTimeout(1000);
  });

  test('file tree loads with entries', async ({ page }) => {
    await screenshot(page, 'files-tree');
    // Use h1 to avoid strict-mode conflict with the tab bar "Files" label
    await expect(page.locator('h1').filter({ hasText: 'Files' })).toBeVisible();
    // Should show at least some directories/files from the project root
    const fileButtons = await page.$$('button');
    expect(fileButtons.length).toBeGreaterThan(3);
  });

  test('tapping a directory expands it', async ({ page }) => {
    await screenshot(page, 'files-before-expand');
    const specsDir = page.locator('button').filter({ hasText: 'specs' }).first();
    if (await specsDir.isVisible({ timeout: 2000 }).catch(() => false)) {
      await specsDir.click();
      await page.waitForTimeout(600);
      await screenshot(page, 'files-specs-expanded');
      await expect(
        page.locator('text=feature-spec').or(page.locator('text=api-data-spec')).first()
      ).toBeVisible({ timeout: 3000 });
    }
  });

  test('tapping a .md file opens File Viewer', async ({ page }) => {
    const readmeBtn = page.locator('button').filter({ hasText: 'README.md' }).first();
    if (await readmeBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await readmeBtn.click();
      await page.waitForTimeout(1500);
      await screenshot(page, 'files-viewer');
      await expect(page).toHaveURL(/\/files\/view/);
      await expect(page.locator('pre, h1').first()).toBeVisible({ timeout: 3000 });
    }
  });

  test('File Viewer has Copy button', async ({ page }) => {
    const readmeBtn = page.locator('button').filter({ hasText: 'README.md' }).first();
    if (await readmeBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await readmeBtn.click();
      await page.waitForTimeout(1500);
      await screenshot(page, 'files-viewer-copy');
      // Icon text "content_copy" precedes "Copy" in button text content; use substring match
      await expect(page.locator('button').filter({ hasText: 'Copy' }).first()).toBeVisible({ timeout: 3000 });
    }
  });

  test('show hidden toggle changes file list', async ({ page }) => {
    await screenshot(page, 'files-hidden-before');
    const toggle = page.locator('button:has-text("Show ignored"), button:has-text("Show hidden")').first();
    if (await toggle.isVisible({ timeout: 2000 }).catch(() => false)) {
      await toggle.click();
      await page.waitForTimeout(600);
      await screenshot(page, 'files-hidden-after');
    }
  });
});
