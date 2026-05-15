import { create } from 'zustand';

export type ToastKind = 'info' | 'success' | 'warning' | 'danger';

export interface Toast {
  id: string;
  kind: ToastKind;
  text: string;
  detail?: string;
  created_at: number;
}

interface ToastStore {
  toasts: Toast[];
  push: (kind: ToastKind, text: string, detail?: string) => void;
  dismiss: (id: string) => void;
}

const AUTO_DISMISS_MS = 6_000;

export const useToastsStore = create<ToastStore>((set) => ({
  toasts: [],
  push: (kind, text, detail) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    set((state) => ({ toasts: [...state.toasts, { id, kind, text, detail, created_at: Date.now() }] }));
    setTimeout(() => {
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
    }, AUTO_DISMISS_MS);
  },
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}));
