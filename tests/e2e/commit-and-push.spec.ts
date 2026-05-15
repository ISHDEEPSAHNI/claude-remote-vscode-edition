/**
 * Story 7.3 — On-demand "Commit & Push" button surfaces in Settings when an
 * active Git-mode project exists. Three branches: commit success, nothing to
 * commit, secret-pattern skip. We intercept the API to exercise each branch
 * without needing a real git repo with uncommitted changes.
 */
import { test, expect } from 'playwright/test';
import { BASE, resetServerConfig, setupViaApi, goToTab } from './helpers';

test.describe('Story 7.3 — On-demand Commit & Push', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);

    // Mock /api/projects/active to return a Git-mode project so the button surfaces
    await page.route('**/api/projects/active', async (route) => {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          project: {
            project_id: 'proj_git_test',
            mode: 'git',
            name: 'my-repo',
            working_dir: '/tmp/my-repo',
          },
          sessions: [],
        }),
      });
    });
  });

  test('button only renders when active project is Git mode', async ({ page }) => {
    await goToTab(page, '/settings');
    await page.waitForTimeout(500);
    await expect(page.locator('[data-testid="commit-and-push-now"]')).toBeVisible();
    await expect(page.locator('text=my-repo')).toBeVisible();
  });

  test('success path: button click shows success toast with sha', async ({ page }) => {
    await page.route('**/api/projects/active/commit-and-push', async (route) => {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          committed: true, pushed: true,
          sha: 'abc1234567890',
          message: 'fix some thing',
          secretWarnings: [],
        }),
      });
    });
    await goToTab(page, '/settings');
    await page.waitForTimeout(500);
    await page.locator('[data-testid="commit-and-push-now"]').click();
    const toast = page.locator('[data-testid="toast-success"]');
    await expect(toast).toBeVisible({ timeout: 5_000 });
    await expect(toast).toContainText('abc1234');
  });

  test('nothing-to-commit path: button click shows info toast', async ({ page }) => {
    await page.route('**/api/projects/active/commit-and-push', async (route) => {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ committed: false, pushed: false, secretWarnings: [] }),
      });
    });
    await goToTab(page, '/settings');
    await page.waitForTimeout(500);
    await page.locator('[data-testid="commit-and-push-now"]').click();
    await expect(page.locator('[data-testid="toast-info"]')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText('Nothing to commit')).toBeVisible();
  });

  test('secret-pattern path: button click shows warning toast naming the files', async ({ page }) => {
    await page.route('**/api/projects/active/commit-and-push', async (route) => {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          committed: false, pushed: false,
          secretWarnings: ['.env', 'secret.pem'],
        }),
      });
    });
    await goToTab(page, '/settings');
    await page.waitForTimeout(500);
    await page.locator('[data-testid="commit-and-push-now"]').click();
    const toast = page.locator('[data-testid="toast-warning"]');
    await expect(toast).toBeVisible({ timeout: 5_000 });
    await expect(toast).toContainText('.env');
    await expect(toast).toContainText('secret.pem');
  });
});
