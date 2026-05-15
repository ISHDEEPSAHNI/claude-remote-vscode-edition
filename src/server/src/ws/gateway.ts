/**
 * WebSocket gateway — auth on connect, broadcast events to subscribed clients, handle replay.
 * Specs: realtime-protocol-spec.md
 */
import { WebSocketServer, WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import { URL } from 'node:url';
import { ringBuffer } from './ring-buffer.js';
import { verifyToken } from '../auth/token.js';
import { loadConfig } from '../config.js';
import { logger } from '../logger.js';
import { sessionRegistry } from '../sessions.js';
import { pendingApprovals } from '../hooks/pending-approvals.js';

interface ClientState {
  ws: WebSocket;
  subscribed: 'all' | Set<string>; // 'all' by default; or session_id set
  lastPingAt: number;
  ip: string;
}

const clients = new Set<ClientState>();

const MAX_WS_PER_IP = 3;
const connectionsByIp = new Map<string, number>();

function bumpIpConnections(ip: string): number {
  const next = (connectionsByIp.get(ip) ?? 0) + 1;
  connectionsByIp.set(ip, next);
  return next;
}

function decIpConnections(ip: string): void {
  const cur = connectionsByIp.get(ip);
  if (!cur) return;
  if (cur <= 1) connectionsByIp.delete(ip);
  else connectionsByIp.set(ip, cur - 1);
}

function clientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const fwdStr = Array.isArray(fwd) ? fwd[0] : fwd;
  if (fwdStr) {
    const first = fwdStr.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

function sendEvent(client: ClientState, type: string, data: Record<string, unknown>, sessionId: string | null = null, source: string | null = null): void {
  const event = ringBuffer.push({ session_id: sessionId, type, source, data });
  if (client.ws.readyState !== WebSocket.OPEN) return;
  if (client.subscribed !== 'all' && sessionId && !client.subscribed.has(sessionId)) return;
  client.ws.send(JSON.stringify({ v: 1, ...event }));
}

export function _resetWsCountersForTests(): void {
  connectionsByIp.clear();
}

export const broadcastWs = {
  emit(type: string, data: Record<string, unknown>, sessionId: string | null = null, source: string | null = null) {
    const event = ringBuffer.push({ session_id: sessionId, type, source, data });
    const wire = JSON.stringify({ v: 1, ...event });
    for (const c of clients) {
      if (c.ws.readyState !== WebSocket.OPEN) continue;
      if (c.subscribed !== 'all' && sessionId && !c.subscribed.has(sessionId)) continue;
      c.ws.send(wire);
    }
  },
  clientCount(): number {
    return Array.from(clients).filter((c) => c.ws.readyState === WebSocket.OPEN).length;
  },
};

export function startWsGateway(httpServer: import('node:http').Server) {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req: IncomingMessage, socket, head) => {
    if (req.url?.split('?')[0] !== '/ws') {
      socket.destroy();
      return;
    }
    const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
    const token = url.searchParams.get('token');
    const lastSeenEventId = url.searchParams.get('last_seen_event_id');
    let config;
    try {
      config = loadConfig();
    } catch {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!token || !verifyToken(token, config.hmac_secret).ok) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const ip = clientIp(req);
    if ((connectionsByIp.get(ip) ?? 0) >= MAX_WS_PER_IP) {
      logger.warn({ ip, current: connectionsByIp.get(ip) }, 'WS connection refused: per-IP limit');
      socket.write('HTTP/1.1 429 Too Many Connections\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      bumpIpConnections(ip);
      const client: ClientState = { ws, subscribed: 'all', lastPingAt: Date.now(), ip };
      clients.add(client);
      handleConnection(client, lastSeenEventId, config);
    });
  });
}

