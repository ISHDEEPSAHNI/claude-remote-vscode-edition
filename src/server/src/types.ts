/**
 * Shared type definitions for the Claude Remote server.
 * Mirrors §1 entities and §4 events.
 */

// ─── AppConfig (file: ~/.claude-remote/config.json) ───────────────────────────
export interface AppConfig {
 version: '1';
 // pin_hmac/pin_salt remain present for users who set up under the legacy
 // PIN-on-phone flow. New installs leave them empty — the PIN is now a
 // phone-local UI lock and never travels to the server.
 pin_hmac: string; // PBKDF2(pin, salt) — base64
 pin_salt: string; // 32 bytes, base64
 // True once a phone has redeemed a pairing code. The auth gate blocks all
 // non-pair endpoints until this flips.
 paired?: boolean;
 hmac_secret: string; // 32 bytes, base64 — session-token signing key
 tunnel_url: string;
 vapid: {
 public_key: string;
 private_key: string;
 subject: string;
 };
 approval_timeout_seconds: number;
 modes: {
 mode_a_enabled: true;
 mode_b_enabled: boolean;
 default_policy_offline: 'default-deny' | 'default-allow' | 'prompt-locally';
 // Working-directory prefixes that auto-approve Mode B hook fires. Lets
 // the owner mark "this is my local dev project, don't ping my phone for
 // every tool call" without disabling Mode B globally.
 trusted_cwds?: string[];
 };
 theme: 'auto' | 'dark' | 'light' | 'glass';
 acknowledge_sleep_risk: boolean;
 callback_port: number;
 ws_port: number;
 log_level: 'debug' | 'info' | 'warn' | 'error';
 created_at: string;
 schema_version: '1';
}

// ─── Session (in-memory, partially persisted) ─────────────────────────────────
export type SessionSource = 'phone' | 'vscode' | 'external';
export type SessionMode = 'a' | 'b';
export type SessionStatus =
 | 'idle'
 | 'thinking'
 | 'awaiting_approval'
 | 'running_tool'
 | 'crashed'
 | 'ended';

export interface Session {
 session_id: string;
 source: SessionSource;
 mode: SessionMode;
 started_at: string;
 ended_at: string | null;
 project_id: string | null;
 cwd: string;
 permission_mode: string;
 subprocess_pid: number | null;
 settings_file_path: string | null;
 pending_approval_ids: string[];
 status: SessionStatus;
 total_tool_calls: number;
 total_approvals_granted: number;
 total_approvals_denied: number;
 total_approvals_timed_out: number;
}

// ─── PendingApproval ──────────────────────────────────────────────────────────
export type Risk = 'low' | 'medium' | 'high';
export type ApprovalStatus =
 | 'pending'
 | 'approved'
 | 'denied'
 | 'expired'
 | 'resolved_elsewhere'
 | 'orphaned';

export interface PendingApproval {
 tool_use_id: string;
 session_id: string;
 source: SessionSource;
 tool_name: string;
 tool_input: Record<string, unknown>;
 cwd: string;
 risk: Risk;
 created_at: string;
 expires_at: string;
 status: ApprovalStatus;
 resolved_at: string | null;
 decision_reason: string | null;
 push_sent: boolean;
 push_sent_at: string | null;
 // Server-only — handle to the parked HTTP response from the hook callback
 hookResponseResolver: ((decision: HookDecision) => void) | null;
}

export interface HookDecision {
 hookSpecificOutput: {
 hookEventName: 'PreToolUse';
 permissionDecision: 'allow' | 'deny' | 'ask';
 permissionDecisionReason: string;
 };
}

// ─── Project ──────────────────────────────────────────────────────────────────
export type ProjectMode = 'git' | 'local';

export interface Project {
 project_id: string;
 mode: ProjectMode;
 name: string;
 git_url: string | null;
 git_branch: string | null;
 local_path: string | null;
 working_dir: string;
 added_at: string;
 last_opened_at: string;
 total_sessions: number;
}

// ─── PushSubscription ─────────────────────────────────────────────────────────
export interface PushSubscriptionRecord {
 endpoint: string;
 p256dh_key: string;
 auth_key: string;
 user_agent: string | null;
 is_ios_installed_pwa: boolean;
 subscribed_at: string;
 last_delivered_at: string | null;
 consecutive_failures: number;
 state: 'active' | 'degraded' | 'pruned';
}

// ─── Hook payload (received from claude CLI's PreToolUse hook) ────────────────
export interface HookPayload {
 session_id: string;
 transcript_path: string;
 cwd: string;
 permission_mode: string;
 hook_event_name: 'PreToolUse';
 tool_name: string;
 tool_input: Record<string, unknown>;
 tool_use_id: string;
}

// ─── Session token claims ────────────────────────────────────────────────────
export interface SessionTokenClaims {
 version: 1;
 iat: number; // epoch seconds
 exp: number;
 scope: 'user';
}
