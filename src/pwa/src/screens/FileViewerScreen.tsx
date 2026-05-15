import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useToastsStore } from '../stores/toasts';

interface FileContent {
  content: string;
  encoding: string;
  size: number;
  mime: string;
}

export function FileViewerScreen() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const filePath = params.get('path') ?? '';
  const [data, setData] = useState<FileContent | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const pushToast = useToastsStore((s) => s.push);

  useEffect(() => {
    if (!filePath) return;
    api
      .get<FileContent>(`/api/files/content?path=${encodeURIComponent(filePath)}`)
      .then((d) => { setData(d); setDraft(d.content); })
      .catch((err) => {
        if (err instanceof ApiError) setError({ code: err.code, message: err.message });
        else setError({ code: 'UNKNOWN', message: 'Failed to load file' });
      });
  }, [filePath]);

  const handleCopy = async () => {
    if (!data) return;
    await navigator.clipboard.writeText(data.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCopyPath = async () => {
    await navigator.clipboard.writeText(filePath);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.post<{ ok: true; size: number; modified_at: string }>('/api/files/content', {
        path: filePath, content: draft,
      });
      setData((prev) => prev ? { ...prev, content: draft, size: new Blob([draft]).size } : prev);
      setEditing(false);
      pushToast('success', `Saved ${filePath.split('/').pop()}`);
    } catch (err) {
      pushToast('danger', 'Save failed', err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    if (!data) return;
    setDraft(data.content);
    setEditing(false);
  };

  const filename = filePath.split('/').pop() ?? filePath;
  const dirty = data ? draft !== data.content : false;

  return (
    <div className="min-h-screen flex flex-col">
      <header
        className="sticky top-0 z-20 flex items-center gap-2 px-3 py-2 bg-[var(--chrome-bg)] border-b border-border-subtle"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}
      >
        <button type="button" onClick={() => navigate('/files')} className="p-1">
          <span className="material-symbols-outlined text-text-secondary">arrow_back_ios_new</span>
        </button>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold truncate">
            {filename}{editing && dirty && <span className="ml-1.5 text-accent-500" data-testid="dirty-marker">•</span>}
          </div>
          {data && <div className="text-[10px] text-text-muted">{data.size}b · {data.mime}{editing ? ' · editing' : ''}</div>}
        </div>
        {data && !editing && (
          <button
            type="button"
            data-testid="enter-edit-mode"
            onClick={() => setEditing(true)}
            className="px-2.5 py-1 rounded-md bg-surface-2 border border-border-default text-[11px] flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-sm">edit</span> Edit
          </button>
        )}
      </header>

      <div className="flex-1 overflow-y-auto p-3 font-mono text-[11px] leading-relaxed">
        {error ? (
          <div className="text-center py-10 text-text-muted">
            {error.code === 'FILE_TOO_LARGE' && (
              <>
                File too large to preview ({(data?.size ?? 0) / 1024}K).
                <br />
                <button onClick={handleCopyPath} className="text-accent-500 mt-3 underline">
                  Copy path
                </button>
              </>
            )}
            {error.code === 'BINARY_FILE' && (
              <>
                Binary file — preview unavailable.
                <br />
                <button onClick={handleCopyPath} className="text-accent-500 mt-3 underline">
                  Copy path
                </button>
              </>
            )}
            {error.code !== 'FILE_TOO_LARGE' && error.code !== 'BINARY_FILE' && error.message}
          </div>
        ) : !data ? (
          <p className="text-xs text-text-muted text-center py-6">Loading…</p>
        ) : editing ? (
          <textarea
            data-testid="file-editor-textarea"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            className="w-full h-[60vh] bg-surface-2 border border-border-default rounded-md p-2 text-text-primary resize-none focus:outline-none focus:border-accent-500"
          />
        ) : data.content.length === 0 ? (
          <p className="text-text-muted text-center py-10">(empty file)</p>
        ) : (
          <pre className="whitespace-pre-wrap break-words text-text-primary">{data.content}</pre>
        )}
      </div>

      {data && (
        <div className="grid grid-cols-2 gap-1.5 p-2 border-t border-border-subtle">
          {editing ? (
            <>
              <button
                type="button"
                onClick={handleDiscard}
                className="py-2 rounded-md bg-surface-2 border border-border-default text-xs"
              >
                Discard
              </button>
              <button
                type="button"
                data-testid="save-file"
                onClick={handleSave}
                disabled={saving || !dirty}
                className="py-2 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] text-xs font-semibold disabled:opacity-40"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </>
          ) : (
            <>
              <button onClick={handleCopy} className="py-2 rounded-md bg-surface-2 border border-border-default text-xs flex items-center justify-center gap-1">
                <span className="material-symbols-outlined text-sm">content_copy</span>
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <button onClick={handleCopyPath} className="py-2 rounded-md bg-surface-2 border border-border-default text-xs flex items-center justify-center gap-1">
                <span className="material-symbols-outlined text-sm">folder_open</span>
                Copy path
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