function handleConnection(client: ClientState, lastSeenEventId: string | null, config: ReturnType<typeof loadConfig>) {
  const { ws } = client;
  logger.info({ clients: clients.size }, 'WS client connected');

  // Send connected event
  ws.send(JSON.stringify({
    v: 1,
    event_id: ringBuffer.push({ session_id: null, type: 'connected', source: null, data: {
      server_version: '0.3.0',
      mode_b_enabled: config.modes.mode_b_enabled,
    } }).event_id,
    emitted_at: new Date().toISOString(),
    type: 'connected',
    session_id: null,
    source: null,
    data: {
      server_version: '0.3.0',
      mode_b_enabled: config.modes.mode_b_enabled,
    },
  }));

  // Replay if requested
  if (lastSeenEventId) {
    const events = ringBuffer.since(lastSeenEventId);
    if (events === null) {
      ws.send(JSON.stringify({
        v: 1,
        event_id: ringBuffer.push({ session_id: null, type: 'replay_unavailable', source: null, data: {
          reason: 'buffer_exceeded',
          oldest_event_id: ringBuffer.oldestEventId(),
        } }).event_id,
        emitted_at: new Date().toISOString(),
        type: 'replay_unavailable',
        session_id: null,
        source: null,
        data: { reason: 'buffer_exceeded', oldest_event_id: ringBuffer.oldestEventId() },
      }));
    } else if (events.length > 0) {
      ws.send(JSON.stringify({
        v: 1,
        event_id: 'replay-marker',
        emitted_at: new Date().toISOString(),
        type: 'replay_start',
        session_id: null,
        source: null,
        data: { events_to_replay: events.length, oldest_event_id: events[0]!.event_id, newest_event_id: events.at(-1)!.event_id },
      }));
      for (const ev of events) {
        ws.send(JSON.stringify({ v: 1, ...ev }));
      }
      ws.send(JSON.stringify({
        v: 1,
        event_id: 'replay-end-marker',
        emitted_at: new Date().toISOString(),
        type: 'replay_complete',
        session_id: null,
        source: null,
        data: { replayed: events.length },
      }));
    }
  }

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = msg.type as string;
    const data = (msg.data as Record<string, unknown>) ?? {};

    switch (type) {
      case 'ping':
        client.lastPingAt = Date.now();
        ws.send(JSON.stringify({ v: 1, event_id: 'pong', emitted_at: new Date().toISOString(), type: 'pong', session_id: null, source: null, data: {} }));
        break;
      case 'approval_response': {
        const toolUseId = data.tool_use_id as string;
        const decision = data.decision as 'allow' | 'deny';
        const reason = (data.reason as string) ?? (decision === 'allow' ? 'Approved by user' : 'Denied by user');
        const resolved = pendingApprovals.resolve(toolUseId, decision, reason, 'user');
        if (!resolved) {
          ws.send(JSON.stringify({
            v: 1, event_id: 'no-op', emitted_at: new Date().toISOString(),
            type: 'approval_resolution_failed', session_id: null, source: null,
            data: { tool_use_id: toolUseId, reason: 'Already resolved or not found' },
          }));
        } else {
          broadcastWs.emit('approval_resolved', {
            tool_use_id: toolUseId,
            decision,
            reason,
            resolved_by: 'user',
          }, resolved.session_id);
        }
        break;
      }
      case 'subscribe_session': {
        if (client.subscribed === 'all') client.subscribed = new Set([data.session_id as string]);
        else client.subscribed.add(data.session_id as string);
        break;
      }
      case 'unsubscribe_session': {
        if (client.subscribed instanceof Set) client.subscribed.delete(data.session_id as string);
        break;
      }
      case 'prompt': {
        const text = (data.text as string) ?? '';
        logger.info({ text: text.slice(0, 80) }, 'prompt received from phone');
        if (text.trim()) {
          // Lazy import to break circular dep (orchestrator imports gateway)
          import('../orchestrator.js').then(({ handlePromptFromPhone }) => {
            handlePromptFromPhone(text).catch((err) => {
              logger.error({ err: (err as Error).message }, 'handlePromptFromPhone threw');
            });
          });
        }
        break;
      }
      case 'stop': {
        import('../orchestrator.js').then(({ stopActiveSession }) => {
          stopActiveSession().catch((err) => logger.warn({ err }, 'stop failed'));
        });
        break;
      }
      case 'state_snapshot_request': {
        ws.send(JSON.stringify({
          v: 1,
          event_id: 'snapshot',
          emitted_at: new Date().toISOString(),
          type: 'state_snapshot',
          session_id: null,
          source: null,
          data: {
            active_sessions: sessionRegistry.activeOnly(),
            pending_approvals: pendingApprovals.list().filter((a) => a.status === 'pending').map(({ hookResponseResolver, ...rest }) => rest),
            active_project: null,
          },
        }));
        break;
      }
      default:
        logger.warn({ type }, 'unknown WS message type');
    }
  });

  ws.on('close', () => {
    clients.delete(client);
    decIpConnections(client.ip);
    logger.info({ clients: clients.size }, 'WS client disconnected');
  });

  ws.on('error', (err) => {
    logger.warn({ err }, 'WS error');
  });
}
