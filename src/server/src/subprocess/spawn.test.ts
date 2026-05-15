import { describe, it, expect } from 'vitest';
import { buildClaudeArgs } from './spawn.js';

describe('buildClaudeArgs', () => {
  it('omits --resume when resumeSessionId is falsy', () => {
    const args = buildClaudeArgs({ settingsPath: '/tmp/settings.json', prompt: 'hi' });
    expect(args).not.toContain('--resume');
    expect(args).not.toContain('--no-session-persistence');
    expect(args.at(-1)).toBe('hi');
  });

  it('includes --resume <id> when resumeSessionId is set', () => {
    const args = buildClaudeArgs({
      settingsPath: '/tmp/settings.json',
      resumeSessionId: 'sess_abc',
      prompt: 'follow-up',
    });
    const resumeIdx = args.indexOf('--resume');
    expect(resumeIdx).toBeGreaterThan(-1);
    expect(args[resumeIdx + 1]).toBe('sess_abc');
    expect(args.at(-1)).toBe('follow-up');
  });

  it('still keeps --settings, --output-format, --include-hook-events', () => {
    const args = buildClaudeArgs({ settingsPath: '/x/settings.json' });
    expect(args).toContain('--settings');
    expect(args[args.indexOf('--settings') + 1]).toBe('/x/settings.json');
    expect(args).toContain('--output-format');
    expect(args[args.indexOf('--output-format') + 1]).toBe('stream-json');
    expect(args).toContain('--include-hook-events');
    expect(args).toContain('--permission-mode');
  });

  it('includes --model when provided', () => {
    const args = buildClaudeArgs({ settingsPath: '/x', model: 'sonnet' });
    const modelIdx = args.indexOf('--model');
    expect(modelIdx).toBeGreaterThan(-1);
    expect(args[modelIdx + 1]).toBe('sonnet');
  });

  it('treats explicit null/undefined resumeSessionId as no resume', () => {
    const a = buildClaudeArgs({ settingsPath: '/x', resumeSessionId: null });
    const b = buildClaudeArgs({ settingsPath: '/x', resumeSessionId: undefined });
    const c = buildClaudeArgs({ settingsPath: '/x', resumeSessionId: '' });
    for (const args of [a, b, c]) {
      expect(args).not.toContain('--resume');
    }
  });
});
