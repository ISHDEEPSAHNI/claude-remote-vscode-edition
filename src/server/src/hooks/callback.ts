/**
 * Hook callback server — a SEPARATE Fastify instance bound to 127.0.0.1 only.
 * Receives POST /hooks/pretooluse from the PreToolUse hook script.
 * Specs: api-data-spec.md §3.6
 */
import Fastify from 'fastify';
import { z } from 'zod';
import type { AppConfig, HookPayload } from '../types.js';
import { pendingApprovals } from './pending-approvals.js';
import { logger } from '../logger.js';
import { sessionRegistry } from '../sessions.js';
import { broadcastWs } from '../ws/gateway.js';
import { sendPushToAll } from '../push/relay.js';
import { transcriptWatcher } from '../transcript-watcher.js';
import { loadConfig } from '../config.js';

const hookPayloadSchema = z.object({
  session_id: z.string(),
  transcript_path: z.string().optional(),
  cwd: z.string(),
  permission_mode: z.string().optional().default('default'),
  hook_event_name: z.literal('PreToolUse'),
  tool_name: z.string(),
  tool_input: z.record(z.unknown()),
  tool_use_id: z.string(),
});

export async function startHookCallbackServer(config: AppConfig): Promise<{ close: () => Promise<void> }> {
  const fastify = Fastify({
    logger: false,
    // Long timeouts: hook requests are long-polls waiting up to 15 min for phone approval
    requestTimeout: 0,
    keepAliveTimeout: 1_200_000, // 20 min — prevents Node from closing the long-poll TCP
  });

  fastify.post('/hooks/pretooluse', async (req, reply) => {
    const parse = hookPayloadSchema.safeParse(req.body);
    if (!parse.success) {
      logger.warn({ err: parse.error }, 'hook payload validation failed');
      return reply.code(400).send({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: 'Hook payload invalid (server validation failed)',
        },
      });
    }
    const payload = parse.data as HookPayload;

    // Re-read config per request so PATCH /api/settings (approval_timeout_seconds,
    // mode_b_enabled, default_policy_offline) takes effect immediately without
    // restarting the callback server.
    const liveConfig = (() => {
      try { return loadConfig(); } catch { return config; }
    })();

    // Determine source: Mode A if we know the session; else infer Mode B
    const knownSession = sessionRegistry.get(payload.session_id);
    const source = knownSession?.source ?? 'vscode';
    const mode = knownSession?.mode ?? 'b';

    // Mode A bypass — server-spawned subprocesses already have their stream
    // wired through the orchestrator's stdout pipe. The user-level Mode B
    // hook also fires for them; this prevents double-routing.
    if (knownSession && knownSession.mode === 'a') {
      logger.info(
        { tool_use_id: payload.tool_use_id, session_id: payload.session_id, tool: payload.tool_name },
        'auto-allow: trusted Mode A session',
      );
      return reply.send({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'allow',
          permissionDecisionReason: 'Trusted Mode A subprocess (server-spawned)',
        },
      });
    }

    // Register Mode B sessions implicitly so they show up in the UI.
    if (!knownSession) {
      sessionRegistry.register({
        session_id: payload.session_id,
        source,
        mode,
        started_at: new Date().toISOString(),
        ended_at: null,
        project_id: null,
        cwd: payload.cwd,
        permission_mode: payload.permission_mode,
        subprocess_pid: null,
        settings_file_path: null,
        pending_approval_ids: [],
        status: 'awaiting_approval',
        total_tool_calls: 0,
        total_approvals_granted: 0,
        total_approvals_denied: 0,
        total_approvals_timed_out: 0,
      });
    }

    // Start the transcript watcher BEFORE any further bypasses. This is
    // intentional — even trusted-cwd Mode B sessions stream their tokens
    // into the PWA's dedicated VS Code Activity view (separate from the
    // main chat thread). Idempotent: re-firing on an already-watched session
    // is a no-op.
    if (mode === 'b' && payload.transcript_path && !transcriptWatcher.isWatching(payload.session_id)) {
      transcriptWatcher.start(payload.session_id, payload.transcript_path);
      // Tell the PWA a new VS Code session is now observable. This event
      // carries cwd + tool name so the PWA can render a session header
      // before any token_delta arrives.
      broadcastWs.emit('vscode_session_started', {
        session_id: payload.session_id,
        cwd: payload.cwd,
        first_tool: payload.tool_name,
        started_at: new Date().toISOString(),
      }, payload.session_id, 'vscode');
    }

    // Trusted-cwd bypass — auto-allow approvals but the watcher above is
    // already streaming this session into the VS Code Activity view.
    const trustedCwds = liveConfig.modes.trusted_cwds ?? [];
    const matchedPrefix = trustedCwds.find((prefix) => prefix.length > 0 && payload.cwd.startsWith(prefix));
    if (matchedPrefix) {
      logger.info(
        { tool_use_id: payload.tool_use_id, cwd: payload.cwd, matched: matchedPrefix },
        'auto-allow: trusted cwd (stream still observable)',
      );
      return reply.send({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'allow',
          permissionDecisionReason: `Trusted working directory (${matchedPrefix})`,
        },
      });
    }

    // If no WS clients are connected AND Mode B is enabled, apply offline default policy
    const noClients = broadcastWs.clientCount() === 0;
    if (noClients && liveConfig.modes.mode_b_enabled) {
      const policy = liveConfig.modes.default_policy_offline;
      logger.info({ tool_use_id: payload.tool_use_id, policy }, 'no WS clients; applying offline policy');
      if (policy === 'prompt-locally') {
        // Return empty 200 to let CLI fall back to its own permission prompt
        return reply.send({});
      }
      const decision = policy === 'default-allow' ? 'allow' : 'deny';
      return reply.send({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: decision,
          permissionDecisionReason: `Phone offline at hook fire; ${policy} policy`,
        },
      });
    }

    // Park the response. We'll write into it via pendingApprovals.resolve()
    // by passing the reply's send method as the resolver.
    return new Promise<void>((resolveHook) => {
      const resolver = (decision: import('../types.js').HookDecision) => {
        if (!reply.sent) reply.send(decision);
        resolveHook();
      };

      try {
        const approval = pendingApprovals.register(
          payload,
          source,
          liveConfig.approval_timeout_seconds,
          resolver,
        );

        // Broadcast approval_request event to all WS clients.
        // The PWA reads `source` from the top-level event field (see
        // src/pwa/src/lib/ws-client.ts:98), so it needs to be passed as the
        // 4th arg — not only inside `data`.
        broadcastWs.emit('approval_request', {
          tool_use_id: approval.tool_use_id,
          tool_name: approval.tool_name,
          tool_input: approval.tool_input,
          cwd: approval.cwd,
          risk: approval.risk,
          expires_at: approval.expires_at,
          source: approval.source,
        }, approval.session_id, approval.source);

        // Fire push notification
        sendPushToAll({
          title: source === 'vscode' ? `Approval needed (VS Code) — ${approval.tool_name}` : `Approval needed — ${approval.tool_name}`,
          body: typeof payload.tool_input.command === 'string' ? payload.tool_input.command.slice(0, 120) : approval.cwd,
          data: {
            tool_use_id: approval.tool_use_id,
            url: `/approval/${approval.tool_use_id}`,
            source: approval.source,
          },
          tag: `approval-${approval.tool_use_id}`,
        }).then(() => {
          approval.push_sent = true;
          approval.push_sent_at = new Date().toISOString();
        }).catch((err) => {
          logger.warn({ err }, 'push notification failed');
        });

        // If the underlying TCP socket actually disconnects (hook script process
        // died or curl --max-time hit), null out the resolver so we don't try to
        // write to a dead socket later. We listen on the socket, NOT the
        // IncomingMessage, because in modern Node IncomingMessage's 'close'
        // event fires right after the request body is fully read — that would
        // orphan every approval on entry. The approval itself stays pending
        // so the phone can still respond via WS.
        const socket = req.raw.socket;
        if (socket) {
          const onSocketClose = () => {
            if (approval.status === 'pending') {
              logger.info({ tool_use_id: approval.tool_use_id }, 'hook TCP socket closed — approval kept pending for phone response');
              approval.hookResponseResolver = null;
              resolveHook();
            }
          };
          socket.once('close', onSocketClose);
        }
      } catch (err) {
        if ((err as Error).message === 'DUPLICATE_HOOK_INVOCATION') {
          return; // already responded in pendingApprovals.register
        }
        throw err;
      }
    });
  });

  await fastify.listen({ host: '127.0.0.1', port: config.callback_port });
  logger.info({ port: config.callback_port }, 'hook callback server listening on 127.0.0.1');

  return {
    close: async () => fastify.close(),
  };
}
