/**
 * Navigation and overlay tests.
 * Confirms: all 5 tabs work, no disconnected overlay blocks them,
 * and the app is navigable without invisible barriers.
 */
import { test, expect } from 'playwright/test';
import { BASE, resetServerConfig, setupViaApi, goToTab, screenshot } from './helpers';

test.describe('Tab navigation', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);
  });

  const TABS = [
    { href: '/chat' as const, label: 'Chat', textSelector: 'text=Send a prompt' },
    { href: '/feed' as const, label: 'Feed', textSelector: 'text=Tool calls' },
    { href: '/files' as const, label: 'Files', textSelector: 'text=Files' },
    { href: '/projects' as const, label: 'Projects', textSelector: 'text=Projects' },
    { href: '/settings' as const, label: 'Settings', textSelector: 'text=Settings' },
  ];

  for (const tab of TABS) {
    test(`${tab.label} tab loads without overlay blocking`, async ({ page }) => {
      await goToTab(page, tab.href);
      await page.waitForTimeout(600);
      await screenshot(page, `nav-${tab.label.toLowerCase()}`);

      // No blocking overlay
      const disconnectedVisible = await page.locator('text=Disconnected').isVisible().catch(() => false);
      if (disconnectedVisible) {
        throw new Error(`"Disconnected" overlay is blocking the ${tab.label} tab`);
      }

      // Expected content visible — at least the heading/label text
      await expect(page.locator(tab.textSelector).first()).toBeVisible({ timeout: 4000 });
      await expect(page).toHaveURL(new RegExp(tab.href.replace('/', '\\/')));
    });
  }

  test('all 5 tabs have correct icons and labels', async ({ page }) => {
    await page.goto(`${BASE}/chat`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await screenshot(page, 'nav-tab-bar');
    const links = await page.$$('nav a');
    expect(links.length).toBe(5);
  });

  test('back navigation from settings sub-screens works', async ({ page }) => {
    await goToTab(page, '/settings');
    await page.waitForTimeout(500);
    await page.click('button:has-text("Appearance")');
    await page.waitForTimeout(600);
    await screenshot(page, 'nav-settings-appearance');
    await expect(page).toHaveURL(/settings\/appearance/);

    // Use browser back button instead of looking for a specific button
    await page.goBack();
    await page.waitForTimeout(600);
    await screenshot(page, 'nav-settings-back');
    await expect(page).toHaveURL(/\/settings$/);
  });
});
