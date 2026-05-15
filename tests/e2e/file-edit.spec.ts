/**
 * Item H — file editing on the phone end-to-end. We open a tmp project,
 * write a real file via the server, open it in the viewer, enter edit mode,
 * change the content, save, verify the file on disk changed.
 */
import { test, expect } from 'playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BASE, resetServerConfig, setupViaApi, goToTab, screenshot } from './helpers';

test.describe('File editing on phone', () => {
  let projectDir: string;
  let editTarget: string;

  test.beforeEach(async ({ page }) => {
    await resetServerConfig();
    await setupViaApi(page);
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-edit-'));
    editTarget = path.join(projectDir, 'note.md');
    fs.writeFileSync(editTarget, 'before edit\n');

    const token = await page.evaluate(() => {
      const s = localStorage.getItem('claude-remote-auth');
      return s ? JSON.parse(s)?.state?.sessionToken : null;
    });
    await fetch(`${BASE}/api/projects/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ source: 'local_path', value: projectDir }),
    });
  });

  test.afterEach(() => {
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  test('open file → edit → save persists to disk + success toast', async ({ page }) => {
    await goToTab(page, '/files');
    await page.waitForTimeout(800);
    await page.click('text=note.md');
    await page.waitForURL(/files\/view/);
    await page.waitForTimeout(800);
    await screenshot(page, 'file-edit-viewer');

    // Enter edit mode
    await page.locator('[data-testid="enter-edit-mode"]').click();
    const editor = page.locator('[data-testid="file-editor-textarea"]');
    await expect(editor).toBeVisible();
    await editor.fill('after edit — written by Playwright');
    await screenshot(page, 'file-edit-modified');

    // Dirty marker visible
    await expect(page.locator('[data-testid="dirty-marker"]')).toBeVisible();

    // Save
    await page.locator('[data-testid="save-file"]').click();
    await expect(page.locator('[data-testid="toast-success"]')).toBeVisible({ timeout: 5_000 });
    await screenshot(page, 'file-edit-saved');

    // Disk reflects the change
    const onDisk = fs.readFileSync(editTarget, 'utf-8');
    expect(onDisk).toBe('after edit — written by Playwright');
  });

  test('discard returns to read-only mode with original content', async ({ page }) => {
    await goToTab(page, '/files');
    await page.waitForTimeout(800);
    await page.click('text=note.md');
    await page.waitForURL(/files\/view/);
    await page.waitForTimeout(600);
    await page.locator('[data-testid="enter-edit-mode"]').click();
    const editor = page.locator('[data-testid="file-editor-textarea"]');
    await editor.fill('temporarily changed');
    await page.click('button:has-text("Discard")');
    await expect(editor).not.toBeVisible();
    // Disk unchanged
    expect(fs.readFileSync(editTarget, 'utf-8')).toBe('before edit\n');
  });

  test('save with no changes is disabled', async ({ page }) => {
    await goToTab(page, '/files');
    await page.waitForTimeout(800);
    await page.click('text=note.md');
    await page.waitForURL(/files\/view/);
    await page.waitForTimeout(600);
    await page.locator('[data-testid="enter-edit-mode"]').click();
    const saveBtn = page.locator('[data-testid="save-file"]');
    await expect(saveBtn).toBeDisabled();
  });
});
