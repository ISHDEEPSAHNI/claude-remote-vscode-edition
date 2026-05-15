import { describe, it, expect, vi } from 'vitest';
import { StreamJsonParser } from './parser.js';
import { BillingModelViolationError, ParseError } from './errors.js';

describe('StreamJsonParser', () => {
  it('parses NDJSON line by line', () => {
    const events: unknown[] = [];
    const parser = new StreamJsonParser((e) => events.push(e), () => {});
    parser.feed('{"type":"system","subtype":"init","apiKeySource":"none","session_id":"s1"}\n');
    parser.feed('{"type":"assistant","message":{"content":[]}}\n');
    expect(events).toHaveLength(2);
    expect((events[0] as { type: string }).type).toBe('system');
    expect((events[1] as { type: string }).type).toBe('assistant');
  });

  it('handles partial chunks at line boundaries', () => {
    const events: unknown[] = [];
    const parser = new StreamJsonParser((e) => events.push(e), () => {});
    parser.feed('{"type":"system","subtype":"init","api');
    parser.feed('KeySource":"none","session_id":"s1"}\n');
    expect(events).toHaveLength(1);
    expect((events[0] as { type: string }).type).toBe('system');
  });

  it('throws BillingModelViolationError when apiKeySource is not "none"', () => {
    const events: unknown[] = [];
    const errors: unknown[] = [];
    const parser = new StreamJsonParser(
      (e) => events.push(e),
      (err) => errors.push(err),
    );
    parser.feed('{"type":"system","subtype":"init","apiKeySource":"ANTHROPIC_API_KEY","session_id":"s1"}\n');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(BillingModelViolationError);
  });

  it('allows apiKeySource "none"', () => {
    const events: unknown[] = [];
    const errors: unknown[] = [];
    const parser = new StreamJsonParser(
      (e) => events.push(e),
      (err) => errors.push(err),
    );
    parser.feed('{"type":"system","subtype":"init","apiKeySource":"none","session_id":"s1"}\n');
    expect(errors).toHaveLength(0);
    expect(events).toHaveLength(1);
  });

  it('only checks billing guard once', () => {
    const errors: unknown[] = [];
    const parser = new StreamJsonParser(() => {}, (err) => errors.push(err));
    parser.feed('{"type":"system","subtype":"init","apiKeySource":"none"}\n');
    // Even if a later (fake) init event has bad value, guard already fired
    parser.feed('{"type":"system","subtype":"init","apiKeySource":"bad"}\n');
    expect(errors).toHaveLength(0);
  });

  it('reports parse errors for malformed lines', () => {
    const errors: unknown[] = [];
    const parser = new StreamJsonParser(() => {}, (err) => errors.push(err));
    parser.feed('not json\n');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(ParseError);
  });
});
