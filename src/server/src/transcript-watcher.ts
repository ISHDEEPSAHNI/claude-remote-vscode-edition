/**
 * Transcript watcher (Spike 3) — tails the claude CLI transcript JSONL files
 * (~/.claude/projects/<cwd-hash>/<session-id>.jsonl) so that Mode B sessions
 * (VS Code, etc.) stream their conversation to the phone in real time.
 *
 * For Mode A, the orchestrator already wires the live subprocess stdout to WS
 * events, so we only need this for Mode B. We key watchers by session_id and
 * stop them when the session ends.
 *
 * The transcript format is the same NDJSON shape as the live stream-json
 * output, so we re-emit the same WS event types (token_delta, tool_use,
 * tool_result, status) for parity with Mode A.
 */
import fs from 'node:fs';
import { logger } from './logger.js';
import { broadcastWs } from './ws/gateway.js';
import { sessionRegistry } from './sessions.js';

interface WatcherState {
  sessionId: string;
  transcriptPath: string;
  offset: number;
  buffer: string;
  timer: NodeJS.Timeout | null;
  seenEventIds: Set<string>;
}

const POLL_INTERVAL_MS = 250;

class TranscriptWatcher {
  private watchers = new Map<string, WatcherState>();

  constructor() {
    sessionRegistry.on('ended', (s: { session_id: string }) => this.stop(s.session_id));
  }

  isWatching(sessionId: string): boolean {
    return this.watchers.has(sessionId);
  }

  start(sessionId: string, transcriptPath: string): void {
    if (this.watchers.has(sessionId)) return;
    if (!transcriptPath || !fs.existsSync(transcriptPath)) {
      logger.warn({ sessionId, transcriptPath }, 'transcript watcher: file not yet present');
      return;
    }
    const state: WatcherState = {
      sessionId,
      transcriptPath,
      offset: 0,
      buffer: '',
      timer: null,
      seenEventIds: new Set(),
    };
    this.watchers.set(sessionId, state);

    const tick = () => {
      this.poll(state).catch((err) => {
        logger.warn({ err, sessionId }, 'transcript poll failed');
      });
    };
    state.timer = setInterval(tick, POLL_INTERVAL_MS);
    tick();
    logger.info({ sessionId, transcriptPath }, 'transcript watcher started');
  }

  stop(sessionId: string): void {
    const state = this.watchers.get(sessionId);
    if (!state) return;
    if (state.timer) clearInterval(state.timer);
    this.watchers.delete(sessionId);
    logger.info({ sessionId }, 'transcript watcher stopped');
  }

  stopAll(): void {
    for (const id of this.watchers.keys()) this.stop(id);
  }

  private async poll(state: WatcherState): Promise<void> {
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(state.transcriptPath);
    } catch {
      return;
    }
    if (stat.size <= state.offset) return;

    const fd = await fs.promises.open(state.transcriptPath, 'r');
    try {
      const length = stat.size - state.offset;
      const buf = Buffer.alloc(length);
      await fd.read(buf, 0, length, state.offset);
      state.offset = stat.size;
      state.buffer += buf.toString('utf-8');
    } finally {
      await fd.close();
    }

    let nl: number;
    while ((nl = state.buffer.indexOf('\n')) !== -1) {
      const line = state.buffer.slice(0, nl);
      state.buffer = state.buffer.slice(nl + 1);
      if (line.trim().length === 0) continue;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      this.dispatch(state.sessionId, event, state.seenEventIds);
    }
  }

  private dispatch(sessionId: string, event: Record<string, unknown>, seen: Set<string>): void {
    const type = event.type as string | undefined;
    if (!type) return;
    const dedupeKey = `${type}:${(event as { uuid?: string }).uuid ?? ''}`;
    if (dedupeKey !== `${type}:` && seen.has(dedupeKey)) return;
    if (dedupeKey !== `${type}:`) seen.add(dedupeKey);

    if (type === 'assistant') {
      const message = (event as { message?: { content?: unknown[] } }).message;
      const content = message?.content ?? [];
      for (const block of content as Array<{ type: string; text?: string; name?: string; input?: Record<string, unknown>; id?: string }>) {
        if (block.type === 'text' && typeof block.text === 'string') {
          broadcastWs.emit('token_delta', { text: block.text, position: 0 }, sessionId, 'vscode');
        } else if (block.type === 'tool_use' && block.id) {
          broadcastWs.emit('tool_use', {
            tool_use_id: block.id,
            tool_name: block.name ?? 'unknown',
            tool_input: block.input ?? {},
            risk: 'medium',
          }, sessionId, 'vscode');
        }
      }
    } else if (type === 'user') {
      const message = (event as { message?: { content?: unknown[] } }).message;
      const content = message?.content ?? [];
      for (const block of content as Array<{ type: string; tool_use_id?: string; content?: unknown; is_error?: boolean }>) {
        if (block.type === 'tool_result' && block.tool_use_id) {
          broadcastWs.emit('tool_result', {
            tool_use_id: block.tool_use_id,
            content: block.content ?? '',
            is_error: block.is_error ?? false,
            duration_ms: 0,
          }, sessionId, 'vscode');
        }
      }
    } else if (type === 'result') {
      broadcastWs.emit('status', { state: 'idle' }, sessionId, 'vscode');
    }
  }
}

export const transcriptWatcher = new TranscriptWatcher();
