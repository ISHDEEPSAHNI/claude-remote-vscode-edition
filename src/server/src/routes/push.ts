/**
 * /api/push/* routes.
 * Specs: api-data-spec.md §3.4
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { saveSubscription, deleteSubscription, sendPushToAll } from '../push/relay.js';

export async function pushRoutes(app: FastifyInstance) {
  const subSchema = z.object({
    subscription: z.object({
      endpoint: z.string().url(),
      keys: z.object({ p256dh: z.string(), auth: z.string() }),
    }),
    is_ios_installed_pwa: z.boolean().optional(),
  });

  app.post('/api/push/subscribe', async (req, reply) => {
    const parse = subSchema.safeParse(req.body);
    if (!parse.success) return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    await saveSubscription(parse.data.subscription, req.headers['user-agent'] ?? '', parse.data.is_ios_installed_pwa ?? false);
    return { ok: true };
  });

  app.post('/api/push/unsubscribe', async (req, reply) => {
    const parse = z.object({ endpoint: z.string().url() }).safeParse(req.body);
    if (!parse.success) return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    deleteSubscription(parse.data.endpoint);
    return { ok: true };
  });

  // Dev-only test endpoint
  if (process.env.NODE_ENV !== 'production') {
    app.post('/api/push/test', async () => {
      const result = await sendPushToAll({
        title: 'Test notification',
        body: 'If you see this, push is working.',
        tag: 'test',
      });
      return { delivered: result.delivered > 0, details: result };
    });
  }
}
