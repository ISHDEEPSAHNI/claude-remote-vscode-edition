import { useParams, useNavigate } from 'react-router-dom';
import { ApprovalCard } from '../components/ApprovalCard';
import { useApprovalsStore } from '../stores/approvals';
import { sendApprovalResponse } from '../lib/ws-client';

export function ApprovalScreen() {
  const { toolUseId } = useParams<{ toolUseId: string }>();
  const navigate = useNavigate();
  const approval = useApprovalsStore((s) => (toolUseId ? s.get(toolUseId) : undefined));

  if (!approval) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen p-6 text-center">
        <span className="material-symbols-outlined text-[48px] text-text-muted mb-3">task_alt</span>
        <h1 className="text-lg font-semibold mb-2">Approval resolved</h1>
        <p className="text-sm text-text-secondary mb-6">This request was already answered.</p>
        <button
          type="button"
          onClick={() => navigate('/chat')}
          className="px-5 py-2 rounded-md bg-accent-500 text-[color:var(--text-on-accent)] font-semibold text-sm"
        >
          Back to Chat
        </button>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.4)' }}
    >
      <div className="w-full max-w-md">
        <ApprovalCard
          approval={approval}
          onApprove={(reason) => {
            sendApprovalResponse(approval.tool_use_id, 'allow', reason);
            navigate('/chat');
          }}
          onDeny={(reason) => {
            sendApprovalResponse(approval.tool_use_id, 'deny', reason);
            navigate('/chat');
          }}
        />
      </div>
    </div>
  );
}
