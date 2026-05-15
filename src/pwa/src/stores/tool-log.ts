import { create } from 'zustand';

export type ToolCallStatus = 'pending' | 'approved' | 'denied' | 'complete' | 'failed';

export interface ToolCallRow {
  tool_use_id: string;
  session_id: string;
  source: 'phone' | 'vscode' | 'external';
  tool_name: string;
  tool_input: Record<string, unknown>;
  status: ToolCallStatus;
  timestamp: string;
  result_summary?: string;
}

interface ToolLogStore {
  rows: ToolCallRow[];
  upsert: (row: ToolCallRow) => void;
  setStatus: (toolUseId: string, status: ToolCallStatus, resultSummary?: string) => void;
  clear: () => void;
}

const MAX_ROWS = 200;

export const useToolLogStore = create<ToolLogStore>((set) => ({
  rows: [],
  upsert: (row) =>
    set((state) => {
      const existingIdx = state.rows.findIndex((r) => r.tool_use_id === row.tool_use_id);
      if (existingIdx !== -1) {
        const next = state.rows.slice();
        next[existingIdx] = { ...next[existingIdx]!, ...row };
        return { rows: next };
      }
      const next = [...state.rows, row];
      if (next.length > MAX_ROWS) next.splice(0, next.length - MAX_ROWS);
      return { rows: next };
    }),
  setStatus: (toolUseId, status, resultSummary) =>
    set((state) => ({
      rows: state.rows.map((r) =>
        r.tool_use_id === toolUseId ? { ...r, status, result_summary: resultSummary ?? r.result_summary } : r,
      ),
    })),
  clear: () => set({ rows: [] }),
}));
