/**
 * In-memory 60s event ring buffer for WS reconnect/replay.
 * Specs: realtime-protocol-spec.md §6
 */
import { monotonicFactory } from 'ulid';

// Plain ulid() can emit non-monotonic IDs within the same millisecond, which
// breaks since() ordering when many events are pushed back-to-back.
const ulid = monotonicFactory();

export interface BufferedEvent {
  event_id: string;
  emitted_at: string;
  session_id: string | null;
  type: string;
  source: string | null;
  data: Record<string, unknown>;
}

const RETENTION_MS = 60_000;
const MAX_EVENTS = 5000; // hard cap

class RingBuffer {
  private events: BufferedEvent[] = [];

  push(event: Omit<BufferedEvent, 'event_id' | 'emitted_at'>): BufferedEvent {
    const buffered: BufferedEvent = {
      event_id: ulid(),
      emitted_at: new Date().toISOString(),
      ...event,
    };
    this.events.push(buffered);
    this.prune();
    return buffered;
  }

  /**
   * Returns events emitted strictly AFTER `lastSeenEventId`, in order.
   * If `lastSeenEventId` is older than the buffer's oldest entry, returns null
   * (caller should fall back to state_snapshot).
   */
  since(lastSeenEventId: string | null): BufferedEvent[] | null {
    if (!lastSeenEventId) return this.events.slice();
    this.prune();
    if (this.events.length === 0) return [];
    const oldest = this.events[0]!;
    if (lastSeenEventId < oldest.event_id) return null; // buffer expired past this point
    const idx = this.events.findIndex((e) => e.event_id > lastSeenEventId);
    if (idx === -1) return []; // nothing newer
    return this.events.slice(idx);
  }

  oldestEventId(): string | null {
    this.prune();
    return this.events[0]?.event_id ?? null;
  }

  newestEventId(): string | null {
    return this.events[this.events.length - 1]?.event_id ?? null;
  }

  size(): number {
    return this.events.length;
  }

  /** Test-only — drain the buffer so unit tests don't see events leaked from
   *  other tests that share this singleton via vitest's threaded pool. */
  _resetForTests(): void {
    this.events = [];
  }

  private prune(): void {
    const cutoff = Date.now() - RETENTION_MS;
    while (this.events.length && new Date(this.events[0]!.emitted_at).getTime() < cutoff) {
      this.events.shift();
    }
    while (this.events.length > MAX_EVENTS) this.events.shift();
  }
}

export const ringBuffer = new RingBuffer();
