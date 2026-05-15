import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';

export function SettingsGitAuth() {
  const navigate = useNavigate();
  const [result, setResult] = useState<{ method: string; working: boolean; error?: string } | null>(null);
  const [testing, setTesting] = useState(false);

  const test = async () => {
    setTesting(true);
    try {
      const r = await api.get<{ method: string; working: boolean; error?: string }>('/api/settings/git-auth/test');
      setResult(r);
    } catch (err) {
      setResult({ method: 'unknown', working: false, error: (err as Error).message });
    } finally {
      setTesting(false);
    }
  };

  useEffect(() => {
    test();
  }, []);

  return (
    <div className="min-h-screen pb-[80px]">
      <header className="sticky top-0 z-20 flex items-center gap-2 px-3 py-2 bg-[var(--chrome-bg)] border-b border-border-subtle" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}>
        <button type="button" onClick={() => navigate('/settings')} className="p-1">
          <span className="material-symbols-outlined text-text-secondary">arrow_back_ios_new</span>
        </button>
        <span className="flex-1 text-sm font-semibold">Git Auth</span>
      </header>
      <div className="p-4 space-y-3">
        {!result ? (
          <p className="text-xs text-text-muted">Testing…</p>
        ) : (
          <div className="p-3 bg-surface-2 rounded-md">
            <div className="flex items-center gap-2 mb-2">
              <span className={`w-2.5 h-2.5 rounded-full ${result.working ? 'bg-success' : 'bg-danger'}`} />
              <span className="text-sm font-medium">{result.working ? 'Configured' : 'Not working'}</span>
            </div>
            <div className="text-xs text-text-muted">Method: {result.method}</div>
            {result.error && <p className="text-xs text-danger mt-2">{result.error}</p>}
          </div>
        )}
        <button onClick={test} disabled={testing} className="w-full py-2.5 rounded-md bg-surface-2 border border-border-default text-sm">
          {testing ? 'Testing…' : 'Test connection'}
        </button>
        <p className="text-xs text-text-muted">
          For SSH: run <span className="font-mono">ssh -T git@github.com</span> on your Mac.
          <br />
          For HTTPS/PAT: run <span className="font-mono">gh auth login</span> on your Mac.
        </p>
      </div>
    </div>
  );
}
