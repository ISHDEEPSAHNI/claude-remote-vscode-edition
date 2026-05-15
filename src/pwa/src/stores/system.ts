import { create } from 'zustand';

interface SystemStore {
  sleptDurationMs: number | null;
  setSlept: (durationMs: number) => void;
  clearSlept: () => void;
}

export const useSystemStore = create<SystemStore>((set) => ({
  sleptDurationMs: null,
  setSlept: (durationMs) => set({ sleptDurationMs: durationMs }),
  clearSlept: () => set({ sleptDurationMs: null }),
}));
