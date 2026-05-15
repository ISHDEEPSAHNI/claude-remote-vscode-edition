import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { StatusBar } from '../components/StatusBar';
import { useAuthStore } from '../stores/auth';
import { useLocalPinStore } from '../stores/local-pin';
import { disconnect } from '../lib/ws-client';
import { api, ApiError } from '../lib/api';
import { useToastsStore } from '../stores/toasts';
import { disablePush } from '../push/usePush';

interface ActiveProjectInfo {
  project: { project_id: string; name: string; mode: 'git' | 'local'; working_dir: string } | null;
}

export function SettingsScreen() {
  const navigate = useNavigate();
  const { clear, tunnelUrl, sessionToken } = useAuthStore();
  const clearLocalPin = useLocalPinStore((s) => s.clear);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [modeBEnabled, setModeBEnabled] = useState<boolean | null>(null);
  const [activeGitProject, setActiveGitProject] = useState<ActiveProjectInfo['project'] | null>(null);
  const [committing, setCommitting] = useState(false);
  const pushToast = useToastsStore((s) => s.push);

  useEffect(() => {
    api.get<{ modes: { mode_b_enabled: boolean } }>('/api/settings')
      .then((s) => setModeBEnabled(s.modes.mode_b_enabled))
      .catch(() => {});
    api.get<ActiveProjectInfo>('/api/projects/active')
      .then((r) => setActiveGitProject(r.project?.mode === 'git' ? r.project : null))
      .catch(() => {});
  }, []);

  const handleLogout = async () => {
    setSigningOut(true);
    // 1. Unsubscribe push (server prunes the subscription record + browser-side
    //    pushManager.unsubscribe()).
    if (tunnelUrl && sessionToken) {
      try { await disablePush(tunnelUrl, sessionToken); } catch {}
    }
    // 2. Invalidate token server-side via the existing logout endpoint.
    try { await api.post('/api/auth/logout'); } catch {}
    // 3. Close WS.
    disconnect();
    // 4. Wipe local IndexedDB-backed stores (auth, local PIN).
    clearLocalPin();
    clear();
    // 5. Best-effort wipe of any other localStorage keys we may have set.
    try { localStorage.removeItem('claude-remote-auth'); } catch {}
    try { localStorage.removeItem('claude-remote-local-pin'); } catch {}
    setSigningOut(false);
    setConfirmingLogout(false);
    // App routes back to first-run setup automatically on auth state change.
  };

  const handleCommitPush = async () => {
    setCommitting(true);
    try {
      const r = await api.post<{ committed: boolean; pushed: boolean; sha?: string; message?: string; secretWarnings?: string[] }>('/api/projects/active/commit-and-push');
      if (!r.committed && r.secretWarnings && r.secretWarnings.length > 0) {
        pushToast('warning', 'Commit skipped — secret-pattern files', r.secretWarnings.join(', '));
      } else if (!r.committed) {
        pushToast('info', 'Nothing to commit');
      } else {
        pushToast('success', r.pushed ? `Committed & pushed ${r.sha?.slice(0, 7) ?? ''}` : `Committed ${r.sha?.slice(0, 7) ?? ''}`, r.message);
      }
    } catch (err) {
      pushToast('danger', 'Commit failed', err instanceof ApiError ? err.message : String(err));
    } finally {
      setCommitting(false);
    }
  };

  const ROWS = [
    { icon: 'lock', label: 'Security', to: '/settings/security' },
    { icon: 'link', label: 'Connection', to: '/settings/connection' },
    { icon: 'key', label: 'Git Auth', to: '/settings/git-auth' },
    { icon: 'code', label: 'Sessions & VS Code', to: '/settings/approval-behavior' },
    { icon: 'notifications', label: 'Notifications', to: '/settings/notifications' },
    { icon: 'palette', label: 'Appearance', to: '/settings/appearance' },
  ];

  return (
    <div className="min-h-screen pb-[80px]">
      <StatusBar />
      <div className="p-4">
        <h1 className="text-xl font-semibold mb-3">Settings</h1>

        {activeGitProject && (
          <button
            type="button"
            data-testid="commit-and-push-now"
            disabled={committing}
            onClick={handleCommitPush}
            className="w-full flex items-center gap-3 p-3 mb-3 bg-surface-2 rounded-md text-left disabled:opacity-50 border border-accent-500/40"
          >
            <span className="w-7 h-7 rounded-full bg-accent-500/15 flex items-center justify-center">
              <span className="material-symbols-outlined text-base text-accent-500">cloud_upload</span>
            </span>
            <span className="flex-1">
              <span className="block text-sm font-medium">{committing ? 'Committing…' : 'Commit & push now'}</span>
              <span className="block text-[10px] text-text-muted">{activeGitProject.name}</span>
            </span>
          </button>
        )}

        <div className="space-y-2">
          {ROWS.map((row) => (
            <button
              key={row.label}
              type="button"
              onClick={() => navigate(row.to)}
              className="w-full flex items-center gap-3 p-3 bg-surface-2 rounded-md text-left"
            >
              <span className="w-7 h-7 rounded-full bg-surface-3 flex items-center justify-center">
                <span className="material-symbols-outlined text-base">{row.icon}</span>
              </span>
              <span className="flex-1 text-sm font-medium">{row.label}</span>
              {/* VS Code status badge on the Sessions row */}
              {row.to === '/settings/approval-behavior' && modeBEnabled !== null && (
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full mr-1 ${
                    modeBEnabled
                      ? 'bg-success/20 text-success'
                      : 'bg-surface-4 text-text-muted'
                  }`}
                >
                  {modeBEnabled ? 'VS Code: On' : 'VS Code: Off'}
                </span>
              )}
              <span className="material-symbols-outlined text-text-muted">chevron_right</span>
            </button>
          ))}
        </div>
        {!confirmingLogout ? (
          <button
            type="button"
            data-testid="logout-trigger"
            onClick={() => setConfirmingLogout(true)}
            className="w-full mt-4 py-3 rounded-md bg-surface-2 border border-border-default text-danger text-sm font-medium"
          >
            Disconnect &amp; sign out
          </button>
        ) : (
          <div
            data-testid="logout-confirm"
            className="mt-4 p-3 rounded-md border border-danger/40 bg-danger/5"
          >
            <p className="text-sm font-medium text-danger mb-1">Sign out of Claude Remote?</p>
            <p className="text-[11px] text-text-muted mb-3">
              This clears the device token, removes the push subscription, and wipes the local PIN. You'll re-pair from the Mac terminal to come back.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmingLogout(false)}
                disabled={signingOut}
                className="flex-1 py-2 rounded-md bg-surface-2 border border-border-default text-text-primary text-sm disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="logout-confirm-yes"
                onClick={handleLogout}
                disabled={signingOut}
                className="flex-1 py-2 rounded-md bg-danger text-white text-sm font-semibold disabled:opacity-50"
              >
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
