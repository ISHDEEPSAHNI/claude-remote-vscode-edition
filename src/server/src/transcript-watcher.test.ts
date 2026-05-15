/**
 * Tests for the transcript watcher (Spike 3 — Mode B conversation streaming).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { transcriptWatcher } from './transcript-watcher.js';
import { broadcastWs } from './ws/gateway.js';

function tmpTranscript(): string {
  return path.join(os.tmpdir(), `transcript-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`);
}

async function flush(ms = 400): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

describe('transcriptWatcher', () => {
  let emitSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    emitSpy = vi.spyOn(broadcastWs, 'emit');
  });

  afterEach(() => {
    transcriptWatcher.stopAll();
    emitSpy.mockRestore();
  });

  it('emits token_delta for assistant text blocks', async () => {
    const file = tmpTranscript();
    fs.writeFileSync(file, '');
    transcriptWatcher.start('sess_tw_text', file);

    const event = {
      type: 'assistant',
      uuid: 'evt_1',
      message: { content: [{ type: 'text', text: 'Hello phone' }] },
    };
    fs.appendFileSync(file, JSON.stringify(event) + '\n');
    await flush();

    const calls = emitSpy.mock.calls.filter((c) => c[0] === 'token_delta');
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(calls[0]?.[1]).toMatchObject({ text: 'Hello phone' });
    expect(calls[0]?.[2]).toBe('sess_tw_text');

    fs.unlinkSync(file);
  });

  it('emits tool_use for assistant tool_use blocks', async () => {
    const file = tmpTranscript();
    fs.writeFileSync(file, '');
    transcriptWatcher.start('sess_tw_tool', file);

    const event = {
      type: 'assistant',
      uuid: 'evt_2',
      message: {
        content: [
          { type: 'tool_use', id: 'toolu_xyz', name: 'Bash', input: { command: 'ls' } },
        ],
      },
    };
    fs.appendFileSync(file, JSON.stringify(event) + '\n');
    await flush();

    const calls = emitSpy.mock.calls.filter((c) => c[0] === 'tool_use');
    expect(calls.length).toBe(1);
    expect(calls[0]?.[1]).toMatchObject({
      tool_use_id: 'toolu_xyz',
      tool_name: 'Bash',
      tool_input: { command: 'ls' },
    });

    fs.unlinkSync(file);
  });

  it('emits tool_result for user tool_result blocks', async () => {
    const file = tmpTranscript();
    fs.writeFileSync(file, '');
    transcriptWatcher.start('sess_tw_result', file);

    const event = {
      type: 'user',
      uuid: 'evt_3',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_abc', content: 'ok', is_error: false },
        ],
      },
    };
    fs.appendFileSync(file, JSON.stringify(event) + '\n');
    await flush();

    const calls = emitSpy.mock.calls.filter((c) => c[0] === 'tool_result');
    expect(calls.length).toBe(1);
    expect(calls[0]?.[1]).toMatchObject({ tool_use_id: 'toolu_abc', content: 'ok' });

    fs.unlinkSync(file);
  });

  it('tails incrementally without re-emitting old lines', async () => {
    const file = tmpTranscript();
    fs.writeFileSync(file, '');
    transcriptWatcher.start('sess_tw_tail', file);

    fs.appendFileSync(file, JSON.stringify({ type: 'assistant', uuid: 'e1', message: { content: [{ type: 'text', text: 'one' }] } }) + '\n');
    await flush();
    fs.appendFileSync(file, JSON.stringify({ type: 'assistant', uuid: 'e2', message: { content: [{ type: 'text', text: 'two' }] } }) + '\n');
    await flush();

    const texts = emitSpy.mock.calls
      .filter((c) => c[0] === 'token_delta')
      .map((c) => (c[1] as { text: string }).text);
    expect(texts).toEqual(['one', 'two']);

    fs.unlinkSync(file);
  });

  it('isWatching / stop are idempotent', () => {
    const file = tmpTranscript();
    fs.writeFileSync(file, '');
    expect(transcriptWatcher.isWatching('sess_idem')).toBe(false);
    transcriptWatcher.start('sess_idem', file);
    transcriptWatcher.start('sess_idem', file); // double-start is a no-op
    expect(transcriptWatcher.isWatching('sess_idem')).toBe(true);
    transcriptWatcher.stop('sess_idem');
    expect(transcriptWatcher.isWatching('sess_idem')).toBe(false);
    transcriptWatcher.stop('sess_idem'); // double-stop is a no-op
    fs.unlinkSync(file);
  });

  it('ignores absent transcript_path without throwing', () => {
    expect(() => transcriptWatcher.start('sess_missing', '/tmp/does-not-exist-1234.jsonl')).not.toThrow();
    expect(transcriptWatcher.isWatching('sess_missing')).toBe(false);
  });
});
