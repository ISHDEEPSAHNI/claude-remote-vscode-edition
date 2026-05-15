/**
 * /api/messages — conversation-history persistence (Item I).
 * POST appends a single message. GET returns the most-recent N for a project,
 * oldest-first so the PWA can splat them straight into the messages store.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ulid } from 'ulid';
import { getDb } from '../db.js';

const KIND = z.enum(['user', 'assistant', 'system', 'tool_use', 'tool_result']);

interface MessageRow {
  message_id: string;
  project_id: string;
  session_id: string | null;
  kind: 'user' | 'assistant' | 'system' | 'tool_use' | 'tool_result';
  text: string;
  created_at: string;
}

export async function messagesRoutes(app: FastifyInstance) {
  const postSchema = z.object({
    project_id: z.string().min(1),
    session_id: z.string().nullable().optional(),
    kind: KIND,
    text: z.string().max(1_000_000),
  });

  app.post('/api/messages', async (req, reply) => {
    const parse = postSchema.safeParse(req.body);
    if (!parse.success) return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    const db = getDb();
    const message_id = ulid();
    const created_at = new Date().toISOString();
    db.prepare(
      `INSERT INTO messages (message_id, project_id, session_id, kind, text, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(message_id, parse.data.project_id, parse.data.session_id ?? null, parse.data.kind, parse.data.text, created_at);
    return reply.code(201).send({ message_id, created_at });
  });

  app.get('/api/messages', async (req, reply) => {
    const query = req.query as { project_id?: string; limit?: string };
    if (!query.project_id) return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    const limit = Math.max(1, Math.min(parseInt(query.limit ?? '200', 10) || 200, 1000));
    const db = getDb();
    // Most recent N, but return oldest-first for natural chat ordering.
    const rows = db.prepare(
      `SELECT message_id, project_id, session_id, kind, text, created_at
       FROM messages WHERE project_id = ?
       ORDER BY created_at DESC LIMIT ?`,
    ).all(query.project_id, limit) as MessageRow[];
    rows.reverse();
    return { messages: rows };
  });

  app.delete('/api/messages', async (req, reply) => {
    const query = req.query as { project_id?: string };
    if (!query.project_id) return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    const db = getDb();
    const result = db.prepare('DELETE FROM messages WHERE project_id = ?').run(query.project_id);
    return { deleted: result.changes };
  });
}
