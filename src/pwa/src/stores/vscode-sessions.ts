/**
 * Per-session buffers for Mode B (VS Code) streams. Kept ISOLATED from the
 * main chat thread (useMessagesStore) so trusted-cwd auto-approved sessions
 * can still be observed without polluting the user's Mode A chat.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface VsCodeToolCall {
  tool_use_id: string;
  tool_name: string;
  tool_input: Record<string, unknown>;
  status: 'pending' | 'approved' | 'denied' | 'complete' | 'failed';
  result_summary?: string;
  timestamp: string;
}

export interface VsCodeStreamMessage {
  id: string;
  kind: 'assistant' | 'tool_use' | 'tool_result';
  text: string;
  timestamp: string;
  // For tool_use / tool_result events, keep the structured shape too
  tool_use_id?: string;
  tool_name?: string;
}

export interface VsCodeSession {
  session_id: string;
  cwd: string;
  started_at: string;
  first_tool?: string;
  // Append-only stream of observed events for this session.
  messages: VsCodeStreamMessage[];
  // The most recent streaming message (so token_delta keeps appending to it).
  last_streaming_id: string | null;
  ended_at?: string;
}

interface VsCodeSessionsStore {
  sessions: Record<string, VsCodeSession>;
  registerSession: (s: Omit<VsCodeSession, 'messages' | 'last_streaming_id'>) => void;
  appendTokenDelta: (session_id: string, text: string) => void;
  appendToolUse: (session_id: string, tool_use_id: string, tool_name: string, input: Record<string, unknown>) => void;
  appendToolResult: (session_id: string, tool_use_id: string, content: string, is_error: boolean) => void;
  markEnded: (session_id: string) => void;
  removeSession: (session_id: string) => void;
  clear: () => void;
}

export const useVsCodeSessionsStore = create<VsCodeSessionsStore>()(
  persist(
    (set) => ({
      sessions: {},
      registerSession: (s) =>
        set((state) => {
          if (state.sessions[s.session_id]) return state;
          return {
            sessions: {
              ...state.sessions,
              [s.session_id]: { ...s, messages: [], last_streaming_id: null },
            },
          };
        }),
      appendTokenDelta: (session_id, text) =>
        set((state) => {
          const sess = state.sessions[session_id];
          if (!sess) {
            // Auto-register a placeholder so a token_delta that races ahead of
            // vscode_session_started doesn't get lost.
            const ts = new Date().toISOString();
            const msg: VsCodeStreamMessage = { id: `vs_${Date.now()}`, kind: 'assistant', text, timestamp: ts };
            return {
              sessions: {
                ...state.sessions,
                [session_id]: {
                  session_id, cwd: '(unknown)', started_at: ts,
                  messages: [msg], last_streaming_id: msg.id,
                },
              },
            };
          }
          if (sess.last_streaming_id) {
            return {
              sessions: {
                ...state.sessions,
                [session_id]: {
                  ...sess,
                  messages: sess.messages.map((m) =>
                    m.id === sess.last_streaming_id ? { ...m, text: m.text + text } : m,
                  ),
                },
              },
            };
          }
          const msg: VsCodeStreamMessage = {
            id: `vs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            kind: 'assistant', text, timestamp: new Date().toISOString(),
          };
          return {
            sessions: {
              ...state.sessions,
              [session_id]: { ...sess, messages: [...sess.messages, msg], last_streaming_id: msg.id },
            },
          };
        }),
      appendToolUse: (session_id, tool_use_id, tool_name, input) =>
        set((state) => {
          const sess = state.sessions[session_id];
          if (!sess) return state;
          const msg: VsCodeStreamMessage = {
            id: `vs_tu_${tool_use_id}`,
            kind: 'tool_use', tool_use_id, tool_name,
            text: typeof input.command === 'string'
              ? input.command
              : typeof input.file_path === 'string'
                ? input.file_path
                : JSON.stringify(input).slice(0, 200),
            timestamp: new Date().toISOString(),
          };
          return {
            sessions: {
              ...state.sessions,
              [session_id]: {
                ...sess,
                messages: [...sess.messages, msg],
                // Tool-use breaks the streaming chain — next token_delta starts fresh.
                last_streaming_id: null,
              },
            },
          };
        }),
      appendToolResult: (session_id, tool_use_id, content, is_error) =>
        set((state) => {
          const sess = state.sessions[session_id];
          if (!sess) return state;
          const summary = (content || '').slice(0, 200);
          const msg: VsCodeStreamMessage = {
            id: `vs_tr_${tool_use_id}`,
            kind: 'tool_result', tool_use_id,
            text: is_error ? `error: ${summary}` : summary,
            timestamp: new Date().toISOString(),
          };
          return {
            sessions: {
              ...state.sessions,
              [session_id]: {
                ...sess,
                messages: [...sess.messages, msg],
                last_streaming_id: null,
              },
            },
          };
        }),
      markEnded: (session_id) =>
        set((state) => {
          const sess = state.sessions[session_id];
          if (!sess) return state;
          return {
            sessions: {
              ...state.sessions,
              [session_id]: { ...sess, ended_at: new Date().toISOString(), last_streaming_id: null },
            },
          };
        }),
      removeSession: (session_id) =>
        set((state) => {
          const next = { ...state.sessions };
          delete next[session_id];
          return { sessions: next };
        }),
      clear: () => set({ sessions: {} }),
    }),
    {
      name: 'claude-remote-vscode-sessions',
      partialize: (state) => ({ sessions: state.sessions }),
    },
  ),
);
