/**
 * Test-only routes — gated on `NODE_ENV !== 'production'`. Used by the e2e
 * suite to reset in-memory singletons between specs (orchestrator's active
 * project, pendingApprovals, sessionRegistry). Never registered in prod.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { clearActiveProject } from '../orchestrator.js';
import { pendingApprovals } from '../hooks/pending-approvals.js';
import { sessionRegistry } from '../sessions.js';
import { broadcastWs, _resetWsCountersForTests } from '../ws/gateway.js';

export async function testOnlyRoutes(app: FastifyInstance) {
  if (process.env.NODE_ENV === 'production') return;

  app.post('/api/__test/reset', async () => {
    clearActiveProject();
    pendingApprovals._resetForTests();
    sessionRegistry._resetForTests();
    _resetWsCountersForTests();
    try {
      const { transcriptWatcher } = await import('../transcript-watcher.js');
      transcriptWatcher.stopAll();
    } catch { /* not initialised yet */ }
    // Wipe persistent tables that survive between tests via the cached DB
    // singleton (e2e's rm -rf ~/.claude-remote only deletes the file on
    // disk; the running server keeps the connection open on the inode).
    try {
      const { getDb } = await import('../db.js');
      const db = getDb();
      for (const tbl of ['messages', 'push_subscriptions', 'projects', 'sessions', 'auth_log']) {
        try { db.prepare(`DELETE FROM ${tbl}`).run(); } catch { /* table may not exist yet */ }
      }
    } catch { /* DB not yet initialised */ }
    return { ok: true };
  });

  // Emit an arbitrary WS event. Lets e2e specs trigger UI surfaces (toasts,
  // system bubbles, etc.) without contriving a full git/claude flow.
  const emitSchema = z.object({
    type: z.string().min(1).max(64),
    data: z.record(z.unknown()).optional(),
    session_id: z.string().nullable().optional(),
    source: z.string().nullable().optional(),
  });
  app.post('/api/__test/emit', async (req, reply) => {
    const parse = emitSchema.safeParse(req.body);
    if (!parse.success) return reply.code(400).send({ error: 'INVALID_INPUT' });
    broadcastWs.emit(parse.data.type, parse.data.data ?? {}, parse.data.session_id ?? null, parse.data.source ?? null);
    return { ok: true };
  });
}
