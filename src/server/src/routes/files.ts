/**
 * /api/files/* routes — read-only file browser for the active project.
 * Specs: api-data-spec.md §3.3
 */
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { getActiveProject } from '../orchestrator.js';

interface FileTreeEntry {
  name: string;
  type: 'file' | 'directory';
  size: number;
  modified_at: string;
}

const MAX_CONTENT_BYTES = 1_000_000; // 1MB

function isPathSafe(workingDir: string, relativePath: string): boolean {
  const abs = path.resolve(workingDir, relativePath);
  const normalizedWorking = path.resolve(workingDir);
  return abs.startsWith(normalizedWorking + path.sep) || abs === normalizedWorking;
}

function looksBinary(buffer: Buffer): boolean {
  const sample = buffer.slice(0, 1024);
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) return true;
  }
  return false;
}

function readGitignoreMatchers(workingDir: string): RegExp[] {
  const giPath = path.join(workingDir, '.gitignore');
  if (!fs.existsSync(giPath)) return [];
  const lines = fs.readFileSync(giPath, 'utf-8').split('\n');
  const result: RegExp[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    // Very simple glob → regex; full gitignore semantics deferred to v0.5.
    const pattern = trimmed
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '.');
    result.push(new RegExp(`^${pattern}$`));
  }
  return result;
}

export async function filesRoutes(app: FastifyInstance) {
  app.get('/api/files/tree', async (req, reply) => {
    const project = getActiveProject();
    if (!project) return reply.code(404).send({ error: 'NO_ACTIVE_PROJECT', request_id: req.id });

    const query = req.query as { path?: string; show_hidden?: string };
    const relPath = query.path ?? '.';
    const showHidden = query.show_hidden === '1';
    if (!isPathSafe(project.working_dir, relPath)) {
      return reply.code(400).send({ error: 'PATH_TRAVERSAL_REJECTED', request_id: req.id });
    }
    const absPath = path.resolve(project.working_dir, relPath);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isDirectory()) {
      return reply.code(404).send({ error: 'DIR_NOT_FOUND', request_id: req.id });
    }
    const ignoreMatchers = showHidden ? [] : readGitignoreMatchers(project.working_dir);

    const entries: FileTreeEntry[] = [];
    for (const name of fs.readdirSync(absPath)) {
      if (name === '.git' || name === '.DS_Store') continue;
      if (!showHidden && ignoreMatchers.some((re) => re.test(name))) continue;
      const fullPath = path.join(absPath, name);
      let stat: fs.Stats;
      try { stat = fs.statSync(fullPath); } catch { continue; }
      entries.push({
        name,
        type: stat.isDirectory() ? 'directory' : 'file',
        size: stat.size,
        modified_at: stat.mtime.toISOString(),
      });
    }
    // Directories first, alphabetical
    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return { entries, relative_path: relPath };
  });

  app.post('/api/files/content', async (req, reply) => {
    const project = getActiveProject();
    if (!project) return reply.code(404).send({ error: 'NO_ACTIVE_PROJECT', request_id: req.id });

    const body = (req.body ?? {}) as { path?: string; content?: string };
    if (!body.path || typeof body.content !== 'string') {
      return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    }
    if (!isPathSafe(project.working_dir, body.path)) {
      return reply.code(400).send({ error: 'PATH_TRAVERSAL_REJECTED', request_id: req.id });
    }
    const buf = Buffer.from(body.content, 'utf-8');
    if (buf.byteLength > MAX_CONTENT_BYTES) {
      return reply.code(413).send({
        error: 'CONTENT_TOO_LARGE',
        size: buf.byteLength,
        max_bytes: MAX_CONTENT_BYTES,
        request_id: req.id,
      });
    }
    const absPath = path.resolve(project.working_dir, body.path);
    if (fs.existsSync(absPath) && fs.statSync(absPath).isDirectory()) {
      return reply.code(400).send({ error: 'TARGET_IS_DIRECTORY', request_id: req.id });
    }
    // Atomic write: tmp + rename so partial writes never half-clobber the file.
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    const tmp = `${absPath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, absPath);
    const stat = fs.statSync(absPath);
    return {
      ok: true,
      size: stat.size,
      modified_at: stat.mtime.toISOString(),
    };
  });

  app.get('/api/files/content', async (req, reply) => {
    const project = getActiveProject();
    if (!project) return reply.code(404).send({ error: 'NO_ACTIVE_PROJECT', request_id: req.id });

    const query = req.query as { path?: string };
    const relPath = query.path;
    if (!relPath) return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    if (!isPathSafe(project.working_dir, relPath)) {
      return reply.code(400).send({ error: 'PATH_TRAVERSAL_REJECTED', request_id: req.id });
    }
    const absPath = path.resolve(project.working_dir, relPath);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      return reply.code(404).send({ error: 'FILE_NOT_FOUND', request_id: req.id });
    }
    const stat = fs.statSync(absPath);
    if (stat.size > MAX_CONTENT_BYTES) {
      return reply.code(413).send({ error: 'FILE_TOO_LARGE', size: stat.size, max_bytes: MAX_CONTENT_BYTES, request_id: req.id });
    }
    const buf = fs.readFileSync(absPath);
    if (looksBinary(buf)) {
      return reply.code(415).send({ error: 'BINARY_FILE', size: stat.size, request_id: req.id });
    }
    return {
      content: buf.toString('utf-8'),
      encoding: 'utf8',
      size: stat.size,
      mime: 'text/plain',
      truncated: false,
    };
  });
}
