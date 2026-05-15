import { useSessionStore } from '../stores/session';
import { useAuthStore } from '../stores/auth';
import { useSystemStore } from '../stores/system';
import { connectWs } from '../lib/ws-client';

function formatDuration(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${m}m ${s.toString().padStart(2, '0')}s`;
}

export function ErrorOverlay() {
  const connectionStatus = useSessionStore((s) => s.connectionStatus);
  const hasEverConnected = useSessionStore((s) => s.hasEverConnected);
  const { tunnelUrl, sessionToken } = useAuthStore();
  const sleptDurationMs = useSystemStore((s) => s.sleptDurationMs);
  const clearSlept = useSystemStore((s) => s.clearSlept);

  // Mac woke up after sleep
  if (sleptDurationMs !== null) {
    return (
      <div className="fixed inset-0 z-40 bg-surface-0/90 flex flex-col items-center justify-center text-center p-6 gap-3">
        <span className="material-symbols-outlined text-[48px] text-warning">bedtime</span>
        <h1 className="text-lg font-semibold">Mac woke up</h1>
        <p className="text-sm text-text-secondary max-w-xs">
          Your Mac slept for {formatDuration(sleptDurationMs)}. Any in-flight work is paused.
        </p>
        <button type="button" onClick={() => clearSlept()} className="mt-2 px-6 py-2.5 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold text-sm">
          Refresh state
        </button>
      </div>
    );
  }

  // WS reconnecting — non-blocking spinner (pointer-events-none so it doesn't block taps)
  if (connectionStatus === 'reconnecting' && hasEverConnected) {
    return (
      <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-40 pointer-events-none">
        <div className="bg-surface-3 border border-border-default rounded-full px-4 py-2 flex items-center gap-2 text-sm shadow-lg">
          <span className="material-symbols-outlined text-accent-500 animate-spin text-base">sync</span>
          Reconnecting…
        </div>
      </div>
    );
  }

  // Disconnected — only show after a real drop (hasEverConnected), not on initial load
  if (connectionStatus === 'disconnected' && hasEverConnected && tunnelUrl && sessionToken) {
    return (
      <div className="fixed inset-0 z-40 bg-surface-0/90 flex flex-col items-center justify-center text-center p-6 gap-3">
        <span className="material-symbols-outlined text-[48px] text-warning">cloud_off</span>
        <h1 className="text-lg font-semibold">Disconnected</h1>
        <p className="text-sm text-text-secondary max-w-xs">
          Lost connection to your Mac. Work continues Mac-side; the phone view is paused.
        </p>
        <button type="button" onClick={() => connectWs(tunnelUrl, sessionToken)} className="mt-2 px-6 py-2.5 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold text-sm">
          Reconnect
        </button>
      </div>
    );
  }

  return null;
}
