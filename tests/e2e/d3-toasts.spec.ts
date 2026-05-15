/**
 * D3 — WS events the orchestrator emits now have PWA surfaces:
 *   - `auto_commit`           → success toast
 *   - `auto_commit_skipped`   → warning toast (lists secret-pattern files)
 *   - `system_message`        → chat system bubble
 *
 * We fire each event via the test-only /api/__test/emit endpoint and assert
 * the right UI surface appears.
 */
import { test, expect } from 'playwright/test';
import { BASE, resetServerConfig, setupViaApi, goToTab, screenshot } from './helpers';

async function emit(type: string, data: Record<string, unknown> = {}) {
  await fetch(`${BASE}/api/__test/emit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, data }),
  });
}

test.describe('D3 — WS toasts and system messages', () => {
  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);
    await goToTab(page, '/chat');
    await page.waitForTimeout(1_000);
  });

  test('auto_commit emits a success toast with the short sha', async ({ page }) => {
    await emit('auto_commit', { sha: 'abcdef1234567890', message: 'fix typo', pushed: true });
    const toast = page.locator('[data-testid="toast-success"]');
    await expect(toast).toBeVisible({ timeout: 5_000 });
    await expect(toast).toContainText('abcdef1');
    await expect(toast).toContainText('Committed & pushed');
    await screenshot(page, 'd3-auto-commit-toast');
  });

  test('auto_commit_skipped emits a warning toast naming the secret-pattern files', async ({ page }) => {
    await emit('auto_commit_skipped', { reason: 'secret_pattern_detected', paths: ['.env', 'secret.pem'] });
    const toast = page.locator('[data-testid="toast-warning"]');
    await expect(toast).toBeVisible({ timeout: 5_000 });
    await expect(toast).toContainText(/secret-pattern files/i);
    await expect(toast).toContainText('.env');
    await screenshot(page, 'd3-auto-commit-skipped-toast');
  });

  test('system_message appends a system bubble to the chat thread', async ({ page }) => {
    await emit('system_message', { text: 'Started a fresh conversation (prior session expired).', kind: 'info' });
    await expect(page.locator('text=Started a fresh conversation')).toBeVisible({ timeout: 5_000 });
    await screenshot(page, 'd3-system-message');
  });

  test('toasts auto-dismiss after 6s', async ({ page }) => {
    await emit('auto_commit', { sha: 'deadbee', message: 'auto', pushed: false });
    const toast = page.locator('[data-testid="toast-success"]');
    await expect(toast).toBeVisible({ timeout: 3_000 });
    await expect(toast).not.toBeVisible({ timeout: 8_000 });
  });

  test('cli_recovered emits a Reconnected info toast (Story 10.1)', async ({ page }) => {
    await emit('cli_recovered', { reason: 'crash_auto_respawn', prompt_replayed: true });
    const toast = page.locator('[data-testid="toast-info"]');
    await expect(toast).toBeVisible({ timeout: 5_000 });
    await expect(toast).toContainText(/Reconnected/i);
  });

  test('cli_fatal_crash emits a danger toast AND a system bubble (Story 10.1)', async ({ page }) => {
    await emit('cli_fatal_crash', { reason: 'repeated_crash', exit_code: 134, crashes_in_window: 2 });
    await expect(page.locator('[data-testid="toast-danger"]')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText('Claude stopped responding', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('repeated crashes', { exact: false })).toBeVisible();
  });
});
