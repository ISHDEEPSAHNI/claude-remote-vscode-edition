import { StatusBar } from '../components/StatusBar';
import { ToolCallLogItem } from '../components/ToolCallLogItem';
import { StopButton } from '../components/StopButton';
import { useToolLogStore } from '../stores/tool-log';
import { useSessionStore } from '../stores/session';

export function OutputFeedScreen() {
  const rows = useToolLogStore((s) => s.rows);
  const sessions = useSessionStore((s) => s.sessions);
  const hasActive = Array.from(sessions.values()).some((s) => s.status !== 'idle');

  // Group by session for visual demux
  const bySession = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = bySession.get(row.session_id) ?? [];
    list.push(row);
    bySession.set(row.session_id, list);
  }
  const groups = Array.from(bySession.entries());

  return (
    <div className="min-h-screen pb-[80px] flex flex-col">
      <StatusBar />
      <div className="flex-1 overflow-y-auto p-3">
        <h2 className="text-sm font-semibold mb-2">
          Tool calls <span className="text-text-muted text-xs">({rows.length})</span>
        </h2>
        {rows.length === 0 ? (
          <p className="text-xs text-text-muted text-center py-6">
            No tool calls yet. Claude works directly until it needs your approval.
          </p>
        ) : (
          groups.map(([sid, group]) => {
            const session = sessions.get(sid);
            const source = session?.source ?? group[0]?.source ?? 'phone';
            return (
              <div key={sid}>
                <div className="flex items-center gap-1.5 py-1 mb-1 font-mono text-[9px] text-text-muted uppercase tracking-wider border-b border-border-subtle">
                  <span
                    className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                      source === 'vscode'
                        ? 'bg-info text-white'
                        : 'bg-accent-500 text-[color:var(--text-on-accent)]'
                    }`}
                  >
                    {source === 'vscode' ? 'B · vscode' : 'A · phone'}
                  </span>
                  <span>session {sid.slice(0, 8)}…</span>
                </div>
                {group.map((row) => (
                  <ToolCallLogItem key={row.tool_use_id} row={row} />
                ))}
              </div>
            );
          })
        )}
      </div>

      {hasActive && (
        <div className="px-4 py-2 flex justify-center border-t border-border-subtle">
          <StopButton />
        </div>
      )}
    </div>
  );
}
