interface Props {
  onApprove: () => void;
  onDeny: () => void;
  sending?: boolean;
  approveLabel?: string;
  denyLabel?: string;
  approveDisabled?: boolean;
}

export function ApproveDenyButtonPair({
  onApprove,
  onDeny,
  sending,
  approveLabel = 'Approve',
  denyLabel = 'Deny',
  approveDisabled,
}: Props) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <button
        type="button"
        onClick={onDeny}
        disabled={sending}
        className="py-3.5 rounded-md bg-danger text-[color:var(--text-on-danger)] font-semibold text-sm disabled:opacity-50"
      >
        {sending ? 'Sending…' : denyLabel}
      </button>
      <button
        type="button"
        onClick={onApprove}
        disabled={sending || approveDisabled}
        className="py-3.5 rounded-md bg-success text-[color:var(--text-on-success)] font-semibold text-sm disabled:opacity-50"
      >
        {sending ? 'Sending…' : approveLabel}
      </button>
    </div>
  );
}
