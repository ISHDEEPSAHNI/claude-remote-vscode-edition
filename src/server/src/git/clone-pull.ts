/**
 * Thin wrapper around simple-git for clone / pull / commit / push operations.
 * Specs: api-data-spec.md §5.3
 */
import simpleGit, { type SimpleGit } from 'simple-git';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { logger } from '../logger.js';

const PROJECTS_ROOT = path.join(os.homedir(), 'claude-remote-projects');

export function projectsRoot(): string {
  fs.mkdirSync(PROJECTS_ROOT, { recursive: true, mode: 0o755 });
  return PROJECTS_ROOT;
}

export function workingDirForGitProject(repoSlug: string): string {
  return path.join(projectsRoot(), repoSlug);
}

/** Parse "https://github.com/owner/repo[.git]" → repo slug "owner-repo" */
export function parseGitUrl(url: string): { owner: string; repo: string; slug: string } | null {
  const m = url.match(/github\.com[:/]([^/]+)\/([^/.]+)(?:\.git)?\/?$/);
  if (!m) return null;
  const [, owner, repo] = m;
  return { owner: owner!, repo: repo!, slug: `${owner}-${repo}` };
}

export async function cloneOrPull(url: string): Promise<{ working_dir: string; was_clone: boolean }> {
  const parsed = parseGitUrl(url);
  if (!parsed) throw new Error('INVALID_GIT_URL');
  const dir = workingDirForGitProject(parsed.slug);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const git: SimpleGit = simpleGit();
    logger.info({ url, dir }, 'git clone starting');
    await git.clone(url, dir);
    return { working_dir: dir, was_clone: true };
  }

  const git: SimpleGit = simpleGit(dir);
  logger.info({ dir }, 'git pull --rebase --autostash');
  await git.pull(['--rebase', '--autostash']);
  return { working_dir: dir, was_clone: false };
}

export async function getCurrentBranch(workingDir: string): Promise<string | null> {
  try {
    const git = simpleGit(workingDir);
    const status = await git.status();
    return status.current ?? null;
  } catch {
    return null;
  }
}
