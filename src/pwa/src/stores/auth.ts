import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type AuthState =
  | 'loading'
  | 'needs_setup'
  | 'locked'
  | 'unauthenticated'
  | 'authenticated'
  | 'server_unreachable';

interface AuthStore {
  state: AuthState;
  tunnelUrl: string | null;
  sessionToken: string | null;
  expiresAt: string | null;
  lockoutSecondsRemaining: number | null;
  init: () => Promise<void>;
  setTunnelUrl: (url: string) => void;
  setToken: (token: string, expiresAt: string) => void;
  clear: () => void;
}

export const useAuthStore = create<AuthStore>()(
  persist(
    (set, get) => ({
      // Start in loading, never persist server_unreachable
      state: 'loading',
      tunnelUrl: null,
      sessionToken: null,
      expiresAt: null,
      lockoutSecondsRemaining: null,
      init: async () => {
        set({ state: 'loading' });
        const tunnelUrl = get().tunnelUrl;
        if (!tunnelUrl) {
          set({ state: 'needs_setup' });
          return;
        }
        try {
          // 8 second timeout — longer than the default 5s to account for mobile networks
          const controller = new AbortController();
          const t = setTimeout(() => controller.abort(), 8_000);
          const res = await fetch(`${tunnelUrl}/api/auth/state`, { signal: controller.signal });
          clearTimeout(t);
          if (!res.ok) {
            set({ state: 'server_unreachable' });
            return;
          }
          const body = (await res.json()) as { state: string; retry_after_seconds?: number };
          if (body.state === 'needs_setup') {
            set({ state: 'needs_setup' });
            return;
          }
          if (body.state === 'locked') {
            set({ state: 'locked', lockoutSecondsRemaining: body.retry_after_seconds ?? null });
            return;
          }
          // ready — check token validity
          const token = get().sessionToken;
          const expires = get().expiresAt;
          if (token && expires && new Date(expires) > new Date()) {
            set({ state: 'authenticated' });
          } else {
            set({ state: 'unauthenticated' });
          }
        } catch (err) {
          console.error('Auth init failed:', err);
          set({ state: 'server_unreachable' });
        }
      },
      setTunnelUrl: (url) => set({ tunnelUrl: url }),
      setToken: (token, expiresAt) => set({ sessionToken: token, expiresAt, state: 'authenticated' }),
      clear: () => set({ sessionToken: null, expiresAt: null, state: 'unauthenticated' }),
    }),
    {
      name: 'claude-remote-auth',
      // Only persist credentials — never persist transient states like server_unreachable
      partialize: (state) => ({
        tunnelUrl: state.tunnelUrl,
        sessionToken: state.sessionToken,
        expiresAt: state.expiresAt,
      }),
      // On rehydration, always start in loading state so init() runs fresh
      onRehydrateStorage: () => (state) => {
        if (state) state.state = 'loading';
      },
    },
  ),
);
