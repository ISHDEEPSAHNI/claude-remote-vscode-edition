import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { StatusBar } from '../components/StatusBar';
import { api, ApiError } from '../lib/api';
import { useSessionStore } from '../stores/session';

interface Project {
  project_id: string;
  mode: 'git' | 'local';
  name: string;
  working_dir: string;
  last_opened_at: string;
}

type Modal = null | 'url' | 'create' | 'local';

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return 'now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

export function ProjectsScreen() {
  const navigate = useNavigate();
  const [recents, setRecents] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<Modal>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const setActiveProject = useSessionStore((s) => s.setActiveProject);

  const refresh = async () => {
    setLoading(true);
    try {
      const { projects } = await api.get<{ projects: Project[] }>('/api/projects/recent?limit=10');
      setRecents(projects);
    } catch (err) {
      console.error('Recents fetch failed:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const openProject = async (source: 'git_url' | 'local_path', value: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const result = await api.post<{ project: Project }>('/api/projects/open', { source, value });
      setActiveProject({ project_id: result.project.project_id, name: result.project.name, mode: result.project.mode });
      setModal(null);
      navigate('/chat');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Open failed');
    } finally {
      setSubmitting(false);
    }
  };

  const openModal = (m: Modal) => {
    setModal(m);
    setInput('');
    setError(null);
  };

  return (
    <div className="min-h-screen pb-[80px]">
      <StatusBar />
      <div className="p-4">
        <h1 className="text-xl font-semibold mb-3">Projects</h1>
        <div className="space-y-2">
          <button type="button" onClick={() => openModal('url')} className="w-full flex items-center gap-3 p-3 bg-surface-2 rounded-md text-left">
            <span className="w-7 h-7 rounded-full bg-surface-3 flex items-center justify-center">
              <span className="material-symbols-outlined text-base">link</span>
            </span>
            <span className="flex-1 text-sm font-medium">Open from URL</span>
            <span className="material-symbols-outlined text-text-muted">chevron_right</span>
          </button>
          <button type="button" onClick={() => openModal('create')} className="w-full flex items-center gap-3 p-3 bg-surface-2 rounded-md text-left">
            <span className="w-7 h-7 rounded-full bg-surface-3 flex items-center justify-center">
              <span className="material-symbols-outlined text-base">add_circle</span>
            </span>
            <span className="flex-1 text-sm font-medium">Create new repo</span>
            <span className="material-symbols-outlined text-text-muted">chevron_right</span>
          </button>
          <button type="button" onClick={() => openModal('local')} className="w-full flex items-center gap-3 p-3 bg-surface-2 rounded-md text-left">
            <span className="w-7 h-7 rounded-full bg-surface-3 flex items-center justify-center">
              <span className="material-symbols-outlined text-base">folder_open</span>
            </span>
            <span className="flex-1 text-sm font-medium">Open local folder</span>
            <span className="material-symbols-outlined text-text-muted">chevron_right</span>
          </button>
        </div>

        <h2 className="text-sm font-semibold text-text-muted mt-6 mb-2">Recent</h2>
        {loading ? (
          <p className="text-xs text-text-muted py-4 text-center">Loading…</p>
        ) : recents.length === 0 ? (
          <p className="text-xs text-text-muted py-4 text-center">No recent projects.</p>
        ) : (
          <div className="divide-y divide-border-subtle">
            {recents.map((p) => (
              <button
                key={p.project_id}
                type="button"
                onClick={() =>
                  openProject(
                    p.mode === 'git' ? 'git_url' : 'local_path',
                    p.mode === 'git' ? (p as Project & { git_url?: string }).git_url ?? p.working_dir : p.working_dir,
                  )
                }
                className="w-full flex items-center gap-3 py-2.5 text-left"
              >
                <span className="w-6 h-6 rounded bg-surface-3 flex items-center justify-center font-mono text-xs font-bold text-accent-500">
                  {p.mode === 'git' ? 'G' : 'L'}
                </span>
                <span className="flex-1 text-sm font-medium truncate">{p.name}</span>
                <span className="text-xs text-text-muted">{relativeTime(p.last_opened_at)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Bottom sheet modal */}
      {modal && (
        <div
          className="fixed inset-0 z-30 flex items-end"
          style={{ background: 'rgba(0,0,0,0.5)' }}
          onClick={() => !submitting && setModal(null)}
        >
          <div
            className="bg-surface-2 w-full rounded-t-xl p-4 pb-8"
            style={{ paddingBottom: 'max(32px, env(safe-area-inset-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-9 h-1 bg-text-muted rounded-full mx-auto mb-4" />
            <h3 className="font-semibold mb-3 text-text-primary">
              {modal === 'url' ? 'Open from URL' : modal === 'create' ? 'Create new repo' : 'Open local folder'}
            </h3>
            <input
              type="text"
              inputMode={modal === 'url' ? 'url' : 'text'}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={input}
              onChange={(e) => { setInput(e.target.value); setError(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
              placeholder={
                modal === 'url'
                  ? 'https://github.com/owner/repo'
                  : modal === 'create'
                    ? 'repo-name'
                    : '/Users/you/projects/myapp'
              }
              className="w-full bg-surface-1 border border-border-default rounded-lg px-3 py-3 text-sm font-mono mb-3 text-text-primary"
              autoFocus
            />
            {error && <p className="text-danger text-xs mb-3">{error}</p>}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setModal(null)}
                className="py-3 rounded-lg bg-surface-1 border border-border-default text-sm text-text-primary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || !input.trim()}
                onClick={handleSubmit}
                className="py-3 rounded-lg bg-accent-500 text-[color:var(--text-on-accent)] text-sm font-semibold disabled:opacity-50"
              >
                {submitting ? 'Opening…' : 'Open'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  async function handleSubmit() {
    if (!input.trim()) return;
    if (modal === 'url') {
      await openProject('git_url', input.trim());
    } else if (modal === 'create') {
      setSubmitting(true);
      setError(null);
      try {
        const result = await api.post<{ project: Project }>('/api/projects/create-repo', {
          name: input.trim(),
          visibility: 'private',
        });
        setActiveProject({ project_id: result.project.project_id, name: result.project.name, mode: result.project.mode });
        setModal(null);
        navigate('/chat');
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Create failed');
        setSubmitting(false);
      }
    } else if (modal === 'local') {
      await openProject('local_path', input.trim());
    }
  }
}
