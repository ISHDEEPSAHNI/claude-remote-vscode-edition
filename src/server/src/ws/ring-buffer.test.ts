import { describe, it, expect, beforeEach } from 'vitest';
import { ringBuffer } from './ring-buffer.js';

describe('ringBuffer', () => {
  beforeEach(() => {
    ringBuffer._resetForTests();
  });

  it('push assigns ulid event_id', () => {
    const e = ringBuffer.push({ session_id: 's1', type: 'token_delta', source: null, data: {} });
    expect(e.event_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(e.session_id).toBe('s1');
  });

  it('since returns events strictly after lastSeenEventId', () => {
    const a = ringBuffer.push({ session_id: null, type: 'a', source: null, data: {} });
    const b = ringBuffer.push({ session_id: null, type: 'b', source: null, data: {} });
    const c = ringBuffer.push({ session_id: null, type: 'c', source: null, data: {} });
    const after = ringBuffer.since(a.event_id);
    expect(after).not.toBeNull();
    expect(after!.map((e) => e.event_id)).toEqual([b.event_id, c.event_id]);
  });

  it('returns all events when lastSeenEventId is null', () => {
    ringBuffer.push({ session_id: null, type: 'seed', source: null, data: {} });
    const result = ringBuffer.since(null);
    expect(result).not.toBeNull();
    expect(result!.length).toBeGreaterThan(0);
  });
});
