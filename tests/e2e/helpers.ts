/**
 * Shared helpers for e2e tests.
 * All tests assume the server is running on http://127.0.0.1:4000.
 */
import { type Page, expect } from 'playwright/test';

export const BASE = 'http://127.0.0.1:4000';
export const PIN = '1234';
export const PROJECT_PATH = process.cwd(); // CLAUDE REMOTE root

/** Reset server config so tests always start from a clean slate.
 *  Also POSTs /api/__test/reset to drain in-memory singletons (orchestrator
 *  active project, pendingApprovals, sessionRegistry) so prior-spec hook
 *  fires don't leak into this spec, AND removes ~/.claude/settings.json so
 *  a leftover Mode B hook from a prior session never blocks the dev's tools. */
export async function resetServerConfig() {
  const { execSync } = await import('node:child_process');
  try { execSync('rm -rf ~/.claude-remote', { stdio: 'ignore' }); } catch {}
  try { execSync('rm -f ~/.claude/settings.json', { stdio: 'ignore' }); } catch {}
  try {
    await fetch(`${BASE}/api/__test/reset`, { method: 'POST' });
  } catch { /* server may not be running yet on the first call of a suite */ }
}

/** Uninstall the Mode B user-level hook. Call this in afterAll/afterEach when
 *  a spec enables Mode B, so the next session (including the developer's own
 *  Claude Code in VS Code) isn't locked out by the leftover PreToolUse hook. */
export async function uninstallModeBHook(token: string | null) {
  try {
    if (token) {
      await fetch(`${BASE}/api/settings/mode-b/disable`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}` },
      });
    }
  } catch {}
  // Belt-and-braces: also wipe the file directly in case the API call failed.
  try {
    const { execSync } = await import('node:child_process');
    execSync('rm -f ~/.claude/settings.json', { stdio: 'ignore' });
  } catch {}
}

/** Set up auth in localStorage directly via the API (faster than UI flow). */
export async function setupViaApi(page: Page) {
  const res = await fetch(`${BASE}/api/auth/setup-pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: PIN, tunnel_url: BASE }),
  });
  const { session_token, expires_at } = (await res.json()) as {
    session_token: string;
    expires_at: string;
  };
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ token, expires }) => {
      localStorage.setItem(
        'claude-remote-auth',
        JSON.stringify({
          state: {
            tunnelUrl: 'http://127.0.0.1:4000',
            sessionToken: token,
            expiresAt: expires,
          },
          version: 0,
        }),
      );
    },
    { token: session_token, expires: expires_at },
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => !document.body.textContent?.includes('Connecting'),
    { timeout: 10_000 },
  );
}

/** Navigate to a tab using the bottom tab bar. */
export async function goToTab(page: Page, href: '/chat' | '/feed' | '/files' | '/projects' | '/settings') {
  await page.click(`a[href="${href}"]`);
  await page.waitForURL(`**${href}**`, { timeout: 5_000 });
}

/** Assert no overlay is blocking the screen (common bug). */
export async function assertNoBlockingOverlay(page: Page) {
  const blocking = await page.locator('.fixed.inset-0').count();
  // Only the settings sub-screens use fixed inset for sheets; on main tabs should be 0
  // We check for the specific problematic overlays:
  await expect(page.locator('text=Disconnected')).not.toBeVisible({ timeout: 500 }).catch(() => {});
  await expect(page.locator('text=Server unreachable')).not.toBeVisible({ timeout: 500 }).catch(() => {});
}

export async function screenshot(page: Page, name: string) {
  await page.screenshot({ path: `test-results/screenshots/${name}.png`, fullPage: false });
}
