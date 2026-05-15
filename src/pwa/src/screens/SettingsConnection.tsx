import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuthStore } from '../stores/auth';

export function SettingsConnection() {
  const navigate = useNavigate();
  const { tunnelUrl } = useAuthStore();
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [latency, setLatency] = useState<number | null>(null);

  const test = async () => {
    if (!tunnelUrl) return;
    const t0 = performance.now();
    try {
      await api.get('/api/health');
      setReachable(true);
      setLatency(Math.round(performance.now() - t0));
    } catch {
      setReachable(false);
      setLatency(null);
    }
  };

  useEffect(() => {
    test();
  }, [tunnelUrl]);

  const copyUrl = async () => {
    if (tunnelUrl) await navigator.clipboard.writeText(tunnelUrl);
  };

  return (
    <div className="min-h-screen pb-[80px]">
      <header className="sticky top-0 z-20 flex items-center gap-2 px-3 py-2 bg-[var(--chrome-bg)] border-b border-border-subtle" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}>
        <button type="button" onClick={() => navigate('/settings')} className="p-1">
          <span className="material-symbols-outlined text-text-secondary">arrow_back_ios_new</span>
        </button>
        <span className="flex-1 text-sm font-semibold">Connection</span>
      </header>
      <div className="p-4 space-y-3">
        <div className="p-3 bg-surface-2 rounded-md">
          <div className="text-xs text-text-muted mb-1">Tunnel URL</div>
          <div className="font-mono text-xs break-all text-text-primary">{tunnelUrl ?? '(not set)'}</div>
          <button type="button" onClick={copyUrl} className="mt-2 text-accent-500 text-xs">
            <span className="material-symbols-outlined text-sm align-text-bottom">content_copy</span> Copy
          </button>
        </div>
        <div className="p-3 bg-surface-2 rounded-md">
          <div className="flex items-center gap-2 mb-1">
            <span className={`w-2.5 h-2.5 rounded-full ${reachable === true ? 'bg-success' : reachable === false ? 'bg-danger' : 'bg-text-muted'}`} />
            <span className="text-sm font-medium">
              {reachable === true ? 'Reachable' : reachable === false ? 'Unreachable' : 'Checking…'}
            </span>
          </div>
          {latency !== null && <div className="text-xs text-text-muted">Round-trip: {latency}ms</div>}
          <button type="button" onClick={test} className="mt-2 text-accent-500 text-xs">Test again</button>
        </div>
      </div>
    </div>
  );
}
