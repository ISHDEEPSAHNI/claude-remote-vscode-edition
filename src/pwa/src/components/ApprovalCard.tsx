import { useState, useEffect, useMemo } from 'react';
import type { PendingApproval } from '../stores/approvals';
import { RiskPill } from './RiskPill';
import { ApproveDenyButtonPair } from './ApproveDenyButtonPair';

const TOOL_ICONS: Record<string, string> = {
  Bash: 'terminal',
  Read: 'description',
  Edit: 'edit',
  Write: 'edit',
  MultiEdit: 'edit',
  Glob: 'folder_open',
  Grep: 'search',
  Task: 'task_alt',
  AskUserQuestion: 'help',
};

interface Props {
  approval: PendingApproval;
  onApprove: (reason?: string) => void;
  onDeny: (reason?: string) => void;
}

export interface ParsedOption {
  label: string;
  description?: string;
}
export interface ParsedQuestion {
  question: string;
  options: ParsedOption[];
  multiSelect: boolean;
}

/** Parse the AskUserQuestion tool's input into a renderable shape. Returns
 * null if the input doesn't conform — caller falls back to the standard
 * Approve/Deny popup in that case. */
export function parseAskUserQuestion(input: Record<string, unknown>): ParsedQuestion | null {
  const questions = input.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const q = questions[0] as Record<string, unknown>;
  const optionsRaw = Array.isArray(q.options) ? q.options : [];
  const options: ParsedOption[] = optionsRaw.map((o) => {
    const obj = o as Record<string, unknown>;
    return {
      label: typeof obj.label === 'string' ? obj.label : String(obj.label ?? ''),
      description: typeof obj.description === 'string' ? obj.description : undefined,
    };
  }).filter((o) => o.label);
  if (options.length === 0) return null;
  return {
    question: typeof q.question === 'string' ? q.question : '',
    options,
    multiSelect: Boolean(q.multiSelect),
  };
}

/** Build the `permissionDecisionReason` string sent to Claude.
 *
 * - Standard approval: just returns the user's free-text note (or undefined).
 * - AskUserQuestion: encodes the selected option labels and (if present) the
 *   user's note as "Selected: A + B — Note: ...". Claude reads that text as
 *   the answer to its question. */
export function buildAnswerReason(
  hasQuestion: boolean,
  picks: string[],
  reason: string,
): string | undefined {
  const trimmed = reason.trim();
  if (!hasQuestion) return trimmed || undefined;
  if (picks.length === 0 && !trimmed) return undefined;
  const parts: string[] = [];
  if (picks.length > 0) parts.push(`Selected: ${picks.join(' + ')}`);
  if (trimmed) parts.push(`Note: ${trimmed}`);
  return parts.join(' — ');
}

