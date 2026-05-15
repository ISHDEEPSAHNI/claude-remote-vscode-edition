import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { StatusBar } from '../components/StatusBar';
import { api } from '../lib/api';
import { useSessionStore } from '../stores/session';

interface FileEntry {
  name: string;
  type: 'file' | 'directory';
  size: number;
  modified_at: string;
}

export function FileBrowserScreen() {
  const navigate = useNavigate();
  const [path, setPath] = useState('.');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.get<{ entries: FileEntry[] }>(
        `/api/files/tree?path=${encodeURIComponent(path)}${showHidden ? '&show_hidden=1' : ''}`,
      );
      setEntries(result.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, [path, showHidden]);

  // Re-mount the tree whenever the active project changes — paths from the
  // previous project don't exist in the new one, so jump back to root.
  const activeProjectId = useSessionStore((s) => s.activeProject?.project_id ?? null);
  useEffect(() => {
    setPath('.');
  }, [activeProjectId]);

  const handleEntry = (entry: FileEntry) => {
    if (entry.type === 'directory') {
      const next = path === '.' ? entry.name : `${path}/${entry.name}`;
      setPath(next);
    } else {
      const fullPath = path === '.' ? entry.name : `${path}/${entry.name}`;
      navigate(`/files/view?path=${encodeURIComponent(fullPath)}`);
    }
  };

  const goUp = () => {
    if (path === '.') return;
    const parts = path.split('/').filter(Boolean);
    parts.pop();
    setPath(parts.length === 0 ? '.' : parts.join('/'));
  };

  return (
    <div className="min-h-screen pb-[80px]">
      <StatusBar />
      <div className="px-3 pt-2 pb-3">
        <h1 className="text-lg font-semibold">Files</h1>
        <div className="flex items-center gap-2 mt-1">
          {path !== '.' && (
            <button type="button" onClick={goUp} className="text-text-muted">
              <span className="material-symbols-outlined text-base">arrow_back_ios_new</span>
            </button>
          )}
          <span className="text-xs font-mono text-text-muted truncate flex-1">{path === '.' ? '/' : `/${path}`}</span>
          <button type="button" onClick={() => setShowHidden((v) => !v)} className="text-text-muted text-[10px] px-2 py-1 rounded bg-surface-2">
            {showHidden ? 'Hide ignored' : 'Show ignored'}
          </button>
        </div>
      </div>
      {loading ? (
        <p className="text-xs text-text-muted text-center py-6">Loading…</p>
      ) : error ? (
        <p className="text-xs text-danger text-center py-6">{error}</p>
      ) : entries.length === 0 ? (
        <p className="text-xs text-text-muted text-center py-6">Empty folder.</p>
      ) : (
        <div>
          {entries.map((e) => (
            <button
              key={e.name}
              type="button"
              onClick={() => handleEntry(e)}
              className="w-full flex items-center gap-2 py-2.5 px-3 border-b border-border-subtle text-left text-sm"
            >
              <span className="material-symbols-outlined text-base text-text-muted">
                {e.type === 'directory' ? 'folder' : 'description'}
              </span>
              <span className="flex-1 truncate">{e.name}</span>
              {e.type === 'directory' ? (
                <span className="material-symbols-outlined text-text-muted text-base">chevron_right</span>
              ) : (
                <span className="text-[10px] text-text-muted font-mono">{(e.size / 1024).toFixed(1)}K</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
