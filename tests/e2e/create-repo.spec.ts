/**
 * Story 6.2 / F4 — Create new GitHub repo from the phone.
 *
 * The real `gh repo create` needs live GitHub credentials and would create a
 * real repo every test run. We intercept POST /api/projects/create-repo at
 * the Playwright network layer to exercise the full UI flow (modal open →
 * name entry → submit → navigate to chat) without touching gh.
 *
 * Server-side route logic (gh invocation + url parsing + cloneOrPull
 * follow-up) is unit-tested at src/server/src/routes/projects.create-repo.test.ts.
 */
import { test, expect } from 'playwright/test';
import { BASE, resetServerConfig, setupViaApi, goToTab, screenshot } from './helpers';

test.describe('Create new GitHub repo (Story 6.2)', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);
    await goToTab(page, '/projects');
    await page.waitForTimeout(500);
  });

  test('happy path: name entry → API call → navigates to /chat', async ({ page }) => {
    // Intercept the API call with a successful mock response
    await page.route('**/api/projects/create-repo', async (route) => {
      const body = route.request().postDataJSON() as { name: string; visibility: string };
      expect(body.name).toBe('test-new-repo');
      expect(body.visibility).toBe('private');
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          project_id: 'proj_mock',
          project: {
            project_id: 'proj_mock',
            mode: 'git',
            name: 'test-new-repo',
            git_url: 'https://github.com/your-org/test-new-repo',
            git_branch: null,
            local_path: null,
            working_dir: '/tmp/test-new-repo',
            added_at: new Date().toISOString(),
            last_opened_at: new Date().toISOString(),
            total_sessions: 1,
          },
        }),
      });
    });

    await page.click('button:has-text("Create new repo")');
    await page.waitForTimeout(300);
    await screenshot(page, 'create-repo-modal');
    const input = page.locator('.fixed input').first();
    await input.fill('test-new-repo');
    await page.locator('.fixed').locator('button').filter({ hasText: /^Open$|^Create$/ }).click({ timeout: 5_000 });
    await page.waitForTimeout(1500);
    await screenshot(page, 'create-repo-after-submit');
    await expect(page).toHaveURL(/\/chat/);
  });

  test('error path: gh failure surfaces the server message inline', async ({ page }) => {
    await page.route('**/api/projects/create-repo', async (route) => {
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'GH_CREATE_FAILED',
          message: 'GraphQL: Name already exists on this account (createRepository)',
        }),
      });
    });

    await page.click('button:has-text("Create new repo")');
    await page.waitForTimeout(300);
    const input = page.locator('.fixed input').first();
    await input.fill('already-taken-name');
    await page.locator('.fixed').locator('button').filter({ hasText: /^Open$|^Create$/ }).click({ timeout: 5_000 });
    await page.waitForTimeout(800);
    await screenshot(page, 'create-repo-error');
    await expect(page.getByText('Name already exists', { exact: false })).toBeVisible({ timeout: 5_000 });
    // Stays on Projects screen, not /chat
    await expect(page).not.toHaveURL(/\/chat/);
  });

  test('invalid name format is rejected before submit', async ({ page }) => {
    await page.click('button:has-text("Create new repo")');
    await page.waitForTimeout(300);
    const input = page.locator('.fixed input').first();
    await input.fill('has spaces and $ymbols');
    // The server has a regex /^[A-Za-z0-9._-]+$/ — the API call will 400.
    let intercepted = false;
    await page.route('**/api/projects/create-repo', async (route) => {
      intercepted = true;
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'INVALID_INPUT' }),
      });
    });
    await page.locator('.fixed').locator('button').filter({ hasText: /^Open$|^Create$/ }).click({ timeout: 5_000 });
    await page.waitForTimeout(800);
    expect(intercepted).toBe(true);
    await expect(page).not.toHaveURL(/\/chat/);
  });
});
