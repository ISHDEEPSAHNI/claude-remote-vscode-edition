import { useSessionStore } from '../stores/session';
import { useApprovalsStore } from '../stores/approvals';

export function StatusBar() {
  const { activeProject, sessions, connectionStatus } = useSessionStore();
  const pendingCount = useApprovalsStore((s) => s.count());

  // Determine aggregate status: any awaiting > any running > any thinking > idle
  let aggregate: 'idle' | 'thinking' | 'awaiting_approval' | 'running_tool' = 'idle';
  for (const s of sessions.values()) {
    if (s.status === 'awaiting_approval') aggregate = 'awaiting_approval';
    else if (s.status === 'running_tool' && aggregate !== 'awaiting_approval') aggregate = 'running_tool';
    else if (s.status === 'thinking' && aggregate === 'idle') aggregate = 'thinking';
  }

  const dotClass =
    connectionStatus !== 'connected'
      ? 'disconnected'
      : aggregate === 'awaiting_approval'
        ? 'awaiting'
        : aggregate === 'running_tool'
          ? 'running'
          : aggregate === 'thinking'
            ? 'thinking'
            : 'idle';

  return (
    <header
      className="sticky top-0 z-20 flex items-center gap-2 px-3 py-2 bg-[var(--chrome-bg)] border-b border-border-subtle"
      style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}
    >
      <span className="material-symbols-outlined text-text-muted text-base">folder</span>
      <span className="flex-1 text-sm font-semibold truncate">
        {activeProject?.name ?? 'No project'}
      </span>
      {activeProject && (
        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-2 text-text-muted">
          {activeProject.mode === 'git' ? 'G' : 'L'}
        </span>
      )}
      <span className={`status-dot ${dotClass}`} />
      {pendingCount > 0 && (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-accent-500 text-[color:var(--text-on-accent)]">
          {pendingCount}
        </span>
      )}
    </header>
  );
}
