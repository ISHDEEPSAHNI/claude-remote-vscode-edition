/**
 * Tests for the VS Code sessions store. Verifies events stream into the right
 * session's buffer and don't bleed into the main chat thread.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useVsCodeSessionsStore } from './vscode-sessions';

beforeEach(() => {
  useVsCodeSessionsStore.getState().clear();
});

describe('useVsCodeSessionsStore', () => {
  it('registerSession adds a fresh session with empty messages', () => {
    const s = useVsCodeSessionsStore.getState();
    s.registerSession({
      session_id: 'sess_a',
      cwd: '/Users/x/project-a',
      started_at: '2026-05-14T19:00:00Z',
      first_tool: 'Bash',
    });
    const stored = useVsCodeSessionsStore.getState().sessions['sess_a'];
    expect(stored).toBeDefined();
    expect(stored?.cwd).toBe('/Users/x/project-a');
    expect(stored?.messages).toEqual([]);
    expect(stored?.last_streaming_id).toBeNull();
  });

  it('registerSession is idempotent — second call for same session_id is a no-op', () => {
    const s = useVsCodeSessionsStore.getState();
    s.registerSession({ session_id: 'sess_idem', cwd: '/x', started_at: 't1' });
    s.appendTokenDelta('sess_idem', 'hello');
    // Re-register with different cwd — should NOT overwrite or clear messages.
    s.registerSession({ session_id: 'sess_idem', cwd: '/y', started_at: 't2' });
    const stored = useVsCodeSessionsStore.getState().sessions['sess_idem'];
    expect(stored?.cwd).toBe('/x');
    expect(stored?.messages).toHaveLength(1);
    expect(stored?.messages[0]?.text).toBe('hello');
  });

  it('appendTokenDelta concatenates to the existing streaming message', () => {
    const s = useVsCodeSessionsStore.getState();
    s.registerSession({ session_id: 'sess_t', cwd: '/x', started_at: 't' });
    s.appendTokenDelta('sess_t', 'Hel');
    s.appendTokenDelta('sess_t', 'lo wor');
    s.appendTokenDelta('sess_t', 'ld');
    const stored = useVsCodeSessionsStore.getState().sessions['sess_t'];
    expect(stored?.messages).toHaveLength(1);
    expect(stored?.messages[0]?.text).toBe('Hello world');
    expect(stored?.messages[0]?.kind).toBe('assistant');
  });

  it('auto-registers a placeholder session if token_delta arrives before vscode_session_started', () => {
    const s = useVsCodeSessionsStore.getState();
    s.appendTokenDelta('sess_race', 'leading bytes');
    const stored = useVsCodeSessionsStore.getState().sessions['sess_race'];
    expect(stored).toBeDefined();
    expect(stored?.messages[0]?.text).toBe('leading bytes');
    expect(stored?.cwd).toBe('(unknown)');
  });

  it('appendToolUse adds a tool_use row AND breaks the streaming chain', () => {
    const s = useVsCodeSessionsStore.getState();
    s.registerSession({ session_id: 'sess_tu', cwd: '/x', started_at: 't' });
    s.appendTokenDelta('sess_tu', 'I will run a tool');
    s.appendToolUse('sess_tu', 'toolu_1', 'Bash', { command: 'ls -la' });
    s.appendTokenDelta('sess_tu', 'Now thinking again');

    const stored = useVsCodeSessionsStore.getState().sessions['sess_tu'];
    expect(stored?.messages.map((m) => m.kind)).toEqual(['assistant', 'tool_use', 'assistant']);
    expect(stored?.messages[1]?.text).toBe('ls -la');
    expect(stored?.messages[2]?.text).toBe('Now thinking again');
  });

  it('appendToolResult adds a tool_result row and marks errors', () => {
    const s = useVsCodeSessionsStore.getState();
    s.registerSession({ session_id: 'sess_tr', cwd: '/x', started_at: 't' });
    s.appendToolResult('sess_tr', 'toolu_1', 'no such file', true);
    const stored = useVsCodeSessionsStore.getState().sessions['sess_tr'];
    expect(stored?.messages[0]?.kind).toBe('tool_result');
    expect(stored?.messages[0]?.text).toMatch(/error:/);
  });

  it('isolates two concurrent sessions — events go to the right buffer', () => {
    const s = useVsCodeSessionsStore.getState();
    s.registerSession({ session_id: 'A', cwd: '/a', started_at: 't' });
    s.registerSession({ session_id: 'B', cwd: '/b', started_at: 't' });
    s.appendTokenDelta('A', 'alpha');
    s.appendTokenDelta('B', 'beta');
    s.appendTokenDelta('A', ' more');
    const all = useVsCodeSessionsStore.getState().sessions;
    expect(all['A']?.messages[0]?.text).toBe('alpha more');
    expect(all['B']?.messages[0]?.text).toBe('beta');
  });

  it('markEnded freezes the session and clears the streaming pointer', () => {
    const s = useVsCodeSessionsStore.getState();
    s.registerSession({ session_id: 'sess_end', cwd: '/x', started_at: 't' });
    s.appendTokenDelta('sess_end', 'partial');
    s.markEnded('sess_end');
    const stored = useVsCodeSessionsStore.getState().sessions['sess_end'];
    expect(stored?.ended_at).toBeTruthy();
    expect(stored?.last_streaming_id).toBeNull();
    // A late token_delta after ended starts a new streaming message
    s.appendTokenDelta('sess_end', 'late');
    const after = useVsCodeSessionsStore.getState().sessions['sess_end'];
    expect(after?.messages).toHaveLength(2);
  });

  it('removeSession drops the buffer entirely', () => {
    const s = useVsCodeSessionsStore.getState();
    s.registerSession({ session_id: 'sess_drop', cwd: '/x', started_at: 't' });
    s.removeSession('sess_drop');
    expect(useVsCodeSessionsStore.getState().sessions['sess_drop']).toBeUndefined();
  });

  it('clear wipes all sessions', () => {
    const s = useVsCodeSessionsStore.getState();
    s.registerSession({ session_id: 'A', cwd: '/a', started_at: 't' });
    s.registerSession({ session_id: 'B', cwd: '/b', started_at: 't' });
    s.clear();
    expect(useVsCodeSessionsStore.getState().sessions).toEqual({});
  });
});
