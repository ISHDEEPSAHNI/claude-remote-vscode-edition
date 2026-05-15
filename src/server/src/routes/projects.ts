/**
 * /api/projects/* routes.
 * Specs: api-data-spec.md §3.2
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ulid } from 'ulid';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getDb } from '../db.js';
import type { Project } from '../types.js';
import { cloneOrPull, parseGitUrl } from '../git/clone-pull.js';
import { getActiveProject, getActiveSessionId, setActiveProject, clearActiveProject, stopActiveSession } from '../orchestrator.js';
import { sessionRegistry } from '../sessions.js';
import { logger } from '../logger.js';
import { autoCommitAndPush } from '../git/commit.js';

function listRecent(limit: number): Project[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT project_id, mode, name, git_url, git_branch, local_path, working_dir, added_at, last_opened_at, total_sessions
       FROM projects ORDER BY last_opened_at DESC LIMIT ?`,
    )
    .all(limit) as Project[];
}

function findProjectByWorkingDir(workingDir: string): Project | null {
  const db = getDb();
  return (
    (db
      .prepare(
        `SELECT project_id, mode, name, git_url, git_branch, local_path, working_dir, added_at, last_opened_at, total_sessions
         FROM projects WHERE working_dir = ?`,
      )
      .get(workingDir) as Project | undefined) ?? null
  );
}

function upsertProject(p: Omit<Project, 'project_id' | 'added_at' | 'last_opened_at' | 'total_sessions'>): Project {
  const existing = findProjectByWorkingDir(p.working_dir);
  const db = getDb();
  const now = new Date().toISOString();
  if (existing) {
    db.prepare(`UPDATE projects SET last_opened_at = ?, total_sessions = total_sessions + 1 WHERE project_id = ?`).run(now, existing.project_id);
    return { ...existing, last_opened_at: now, total_sessions: existing.total_sessions + 1 };
  }
  const project_id = ulid();
  db.prepare(
    `INSERT INTO projects (project_id, mode, name, git_url, git_branch, local_path, working_dir, added_at, last_opened_at, total_sessions)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
  ).run(project_id, p.mode, p.name, p.git_url, p.git_branch, p.local_path, p.working_dir, now, now);
  return { project_id, ...p, added_at: now, last_opened_at: now, total_sessions: 1 };
}

export async function projectsRoutes(app: FastifyInstance) {
  app.get('/api/projects/recent', async (req) => {
    const limit = Math.min(parseInt((req.query as { limit?: string }).limit ?? '10', 10), 50);
    return { projects: listRecent(limit) };
  });

  const openSchema = z.object({
    source: z.enum(['git_url', 'local_path']),
    value: z.string().min(1),
  });

  app.post('/api/projects/open', async (req, reply) => {
    const parse = openSchema.safeParse(req.body);
    if (!parse.success) return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });

    if (getActiveProject() && sessionRegistry.activeOnly().some((s) => s.mode === 'a')) {
      return reply.code(409).send({
        error: 'ACTIVE_SESSION_RUNNING',
        message: 'Stop the current session before opening another project',
        request_id: req.id,
      });
    }

    if (parse.data.source === 'local_path') {
      const localPath = parse.data.value;
      if (!path.isAbsolute(localPath)) {
        return reply.code(400).send({ error: 'INVALID_INPUT', message: 'Path must be absolute', request_id: req.id });
      }
      if (!fs.existsSync(localPath) || !fs.statSync(localPath).isDirectory()) {
        return reply.code(404).send({ error: 'PATH_NOT_FOUND', message: `Path not found: ${localPath}`, request_id: req.id });
      }
      const project = upsertProject({
        mode: 'local',
        name: path.basename(localPath),
        git_url: null,
        git_branch: null,
        local_path: localPath,
        working_dir: localPath,
      });
      setActiveProject(project);
      return { project_id: project.project_id, project, working_dir: project.working_dir };
    }

    // git_url
    const parsed = parseGitUrl(parse.data.value);
    if (!parsed) {
      return reply.code(400).send({ error: 'INVALID_GIT_URL', message: 'URL must be a GitHub repo URL', request_id: req.id });
    }
    try {
      const { working_dir } = await cloneOrPull(parse.data.value);
      const project = upsertProject({
        mode: 'git',
        name: parsed.repo,
        git_url: parse.data.value,
        git_branch: null,
        local_path: null,
        working_dir,
      });
      setActiveProject(project);
      return { project_id: project.project_id, project, working_dir: project.working_dir };
    } catch (err) {
      logger.error({ err: (err as Error).message }, 'git clone/pull failed');
      return reply.code(502).send({
        error: 'GIT_OPERATION_FAILED',
        message: (err as Error).message,
        request_id: req.id,
      });
    }
  });

  const createRepoSchema = z.object({
    name: z.string().min(1).regex(/^[A-Za-z0-9._-]+$/),
    visibility: z.enum(['private', 'public']).default('private'),
  });

  app.post('/api/projects/create-repo', async (req, reply) => {
    const parse = createRepoSchema.safeParse(req.body);
    if (!parse.success) return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });

    const { name, visibility } = parse.data;
    const result = spawnSync('gh', ['repo', 'create', name, `--${visibility}`, '--confirm'], { encoding: 'utf-8' });
    if (result.status !== 0) {
      return reply.code(502).send({
        error: 'GH_CREATE_FAILED',
        message: result.stderr?.trim() ?? 'gh repo create failed',
        request_id: req.id,
      });
    }
    // Parse the URL out of gh output
    const url = result.stdout.match(/https:\/\/github\.com\/[^\s]+/)?.[0];
    if (!url) {
      return reply.code(502).send({ error: 'GH_CREATE_FAILED', message: 'Could not parse repo URL from gh output', request_id: req.id });
    }
    const { working_dir } = await cloneOrPull(url);
    const parsed = parseGitUrl(url);
    if (!parsed) return reply.code(500).send({ error: 'INTERNAL_ERROR', request_id: req.id });
    const project = upsertProject({
      mode: 'git',
      name: parsed.repo,
      git_url: url,
      git_branch: null,
      local_path: null,
      working_dir,
    });
    setActiveProject(project);
    return reply.code(201).send({ project_id: project.project_id, project });
  });

  app.get('/api/projects/active', async () => {
    const project = getActiveProject();
    const sessions = sessionRegistry.activeOnly();
    return { project, sessions };
  });

  app.post('/api/projects/active/stop', async () => {
    const result = await stopActiveSession();
    return { ok: true, ...result };
  });

  app.post('/api/projects/active/commit-and-push', async (req, reply) => {
    const project = getActiveProject();
    if (!project || project.mode !== 'git') {
      return reply.code(400).send({ error: 'NO_ACTIVE_GIT_PROJECT', request_id: req.id });
    }
    try {
      const result = await autoCommitAndPush(project.working_dir);
      return result;
    } catch (err) {
      return reply.code(502).send({ error: 'COMMIT_FAILED', message: (err as Error).message, request_id: req.id });
    }
  });

  app.post('/api/projects/active/close', async () => {
    clearActiveProject();
    return { ok: true };
  });

  app.get('/api/projects/active/session-id', async () => {
    return { session_id: getActiveSessionId() };
  });
}
