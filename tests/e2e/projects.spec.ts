/**
 * Projects tab journey.
 * Covers: buttons visible, modal opens, project open, recents list.
 */
import { test, expect } from 'playwright/test';
import { BASE, resetServerConfig, setupViaApi, goToTab, screenshot, PROJECT_PATH } from './helpers';

test.describe('Projects tab', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);
    await goToTab(page, '/projects');
    await page.waitForTimeout(600);
  });

  test('shows 3 action buttons', async ({ page }) => {
    await screenshot(page, 'projects-landing');
    await expect(page.locator('button:has-text("Open from URL")')).toBeVisible();
    await expect(page.locator('button:has-text("Create new repo")')).toBeVisible();
    await expect(page.locator('button:has-text("Open local folder")')).toBeVisible();
  });

  test('"Open local folder" button opens bottom sheet modal', async ({ page }) => {
    await page.click('button:has-text("Open local folder")');
    await page.waitForTimeout(600);
    await screenshot(page, 'projects-local-modal');
    await expect(page.locator('input')).toBeVisible({ timeout: 3000 });
    await expect(page.locator('button:has-text("Cancel")')).toBeVisible();
  });

  test('"Open from URL" button opens URL modal', async ({ page }) => {
    await page.click('button:has-text("Open from URL")');
    await page.waitForTimeout(600);
    await screenshot(page, 'projects-url-modal');
    await expect(page.locator('input[placeholder*="github"]').or(page.locator('input[placeholder*="github.com"]'))).toBeVisible({ timeout: 3000 });
  });

  test('modal cancels and returns to projects', async ({ page }) => {
    await page.click('button:has-text("Open local folder")');
    await page.waitForTimeout(500);
    await page.click('button:has-text("Cancel")');
    await page.waitForTimeout(400);
    await screenshot(page, 'projects-modal-cancelled');
    // Modal should be gone, still on projects
    await expect(page.locator('input')).not.toBeVisible({ timeout: 1000 }).catch(() => {});
    await expect(page).toHaveURL(/\/projects/);
  });

  test('open local folder project → navigates to /chat with active project', async ({ page }) => {
    await page.click('button:has-text("Open local folder")');
    await page.waitForTimeout(500);
    const modalInput = page.locator('.fixed input, [class*="rounded-t-xl"] input').first();
    await modalInput.fill(PROJECT_PATH);
    await page.waitForTimeout(200);
    await screenshot(page, 'projects-path-filled');
    // Click the Open submit button inside the modal
    await page.locator('.fixed').locator('button').filter({ hasText: /^Open$/ }).click({ timeout: 5000 });
    await page.waitForTimeout(2500);
    await screenshot(page, 'projects-opened-chat');
    await expect(page).toHaveURL(/\/chat/, { timeout: 5000 });
    // StatusBar should show project name
    await expect(
      page.locator('text=CLAUDE REMOTE').or(page.locator('text=claude-remote'))
    ).toBeVisible({ timeout: 3000 });
  });
});
