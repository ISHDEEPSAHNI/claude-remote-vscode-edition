/**
 * In-memory pending-approvals registry.
 * Specs: api-data-spec.md §4 (state machine)
 */
import { EventEmitter } from 'node:events';
import type { HookDecision, HookPayload, PendingApproval } from '../types.js';
import { classifyRisk } from './risk.js';
import { logger } from '../logger.js';

export interface PendingApprovalEvents {
  registered: (a: PendingApproval) => void;
  resolved: (a: PendingApproval, decision: HookDecision) => void;
}

class PendingApprovalRegistry extends EventEmitter {
  private map = new Map<string, PendingApproval>();
  private timers = new Map<string, NodeJS.Timeout>();

  size(): number {
    return this.map.size;
  }

  list(): PendingApproval[] {
    return Array.from(this.map.values());
  }

  get(toolUseId: string): PendingApproval | undefined {
    return this.map.get(toolUseId);
  }

  register(
    payload: HookPayload,
    source: PendingApproval['source'],
    approvalTimeoutSeconds: number,
    resolver: (decision: HookDecision) => void,
  ): PendingApproval {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + approvalTimeoutSeconds * 1000);
    const approval: PendingApproval = {
      tool_use_id: payload.tool_use_id,
      session_id: payload.session_id,
      source,
      tool_name: payload.tool_name,
      tool_input: payload.tool_input,
      cwd: payload.cwd,
      risk: classifyRisk(payload.tool_name, payload.tool_input),
      created_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
      status: 'pending',
      resolved_at: null,
      decision_reason: null,
      push_sent: false,
      push_sent_at: null,
      hookResponseResolver: resolver,
    };

    if (this.map.has(payload.tool_use_id)) {
      logger.warn({ tool_use_id: payload.tool_use_id }, 'duplicate hook invocation rejected');
      resolver({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: 'Duplicate hook invocation (server already tracking this tool_use_id)',
        },
      });
      throw new Error('DUPLICATE_HOOK_INVOCATION');
    }

    this.map.set(payload.tool_use_id, approval);

    // Set the expiry timer
    if (approvalTimeoutSeconds > 0) {
      const t = setTimeout(() => this.expire(payload.tool_use_id), approvalTimeoutSeconds * 1000);
      this.timers.set(payload.tool_use_id, t);
    }

    this.emit('registered', approval);
    return approval;
  }

  resolve(
    toolUseId: string,
    decision: 'allow' | 'deny',
    reason: string,
    resolver: 'user' | 'timeout' | 'another_device' | 'cli_exited',
  ): PendingApproval | null {
    const approval = this.map.get(toolUseId);
    if (!approval) return null;
    if (approval.status !== 'pending') {
      logger.warn(
        { tool_use_id: toolUseId, current_status: approval.status },
        'resolve called on non-pending approval — ignored',
      );
      return null;
    }
    approval.status = decision === 'allow' ? 'approved' : 'denied';
    approval.resolved_at = new Date().toISOString();
    approval.decision_reason = reason;

    // Cancel timer
    const t = this.timers.get(toolUseId);
    if (t) {
      clearTimeout(t);
      this.timers.delete(toolUseId);
    }

    // Write decision to the hook's parked HTTP response
    const hookDecision: HookDecision = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: decision,
        permissionDecisionReason: reason,
      },
    };
    approval.hookResponseResolver?.(hookDecision);
    approval.hookResponseResolver = null;

    this.emit('resolved', approval, hookDecision);

    // Garbage-collect after 1 hour for audit
    setTimeout(() => this.map.delete(toolUseId), 60 * 60 * 1000);
    return approval;
  }

  private expire(toolUseId: string): void {
    const approval = this.map.get(toolUseId);
    if (!approval || approval.status !== 'pending') return;
    approval.status = 'expired';
    approval.resolved_at = new Date().toISOString();
    approval.decision_reason = 'Approval timeout (server policy)';
    const hookDecision: HookDecision = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: approval.decision_reason,
      },
    };
    approval.hookResponseResolver?.(hookDecision);
    approval.hookResponseResolver = null;
    this.emit('resolved', approval, hookDecision);
    setTimeout(() => this.map.delete(toolUseId), 60 * 60 * 1000);
  }

  orphan(toolUseId: string): void {
    const approval = this.map.get(toolUseId);
    if (!approval) return;
    approval.status = 'orphaned';
    approval.resolved_at = new Date().toISOString();
    approval.hookResponseResolver = null;
    const t = this.timers.get(toolUseId);
    if (t) {
      clearTimeout(t);
      this.timers.delete(toolUseId);
    }
  }

  /** Test-only — wipe the registry. Used by /api/__test/reset so e2e specs
   *  don't see stale state from prior tests' hook fires. */
  _resetForTests(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.map.clear();
  }
}

export const pendingApprovals = new PendingApprovalRegistry();
