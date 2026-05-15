/**
 * Session-end commit + push with Claude-generated commit message.
 * Specs: feature-spec.md Story 7.2 + api-data-spec.md §5.4
 */
import { spawnSync } from 'node:child_process';
import simpleGit from 'simple-git';
import { logger } from '../logger.js';

const SECRET_PATTERNS = [
  /\.env(\.|$)/i,
  /\.pem$/i,
  /\.key$/i,
  /secret/i,
  /credential/i,
  /password/i,
];

export async function autoCommitAndPush(workingDir: string): Promise<{ committed: boolean; pushed: boolean; sha?: string; message?: string; secretWarnings: string[] }> {
  const git = simpleGit(workingDir);
  const status = await git.status();
  if (status.files.length === 0) {
    return { committed: false, pushed: false, secretWarnings: [] };
  }

  // Check for likely-secret files
  const secretWarnings = status.files
    .filter((f) => SECRET_PATTERNS.some((p) => p.test(f.path)))
    .map((f) => f.path);

  if (secretWarnings.length > 0) {
    logger.warn({ secretWarnings }, 'secret-pattern files in pending changes — NOT committing automatically');
    return { committed: false, pushed: false, secretWarnings };
  }

  await git.add('.');
  const diffStat = await git.diff(['--cached', '--stat']);
  const message = await generateCommitMessage(diffStat);
  const commitResult = await git.commit(message);
  const sha = commitResult.commit;

  let pushed = false;
  try {
    await git.push();
    pushed = true;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'git push failed (commit succeeded)');
  }

  return { committed: true, pushed, sha, message, secretWarnings: [] };
}

async function generateCommitMessage(diffStat: string): Promise<string> {
  const fallback = `Claude session ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
  try {
    const result = spawnSync(
      'claude',
      [
        '-p',
        '--print',
        '--no-session-persistence',
        '--model',
        'haiku',
        '--max-budget-usd',
        '0.05',
        `Summarize this diff in ≤72 chars. No quotes. No newlines. Output only the summary line.\n\n${diffStat}`,
      ],
      { encoding: 'utf-8', timeout: 30_000, env: { ...process.env, ANTHROPIC_API_KEY: '' } },
    );
    const out = result.stdout?.trim().replace(/^"|"$/g, '').replace(/\n.*/g, '');
    if (out && out.length > 0 && out.length <= 100) return out;
    return fallback;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'commit-message generation failed; using fallback');
    return fallback;
  }
}
