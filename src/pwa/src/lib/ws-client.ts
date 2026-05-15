/**
 * WebSocket client with auto-reconnect, last-event-id replay, and event dispatch.
 * */
import { useApprovalsStore } from '../stores/approvals';
import { useSessionStore } from '../stores/session';
import { useMessagesStore } from '../stores/messages';
import { useToolLogStore } from '../stores/tool-log';
import { useToastsStore } from '../stores/toasts';
import { useAuthStore } from '../stores/auth';
import { useVsCodeSessionsStore } from '../stores/vscode-sessions';
import { useSystemStore } from '../stores/system';

let ws: WebSocket | null = null;
let backoffMs = 1000;
let lastSeenEventId: string | null = null;
let pingInterval: number | null = null;

export function connectWs(tunnelUrl: string, token: string): void {
 if (ws && ws.readyState === WebSocket.OPEN) return;

 const wsUrl =
 tunnelUrl.replace(/^http/, 'ws') +
 `/ws?token=${encodeURIComponent(token)}${lastSeenEventId ? `&last_seen_event_id=${lastSeenEventId}` : ''}`;
 useSessionStore.getState().setConnectionStatus('reconnecting');

 ws = new WebSocket(wsUrl);

 ws.addEventListener('open', () => {
 backoffMs = 1000;
 useSessionStore.getState().setConnectionStatus('connected');

 pingInterval = window.setInterval(() => {
 if (ws?.readyState === WebSocket.OPEN) {
 ws.send(JSON.stringify({ type: 'ping' }));
 }
 }, 25_000);
 });

 ws.addEventListener('message', (msg) => {
 let event: {
 event_id?: string;
 type: string;
 session_id?: string | null;
 source?: string | null;
 data?: Record<string, unknown>;
 };
 try {
 event = JSON.parse(msg.data) as typeof event;
 } catch {
 return;
 }
 if (event.event_id) lastSeenEventId = event.event_id;
 dispatch(event);
 });

 ws.addEventListener('close', () => {
 if (pingInterval) clearInterval(pingInterval);
 pingInterval = null;
 useSessionStore.getState().setConnectionStatus('disconnected');
 scheduleReconnect(tunnelUrl, token);
 });

 ws.addEventListener('error', () => {
 // 'close' will fire afterwards
 });
}

export function sendPrompt(text: string): void {
 if (!ws || ws.readyState !== WebSocket.OPEN) return;
 ws.send(JSON.stringify({ type: 'prompt', data: { text } }));
}

export function sendApprovalResponse(toolUseId: string, decision: 'allow' | 'deny', reason?: string): void {
 if (!ws || ws.readyState !== WebSocket.OPEN) return;
 ws.send(JSON.stringify({ type: 'approval_response', data: { tool_use_id: toolUseId, decision, reason } }));
}

export function sendStop(sessionId?: string): void {
 if (!ws || ws.readyState !== WebSocket.OPEN) return;
 ws.send(JSON.stringify({ type: 'stop', data: { session_id: sessionId } }));
}

export function disconnect(): void {
 if (pingInterval) clearInterval(pingInterval);
 ws?.close(1000, 'client disconnect');
 ws = null;
}

function scheduleReconnect(tunnelUrl: string, token: string): void {
 setTimeout(() => connectWs(tunnelUrl, token), backoffMs);
 backoffMs = Math.min(backoffMs * 2, 30_000);
}

