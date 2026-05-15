import type { Risk } from '../stores/approvals';

const ICON: Record<Risk, string> = {
  low: 'verified_user',
  medium: 'edit_note',
  high: 'warning',
};

const STYLES: Record<Risk, string> = {
  low: 'bg-success text-[color:var(--text-on-success)]',
  medium: 'bg-accent-500 text-[color:var(--text-on-accent)]',
  high: 'bg-danger text-[color:var(--text-on-danger)]',
};

export function RiskPill({ risk }: { risk: Risk }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ${STYLES[risk]}`}
    >
      <span className="material-symbols-outlined text-[11px]">{ICON[risk]}</span>
      {risk === 'low' ? 'Low risk' : risk === 'medium' ? 'Medium risk' : 'High risk'}
    </span>
  );
}
