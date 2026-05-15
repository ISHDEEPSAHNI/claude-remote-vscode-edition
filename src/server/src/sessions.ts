/**
 * Session registry — in-memory map of all active claude sessions (Mode A and Mode B).
 */
import { EventEmitter } from 'node:events';
import type { Session } from './types.js';
import { logger } from './logger.js';

class SessionRegistry extends EventEmitter {
  private map = new Map<string, Session>();

  register(session: Session): void {
    this.map.set(session.session_id, session);
    this.emit('registered', session);
    logger.info({ session_id: session.session_id, source: session.source, mode: session.mode }, 'session registered');
  }

  get(sessionId: string): Session | undefined {
    return this.map.get(sessionId);
  }

  list(): Session[] {
    return Array.from(this.map.values());
  }

  activeOnly(): Session[] {
    return this.list().filter((s) => s.ended_at === null);
  }

  updateStatus(sessionId: string, status: Session['status']): void {
    const s = this.map.get(sessionId);
    if (!s) return;
    s.status = status;
    this.emit('status', s);
  }

  end(sessionId: string, reason: 'ended' | 'crashed' | 'stopped_by_user'): void {
    const s = this.map.get(sessionId);
    if (!s) return;
    s.ended_at = new Date().toISOString();
    s.status = reason === 'crashed' ? 'crashed' : 'ended';
    this.emit('ended', s, reason);
  }

  /** Test-only — drop every session. Used by /api/__test/reset. */
  _resetForTests(): void {
    this.map.clear();
  }
}

export const sessionRegistry = new SessionRegistry();
