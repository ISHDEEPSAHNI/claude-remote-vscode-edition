import { create } from 'zustand';

export type Risk = 'low' | 'medium' | 'high';

export interface PendingApproval {
  tool_use_id: string;
  session_id: string;
  source: 'phone' | 'vscode' | 'external';
  tool_name: string;
  tool_input: Record<string, unknown>;
  cwd: string;
  risk: Risk;
  expires_at: string;
}

interface ApprovalsStore {
  pending: Map<string, PendingApproval>;
  add: (a: PendingApproval) => void;
  resolve: (toolUseId: string) => void;
  get: (toolUseId: string) => PendingApproval | undefined;
  clear: () => void;
  count: () => number;
}

export const useApprovalsStore = create<ApprovalsStore>((set, get) => ({
  pending: new Map(),
  add: (a) =>
    set((state) => {
      const next = new Map(state.pending);
      next.set(a.tool_use_id, a);
      return { pending: next };
    }),
  resolve: (toolUseId) =>
    set((state) => {
      const next = new Map(state.pending);
      next.delete(toolUseId);
      return { pending: next };
    }),
  get: (toolUseId) => get().pending.get(toolUseId),
  clear: () => set({ pending: new Map() }),
  count: () => get().pending.size,
}));
