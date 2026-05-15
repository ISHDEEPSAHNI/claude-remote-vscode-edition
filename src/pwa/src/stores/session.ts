import { create } from 'zustand';

export type SessionStatus =
  | 'idle'
  | 'thinking'
  | 'awaiting_approval'
  | 'running_tool'
  | 'crashed'
  | 'reconnecting'
  | 'disconnected';

interface ActiveSession {
  session_id: string;
  source: 'phone' | 'vscode' | 'external';
  status: SessionStatus;
}

interface SessionStore {
  activeProject: { project_id: string; name: string; mode: 'git' | 'local' } | null;
  sessions: Map<string, ActiveSession>;
  connectionStatus: 'connected' | 'reconnecting' | 'disconnected';
  /** True once the WS has been connected at least once this app session.
   *  The "Disconnected" overlay only shows after a real drop, not on initial load. */
  hasEverConnected: boolean;
  setActiveProject: (p: SessionStore['activeProject']) => void;
  upsertSession: (s: ActiveSession) => void;
  removeSession: (sessionId: string) => void;
  setConnectionStatus: (s: SessionStore['connectionStatus']) => void;
  clear: () => void;
}

export const useSessionStore = create<SessionStore>((set) => ({
  activeProject: null,
  sessions: new Map(),
  connectionStatus: 'disconnected',
  hasEverConnected: false,
  setActiveProject: (p) => set({ activeProject: p }),
  upsertSession: (s) =>
    set((state) => {
      const next = new Map(state.sessions);
      next.set(s.session_id, s);
      return { sessions: next };
    }),
  removeSession: (sessionId) =>
    set((state) => {
      const next = new Map(state.sessions);
      next.delete(sessionId);
      return { sessions: next };
    }),
  setConnectionStatus: (s) =>
    set((state) => ({
      connectionStatus: s,
      // Latch true once we've connected; never reset to false
      hasEverConnected: state.hasEverConnected || s === 'connected',
    })),
  clear: () => set({ activeProject: null, sessions: new Map(), connectionStatus: 'disconnected' }),
}));