export function ApprovalCard({ approval, onApprove, onDeny }: Props) {
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [timeLeftPct, setTimeLeftPct] = useState(100);
  const [timeLeftSec, setTimeLeftSec] = useState<number>(() =>
    Math.max(0, Math.floor((new Date(approval.expires_at).getTime() - Date.now()) / 1000)),
  );
  const [picks, setPicks] = useState<Set<string>>(new Set());

  const question = useMemo(
    () => (approval.tool_name === 'AskUserQuestion' ? parseAskUserQuestion(approval.tool_input) : null),
    [approval.tool_name, approval.tool_input],
  );

  useEffect(() => {
    const expires = new Date(approval.expires_at).getTime();
    const initialRemaining = Math.max(0, expires - Date.now());
    if (initialRemaining <= 0) return;
    const total = initialRemaining;
    const startedAt = Date.now();
    const tick = () => {
      const remaining = Math.max(0, expires - Date.now());
      setTimeLeftSec(Math.floor(remaining / 1000));
      const elapsedTotal = Math.min(total, Date.now() - startedAt);
      setTimeLeftPct(((total - elapsedTotal) / total) * 100);
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [approval.expires_at]);

  const isUrgent = timeLeftSec > 0 && timeLeftSec < 60;
  const mm = Math.floor(timeLeftSec / 60);
  const ss = timeLeftSec % 60;
  const countdownText = `${mm}:${ss.toString().padStart(2, '0')} left`;

  const toolIcon = TOOL_ICONS[approval.tool_name] ?? 'code';
  const paramText =
    typeof approval.tool_input.command === 'string'
      ? approval.tool_input.command
      : typeof approval.tool_input.file_path === 'string'
        ? approval.tool_input.file_path
        : JSON.stringify(approval.tool_input, null, 2);

  const togglePick = (label: string) => {
    if (!question) return;
    setPicks((prev) => {
      const next = new Set(prev);
      if (question.multiSelect) {
        if (next.has(label)) next.delete(label);
        else next.add(label);
      } else {
        next.clear();
        next.add(label);
      }
      return next;
    });
  };

  const finalReason = buildAnswerReason(Boolean(question), Array.from(picks), reason);
  const canSubmitAnswer = !question || picks.size > 0 || reason.trim().length > 0;

  return (
    <div
      className="rounded-lg border-2 flex flex-col"
      style={{
        background: 'var(--approval-bg)',
        borderColor: 'var(--approval-border)',
        boxShadow: 'var(--approval-shadow)',
        // Cap the card height so the body scrolls and the footer stays sticky
        // on small phones (especially when the question is long or has many options).
        maxHeight: 'calc(100vh - 32px)',
      }}
    >
      {/* Scrollable body */}
      <div className="overflow-y-auto p-4 flex-1 min-h-0">
        {/* Timer bar + numeric countdown */}
        <div className="flex items-center gap-2 mb-3">
          <div className="h-1 flex-1 bg-surface-4 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-1000 linear ${isUrgent ? 'bg-danger' : 'bg-accent-500'}`}
              style={{ width: `${timeLeftPct}%` }}
            />
          </div>
          <span
            data-testid="approval-countdown"
            className={`text-[10px] font-mono tabular-nums ${isUrgent ? 'text-danger' : 'text-text-muted'}`}
          >
            {countdownText}
          </span>
        </div>

        {/* Risk + source */}
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <RiskPill risk={approval.risk} />
          {approval.source === 'vscode' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-semibold uppercase tracking-wider bg-info text-white">
              <span className="material-symbols-outlined text-[11px]">code</span>
              from VS Code
            </span>
          )}
        </div>

        {/* Tool name */}
        <h2 className="flex items-center gap-2 text-2xl font-semibold mb-3">
          <span className="material-symbols-outlined text-[28px]">{toolIcon}</span>
          {approval.tool_name}
        </h2>

        {question ? (
          <QuestionBody
            question={question}
            picks={picks}
            onToggle={togglePick}
            reason={reason}
            onReasonChange={setReason}
          />
        ) : (
          <StandardBody
            paramText={paramText}
            risk={approval.risk}
            reason={reason}
            onReasonChange={setReason}
          />
        )}
      </div>

      {/* Sticky footer with the action buttons */}
      <div
        className="p-4 border-t flex flex-col gap-2"
        style={{
          borderColor: 'var(--approval-border)',
          background: 'var(--approval-bg)',
        }}
      >
        {question && !canSubmitAnswer && (
          <p className="text-[10px] text-text-muted text-center -mb-1">
            Pick an option or type a note before answering.
          </p>
        )}
        <ApproveDenyButtonPair
          sending={sending}
          approveLabel={question ? 'Answer' : undefined}
          denyLabel={question ? 'Skip' : undefined}
          approveDisabled={Boolean(question) && !canSubmitAnswer}
          onApprove={() => {
            if (question && !canSubmitAnswer) return;
            setSending(true);
            onApprove(finalReason);
          }}
          onDeny={() => {
            setSending(true);
            onDeny(finalReason);
          }}
        />
      </div>
    </div>
  );
}

function StandardBody({
  paramText,
  risk,
  reason,
  onReasonChange,
}: {
  paramText: string;
  risk: 'low' | 'medium' | 'high';
  reason: string;
  onReasonChange: (v: string) => void;
}) {
  return (
    <>
      <div
        className={`rounded-md p-2.5 mb-3 font-mono text-xs overflow-x-auto whitespace-pre-wrap break-words ${
          risk === 'high'
            ? 'bg-danger/10 border border-danger/20'
            : risk === 'medium'
              ? 'bg-accent-500/10 border border-accent-500/20'
              : 'bg-success/10 border border-success/20'
        }`}
      >
        {paramText}
      </div>
      <textarea
        value={reason}
        onChange={(e) => onReasonChange(e.target.value)}
        placeholder="Optional note to Claude (works for both Approve and Deny)…"
        rows={2}
        className="w-full bg-surface-2 border border-border-default rounded-md px-3 py-2 text-xs placeholder:text-text-muted resize-none"
      />
    </>
  );
}

function QuestionBody({
  question,
  picks,
  onToggle,
  reason,
  onReasonChange,
}: {
  question: ParsedQuestion;
  picks: Set<string>;
  onToggle: (label: string) => void;
  reason: string;
  onReasonChange: (v: string) => void;
}) {
  return (
    <>
      <p className="text-sm leading-snug mb-3 text-text-primary">{question.question}</p>
      <div className="space-y-2 mb-3" role="radiogroup">
        {question.options.map((opt) => {
          const selected = picks.has(opt.label);
          return (
            <button
              type="button"
              key={opt.label}
              onClick={() => onToggle(opt.label)}
              data-testid={`question-option-${opt.label}`}
              className={`w-full text-left rounded-md border px-3 py-2 transition-colors ${
                selected
                  ? 'bg-accent-500/15 border-accent-500'
                  : 'bg-surface-2 border-border-default'
              }`}
            >
              <div className="flex items-start gap-2">
                <span
                  className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center ${
                    question.multiSelect ? 'rounded-sm' : 'rounded-full'
                  } border ${selected ? 'bg-accent-500 border-accent-500' : 'border-border-default'}`}
                >
                  {selected && (
                    <span className="material-symbols-outlined text-[12px] text-[color:var(--text-on-accent)]">
                      {question.multiSelect ? 'check' : 'circle'}
                    </span>
                  )}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium">{opt.label}</div>
                  {opt.description && (
                    <div className="text-[10px] text-text-muted mt-0.5">{opt.description}</div>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
      <textarea
        value={reason}
        onChange={(e) => onReasonChange(e.target.value)}
        placeholder="Other / add a note in your own words…"
        rows={2}
        className="w-full bg-surface-2 border border-border-default rounded-md px-3 py-2 text-xs placeholder:text-text-muted resize-none"
      />
    </>
  );
}
