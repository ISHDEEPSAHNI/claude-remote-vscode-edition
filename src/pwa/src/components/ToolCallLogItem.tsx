import { useState } from 'react';
import type { ToolCallRow } from '../stores/tool-log';

const TOOL_ICONS: Record<string, string> = {
  Bash: 'terminal',
  Read: 'description',
  Edit: 'edit',
  Write: 'edit',
  MultiEdit: 'edit',
  Glob: 'folder_open',
  Grep: 'search',
  Task: 'task_alt',
};

const STATUS_VISUAL = {
  pending: { icon: 'progress_activity', cls: 'text-accent-500' },
  approved: { icon: 'check_circle', cls: 'text-success' },
  denied: { icon: 'cancel', cls: 'text-danger' },
  complete: { icon: 'check_circle', cls: 'text-success' },
  failed: { icon: 'cancel', cls: 'text-danger' },
} as const;

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return d.toTimeString().slice(0, 8);
}

function summarize(toolName: string, input: Record<string, unknown>): string {
  if (toolName === 'Bash' && typeof input.command === 'string') return input.command;
  if ((toolName === 'Edit' || toolName === 'Write' || toolName === 'MultiEdit') && typeof input.file_path === 'string') return input.file_path;
  if (toolName === 'Read' && typeof input.file_path === 'string') return input.file_path;
  if (toolName === 'Glob' && typeof input.pattern === 'string') return input.pattern;
  if (toolName === 'Grep' && typeof input.pattern === 'string') return input.pattern;
  return JSON.stringify(input).slice(0, 80);
}

export function ToolCallLogItem({ row }: { row: ToolCallRow }) {
  const [expanded, setExpanded] = useState(false);
  const visual = STATUS_VISUAL[row.status];
  const toolIcon = TOOL_ICONS[row.tool_name] ?? 'code';
  const summary = summarize(row.tool_name, row.tool_input);

  return (
    <button
      type="button"
      onClick={() => setExpanded((v) => !v)}
      className="w-full text-left py-1.5 px-2 border-b border-border-subtle font-mono text-[11px] hover:bg-surface-2"
    >
      <div className="grid grid-cols-[60px_18px_1fr_18px] gap-1.5 items-center">
        <span className="text-text-muted">{fmtTime(row.timestamp)}</span>
        <span className={`material-symbols-outlined text-[14px] text-text-muted`}>{toolIcon}</span>
        <span className="truncate text-text-primary">{summary}</span>
        <span className={`material-symbols-outlined text-[14px] ${visual.cls}`}>{visual.icon}</span>
      </div>
      {expanded && (
        <div className="mt-1.5 pl-[78px] text-text-secondary">
          <div>tool: {row.tool_name}</div>
          {row.source !== 'phone' && <div>source: {row.source}</div>}
          {row.result_summary && <div className="mt-1 pt-1 border-t border-border-subtle">{row.result_summary}</div>}
        </div>
      )}
    </button>
  );
}
