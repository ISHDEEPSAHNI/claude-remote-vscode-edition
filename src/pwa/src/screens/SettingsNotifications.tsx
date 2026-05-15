import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { checkPushSupport, enablePush, disablePush } from '../push/usePush';
import { useAuthStore } from '../stores/auth';

export function SettingsNotifications() {
  const navigate = useNavigate();
  const { tunnelUrl, sessionToken } = useAuthStore();
  const [support, setSupport] = useState(checkPushSupport());
  const [vapidKey, setVapidKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ vapid_public_key: string }>('/api/settings').then((cfg) => setVapidKey(cfg.vapid_public_key));
  }, []);

  const handleEnable = async () => {
    if (!tunnelUrl || !sessionToken || !vapidKey) return;
    setBusy(true);
    setMsg(null);
    const result = await enablePush(tunnelUrl, sessionToken, vapidKey);
    if (result.ok) {
      setMsg('Push enabled');
      setSupport(checkPushSupport());
    } else {
      setMsg(`Failed: ${result.reason}`);
    }
    setBusy(false);
  };

  const handleDisable = async () => {
    if (!tunnelUrl || !sessionToken) return;
    setBusy(true);
    await disablePush(tunnelUrl, sessionToken);
    setMsg('Push disabled');
    setSupport(checkPushSupport());
    setBusy(false);
  };

  return (
    <div className="min-h-screen pb-[80px]">
      <header className="sticky top-0 z-20 flex items-center gap-2 px-3 py-2 bg-[var(--chrome-bg)] border-b border-border-subtle" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}>
        <button type="button" onClick={() => navigate('/settings')} className="p-1">
          <span className="material-symbols-outlined text-text-secondary">arrow_back_ios_new</span>
        </button>
        <span className="flex-1 text-sm font-semibold">Notifications</span>
      </header>
      <div className="p-4 space-y-3">
        <div className="p-3 bg-surface-2 rounded-md">
          <div className="text-xs text-text-muted mb-1">Permission state</div>
          <div className="text-sm font-medium">{support.state}</div>
        </div>
        {support.iosInstalled !== null && (
          <div className="p-3 bg-surface-2 rounded-md">
            <div className="text-xs text-text-muted mb-1">iOS</div>
            <div className="text-sm">
              {support.iosVersionSupported === false
                ? 'iOS 16.4+ required'
                : support.iosInstalled
                  ? 'PWA installed ✓'
                  : 'PWA not installed — install to Home Screen for notifications'}
            </div>
          </div>
        )}
        {msg && <p className="text-xs text-accent-500">{msg}</p>}
        {support.state === 'granted' ? (
          <button onClick={handleDisable} disabled={busy} className="w-full py-2.5 rounded-md bg-surface-2 border border-border-default text-danger text-sm">
            {busy ? 'Working…' : 'Disable push notifications'}
          </button>
        ) : (
          <button onClick={handleEnable} disabled={busy || support.state === 'unsupported'} className="w-full py-2.5 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold text-sm disabled:opacity-50">
            {busy ? 'Working…' : 'Enable push notifications'}
          </button>
        )}
      </div>
    </div>
  );
}
