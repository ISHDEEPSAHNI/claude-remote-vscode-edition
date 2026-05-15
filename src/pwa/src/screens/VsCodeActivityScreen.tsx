import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVsCodeSessionsStore, type VsCodeSession } from '../stores/vscode-sessions';

function relativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s ago`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`;
  return `${Math.floor(ms / 3_600_000)}h ago`;
}

export function VsCodeActivityScreen() {
  const navigate = useNavigate();
  const sessions = useVsCodeSessionsStore((s) => s.sessions);
  const removeSession = useVsCodeSessionsStore((s) => s.removeSession);
  const clearAll = useVsCodeSessionsStore((s) => s.clear);
  const list = Object.values(sessions).sort((a, b) =>
    (b.ended_at ? 0 : 1) - (a.ended_at ? 0 : 1) ||
    b.started_at.localeCompare(a.started_at),
  );
  const [expanded, setExpanded] = useState<string | null>(list[0]?.session_id ?? null);

  // Auto-expand the most recent session as it arrives so the user can see
  // tokens streaming in without manually tapping.
  useEffect(() => {
    if (!expanded && list[0]) setExpanded(list[0].session_id);
  }, [list[0]?.session_id, expanded]);

  return (
    <div className="min-h-screen pb-[80px]">
      <header
        className="sticky top-0 z-20 flex items-center gap-2 px-3 py-2 bg-[var(--chrome-bg)] border-b border-border-subtle"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}
      >
        <button type="button" onClick={() => navigate('/settings')} className="p-1">
          <span className="material-symbols-outlined text-text-secondary">arrow_back_ios_new</span>
        </button>
        <span className="flex-1 text-sm font-semibold">VS Code Activity</span>
        {list.length > 0 && (
          <button
            type="button"
            data-testid="vscode-clear-all"
            onClick={clearAll}
            className="text-[11px] text-text-muted px-2 py-1 rounded bg-surface-2"
          >
            Clear all
          </button>
        )}
      </header>

      <div className="p-3">
        {list.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="space-y-3">
            {list.map((s) => (
              <SessionCard
                key={s.session_id}
                session={s}
                expanded={expanded === s.session_id}
                onToggle={() => setExpanded(expanded === s.session_id ? null : s.session_id)}
                onRemove={() => removeSession(s.session_id)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="text-center py-16 text-text-muted">
      <span className="material-symbols-outlined text-[44px] mb-3 block">code_off</span>
      <p className="text-sm font-medium text-text-secondary">No VS Code activity</p>
      <p className="text-[11px] mt-1 max-w-[260px] mx-auto">
        Enable Mode B in Settings → Sessions &amp; VS Code. Any claude session running on your Mac (including from VS Code) will appear here in real time.
      </p>
    </div>
  );
}

interface CardProps {
  session: VsCodeSession;
  expanded: boolean;
  onToggle: () => void;
  onRemove: () => void;
}

function SessionCard({ session, expanded, onToggle, onRemove }: CardProps) {
  const ended = Boolean(session.ended_at);
  const streamRef = useRef<HTMLDivElement | null>(null);
  // Always snap to the latest message when new ones arrive or when the card
  // is expanded. The user explicitly wanted no smart-stay-if-scrolled-up
  // behavior here — this is a passive monitor, not a chat to read backward in.
  useEffect(() => {
    if (!expanded) return;
    const el = streamRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [expanded, session.messages.length]);
  return (
    <div
      data-testid={`vscode-session-${session.session_id}`}
      className={`rounded-lg overflow-hidden border ${ended ? 'border-border-subtle opacity-70' : 'border-border-default'} bg-surface-2`}
    >
      <button
        type="button"
        onClick={onToggle}
        data-testid={`vscode-session-toggle-${session.session_id}`}
        className="w-full flex items-center gap-2 p-3 text-left"
      >
        <div className={`w-2 h-2 rounded-full ${ended ? 'bg-text-muted' : 'bg-success'}`} style={ended ? {} : { boxShadow: '0 0 8px var(--success)' }} />
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[12px] text-text-secondary">code</span>
            {ended ? 'Ended' : 'Live'} · {session.cwd.split('/').slice(-2).join('/')}
          </div>
          <div className="text-[10px] text-text-muted font-mono mt-0.5 truncate">
            {session.session_id.slice(0, 12)}… · {relativeTime(session.started_at)}
            {session.first_tool && <> · first tool: <span className="text-text-secondary">{session.first_tool}</span></>}
          </div>
        </div>
        <span className={`material-symbols-outlined text-text-muted text-base transition-transform ${expanded ? 'rotate-180' : ''}`}>
          expand_more
        </span>
      </button>
      {expanded && (
        <div
          ref={streamRef}
          className="border-t border-border-subtle p-3 space-y-1.5 max-h-[60vh] overflow-y-auto"
          data-testid={`vscode-session-stream-${session.session_id}`}
        >
          {session.messages.length === 0 ? (
            <p className="text-[11px] text-text-muted italic text-center py-3">No tokens yet…</p>
          ) : (
            session.messages.map((m) => <StreamRow key={m.id} m={m} />)
          )}
          <button
            type="button"
            onClick={onRemove}
            className="w-full mt-2 text-[10px] text-text-muted py-1.5 rounded bg-surface-3"
          >
            Dismiss session
          </button>
        </div>
      )}
    </div>
  );
}

function StreamRow({ m }: { m: import('../stores/vscode-sessions').VsCodeStreamMessage }) {
  if (m.kind === 'assistant') {
    return (
      <div className="text-[11px] leading-relaxed text-text-primary whitespace-pre-wrap break-words">
        {m.text || <span className="text-text-muted italic">(streaming…)</span>}
      </div>
    );
  }
  if (m.kind === 'tool_use') {
    return (
      <div className="bg-accent-500/5 border border-accent-500/30 rounded p-1.5">
        <div className="text-[10px] font-semibold text-accent-500 flex items-center gap-1">
          <span className="material-symbols-outlined text-[12px]">build</span>
          {m.tool_name}
        </div>
        <div className="text-[10px] font-mono text-text-secondary mt-0.5 truncate">{m.text}</div>
      </div>
    );
  }
  // tool_result
  return (
    <div className="bg-surface-3 rounded p-1.5">
      <div className="text-[10px] font-semibold text-text-muted flex items-center gap-1">
        <span className="material-symbols-outlined text-[12px]">arrow_back</span>result
      </div>
      <div className="text-[10px] font-mono text-text-secondary mt-0.5 truncate">{m.text}</div>
    </div>
  );
}
