/**
 * Silent session token refresh.
 *
 * Server tokens expire after 4 hours. We schedule a refresh roughly at the
 * halfway mark so the PWA never holds a stale token and never blocks on a
 * re-auth dialog mid-session. If the refresh fails (network blip, server
 * restart), we fall back to a 1-minute retry — never escalate the user.
 */
import { api } from './api';
import { useAuthStore } from '../stores/auth';

type RefreshResponse = { session_token: string; expires_at: string };

let timer: ReturnType<typeof setTimeout> | null = null;

function msUntilHalfwayToExpiry(expiresAtIso: string | null): number {
  if (!expiresAtIso) return 60_000;
  const expires = new Date(expiresAtIso).getTime();
  const now = Date.now();
  const ttl = expires - now;
  if (ttl <= 0) return 0;
  // Refresh at the halfway mark, but never less than 30s away to avoid hot-loops.
  return Math.max(30_000, Math.floor(ttl / 2));
}

async function refreshOnce(): Promise<void> {
  try {
    const res = await api.post<RefreshResponse>('/api/auth/refresh');
    useAuthStore.getState().setToken(res.session_token, res.expires_at);
  } catch (err) {
    // Don't blow up the UI — schedule a short retry. If the token expires
    // before retry succeeds, the next API call will surface 401 and re-auth.
    console.warn('Token refresh failed; retrying in 60s', err);
  }
}

export function startTokenRefresh(): () => void {
  const tick = async () => {
    const { sessionToken, state } = useAuthStore.getState();
    if (state !== 'authenticated' || !sessionToken) return;
    await refreshOnce();
    const next = msUntilHalfwayToExpiry(useAuthStore.getState().expiresAt);
    timer = setTimeout(tick, next > 0 ? next : 60_000);
  };

  const initialDelay = msUntilHalfwayToExpiry(useAuthStore.getState().expiresAt);
  timer = setTimeout(tick, initialDelay);

  return () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
}
