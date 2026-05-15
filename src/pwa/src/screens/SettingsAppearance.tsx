import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { applyTheme, watchAutoTheme, type Theme } from '../lib/theme';

const TILES: { value: Theme; label: string; preview: string }[] = [
  { value: 'auto', label: 'Auto', preview: 'linear-gradient(135deg,#0e121a 50%,#f8f9fb 50%)' },
  { value: 'dark', label: 'Dark', preview: '#0e121a' },
  { value: 'light', label: 'Light', preview: '#f8f9fb' },
  { value: 'glass', label: 'Liquid Glass', preview: 'radial-gradient(at 20% 10%,#ff7e5f 0%,transparent 50%),radial-gradient(at 80% 20%,#6c5ce7 0%,transparent 55%),radial-gradient(at 30% 80%,#00cec9 0%,transparent 50%),linear-gradient(180deg,#0e121a,#1f2632)' },
];

export function SettingsAppearance() {
  const navigate = useNavigate();
  const [current, setCurrent] = useState<Theme>('auto');

  useEffect(() => {
    api.get<{ theme: Theme }>('/api/settings').then((cfg) => setCurrent(cfg.theme));
  }, []);

  const choose = async (theme: Theme) => {
    setCurrent(theme);
    applyTheme(theme);
    watchAutoTheme(theme === 'auto');
    await api.patch('/api/settings', { theme });
  };

  return (
    <div className="min-h-screen pb-[80px]">
      <header
        className="sticky top-0 z-20 flex items-center gap-2 px-3 py-2 bg-[var(--chrome-bg)] border-b border-border-subtle"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}
      >
        <button type="button" onClick={() => navigate('/settings')} className="p-1">
          <span className="material-symbols-outlined text-text-secondary">arrow_back_ios_new</span>
        </button>
        <span className="flex-1 text-sm font-semibold">Appearance</span>
      </header>
      <div className="p-4">
        <h2 className="text-sm font-semibold mb-2">Theme</h2>
        <p className="text-xs text-text-muted mb-3">Auto follows your OS preference. Liquid Glass uses iOS 26-style frosted surfaces.</p>
        <div className="grid grid-cols-2 gap-2">
          {TILES.map((tile) => (
            <button
              key={tile.value}
              type="button"
              onClick={() => choose(tile.value)}
              className={`rounded-lg p-2.5 text-center bg-surface-2 ${current === tile.value ? 'border-2 border-accent-500' : 'border border-border-default'}`}
            >
              <div
                className="h-10 rounded mb-2"
                style={{ background: tile.preview, border: tile.value === 'light' ? '1px solid #e7eaf0' : 'none' }}
              />
              <div className="text-xs font-semibold">{tile.label}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