function dispatch(event: {
 type: string;
 session_id?: string | null;
 source?: string | null;
 data?: Record<string, unknown>;
}): void {
 const { type, session_id, source, data = {} } = event;
 const approvals = useApprovalsStore.getState();
 const sessions = useSessionStore.getState();
 const messages = useMessagesStore.getState();

 switch (type) {
 case 'connected':
 break;
 case 'session_started':
 if (data.session && typeof data.session === 'object') {
 const s = data.session as { session_id: string; source: 'phone' | 'vscode' | 'external'; status: 'idle' };
 sessions.upsertSession({ session_id: s.session_id, source: s.source, status: 'idle' });
 }
 break;
 case 'session_ended': {
 if (typeof data.session_id === 'string') {
 sessions.removeSession(data.session_id);
 // If this was a VS Code session, freeze its activity buffer so the
 // UI can render it as "ended" instead of removing it outright.
 if (source === 'vscode' || useVsCodeSessionsStore.getState().sessions[data.session_id]) {
 useVsCodeSessionsStore.getState().markEnded(data.session_id);
 }
 }
 // Persist the last streaming assistant message so it survives a reload.
 const last = [...messages.messages].reverse().find((m) => m.kind === 'assistant');
 const projectId = sessions.activeProject?.project_id;
 if (last && projectId && last.text.length > 0) {
 const auth = useAuthStore.getState();
 if (auth.tunnelUrl && auth.sessionToken) {
 fetch(`${auth.tunnelUrl}/api/messages`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.sessionToken}` },
 body: JSON.stringify({
 project_id: projectId,
 session_id: typeof data.session_id === 'string' ? data.session_id : null,
 kind: 'assistant',
 text: last.text,
 }),
 }).catch((err) => console.warn('persist assistant message failed:', err));
 }
 // Mark non-streaming since the session is done
 if (last.is_streaming) messages.finalizeStreaming(last.id);
 }
 break;
 }
 case 'status':
 if (session_id && typeof data.state === 'string') {
 sessions.upsertSession({ session_id, source: (source as 'phone') ?? 'phone', status: data.state as 'idle' });
 }
 break;
 case 'vscode_session_started': {
 // New Mode B session observed by the server's transcript watcher. Even
 // trusted-cwd sessions arrive here so the user can see them passively.
 if (session_id) {
 useVsCodeSessionsStore.getState().registerSession({
 session_id,
 cwd: typeof data.cwd === 'string' ? data.cwd : '(unknown)',
 first_tool: typeof data.first_tool === 'string' ? data.first_tool : undefined,
 started_at: typeof data.started_at === 'string' ? data.started_at : new Date().toISOString(),
 });
 }
 break;
 }
 case 'token_delta': {
 // Route VS Code streams into the dedicated VS Code Activity store so
 // they don't pollute the main chat thread.
 if (source === 'vscode' && session_id && typeof data.text === 'string') {
 useVsCodeSessionsStore.getState().appendTokenDelta(session_id, data.text);
 break;
 }
 let lastStreaming: typeof messages.messages[number] | undefined;
 for (let i = messages.messages.length - 1; i >= 0; i--) {
 if (messages.messages[i]?.is_streaming) {
 lastStreaming = messages.messages[i];
 break;
 }
 }
 if (lastStreaming && typeof data.text === 'string') {
 messages.appendToStreaming(lastStreaming.id, data.text);
 } else if (typeof data.text === 'string') {
 messages.append({
 id: `msg_${Date.now()}`,
 kind: 'assistant',
 text: data.text,
 is_streaming: true,
 timestamp: new Date().toISOString(),
 });
 }
 break;
 }
 case 'approval_request':
 approvals.add({
 tool_use_id: data.tool_use_id as string,
 session_id: session_id as string,
 source: (source as 'phone' | 'vscode' | 'external') ?? 'phone',
 tool_name: data.tool_name as string,
 tool_input: data.tool_input as Record<string, unknown>,
 cwd: data.cwd as string,
 risk: data.risk as 'low' | 'medium' | 'high',
 expires_at: data.expires_at as string,
 });
 useToolLogStore.getState().upsert({
 tool_use_id: data.tool_use_id as string,
 session_id: session_id as string,
 source: (source as 'phone' | 'vscode' | 'external') ?? 'phone',
 tool_name: data.tool_name as string,
 tool_input: data.tool_input as Record<string, unknown>,
 status: 'pending',
 timestamp: new Date().toISOString(),
 });
 break;
 case 'approval_resolved': {
 approvals.resolve(data.tool_use_id as string);
 const status = data.decision === 'allow' ? 'approved' : 'denied';
 useToolLogStore.getState().setStatus(data.tool_use_id as string, status);
 break;
 }
 case 'tool_use':
 useToolLogStore.getState().upsert({
 tool_use_id: data.tool_use_id as string,
 session_id: session_id as string,
 source: (source as 'phone' | 'vscode' | 'external') ?? 'phone',
 tool_name: data.tool_name as string,
 tool_input: data.tool_input as Record<string, unknown>,
 status: 'pending',
 timestamp: new Date().toISOString(),
 });
 // For VS Code sessions, also record the tool_use in the per-session
 // VS Code Activity stream so the user sees it inline.
 if (source === 'vscode' && session_id) {
 useVsCodeSessionsStore.getState().appendToolUse(
 session_id,
 data.tool_use_id as string,
 data.tool_name as string,
 (data.tool_input as Record<string, unknown>) ?? {},
 );
 }
 break;
 case 'tool_result': {
 const isError = Boolean(data.is_error);
 const summary =
 typeof data.content === 'string'
 ? (data.content as string).slice(0, 200)
 : JSON.stringify(data.content).slice(0, 200);
 useToolLogStore
.getState()
.setStatus(data.tool_use_id as string, isError ? 'failed' : 'complete', summary);
 if (source === 'vscode' && session_id) {
 useVsCodeSessionsStore.getState().appendToolResult(
 session_id, data.tool_use_id as string, summary, isError,
 );
 }
 break;
 }
 case 'session_resumed_after_sleep':
 useSystemStore
.getState()
.setSlept(typeof data.sleep_duration_ms === 'number' ? data.sleep_duration_ms : 0);
 break;
 case 'error': {
 // Server-side errors (e.g. NO_ACTIVE_PROJECT) — surface as a system message in the chat
 const errMsg = typeof data.message === 'string' ? data.message : JSON.stringify(data);
 const errCode = typeof data.code === 'string' ? data.code : '';
 const displayMsg = errCode === 'NO_ACTIVE_PROJECT'
 ? 'No project open. Tap Projects → open a folder first, then come back to chat.'
 : errCode === 'SESSION_BUSY'
 ? 'Claude is still working. Wait for it to finish or tap Stop.'
 : errMsg;
 useMessagesStore.getState().append({
 id: `err_${Date.now()}`,
 kind: 'system' as const,
 text: displayMsg,
 timestamp: new Date().toISOString(),
 });
 break;
 }
 case 'system_message': {
 // Orchestrator emits these when state changes the user should know about
 // (e.g. --resume fell back to a fresh conversation).
 const text = typeof data.text === 'string' ? data.text : '';
 if (text) {
 messages.append({
 id: `sys_${Date.now()}`,
 kind: 'system' as const,
 text,
 timestamp: new Date().toISOString(),
 });
 }
 break;
 }
 case 'auto_commit': {
 const sha = typeof data.sha === 'string' ? data.sha.slice(0, 7) : '';
 const msg = typeof data.message === 'string' ? data.message : '';
 const pushed = data.pushed === true;
 useToastsStore.getState().push(
 'success',
 pushed ? `Committed & pushed ${sha}` : `Committed ${sha}`,
 msg,
 );
 break;
 }
 case 'auto_commit_skipped': {
 const reason = typeof data.reason === 'string' ? data.reason : 'unknown';
 const paths = Array.isArray(data.paths) ? (data.paths as string[]).join(', ') : '';
 useToastsStore.getState().push(
 'warning',
 reason === 'secret_pattern_detected'
 ? 'Auto-commit skipped — secret-pattern files'
 : `Auto-commit skipped — ${reason}`,
 paths || undefined,
 );
 break;
 }
 case 'cli_recovered': {
 // Story 10.1: silent first-crash recovery — brief toast.
 useToastsStore.getState().push('info', 'Reconnected — Claude was respawned');
 break;
 }
 case 'cli_fatal_crash': {
 // Story 10.1: second crash within 60s — escalate via danger toast + system bubble.
 const code = typeof data.exit_code === 'number' ? data.exit_code : '?';
 useToastsStore.getState().push(
 'danger',
 'Claude stopped responding',
 `Repeated crash (exit ${code}). Send a new prompt to retry.`,
 );
 useMessagesStore.getState().append({
 id: `crash_${Date.now()}`,
 kind: 'system' as const,
 text: 'Claude stopped responding after repeated crashes. Send a new prompt to retry.',
 timestamp: new Date().toISOString(),
 });
 break;
 }
 default:
 break;
 }
}
