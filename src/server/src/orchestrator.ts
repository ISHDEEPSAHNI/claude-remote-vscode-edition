/**
 * Orchestrator — single source of truth for the "active project" and any
 * Mode A `claude` subprocess running on its behalf.
 *
 * Bridges:
 *   - REST /api/projects/active routes (read/stop)
 *   - WS `prompt` event from a connected phone client
 *   - Subprocess events (token_delta / tool_use / tool_result / result) → WS broadcast
 *   - Approval state machine (via pendingApprovals registry)
 */
import { createSubprocess, type SubprocessHandle } from './subprocess/handle.js';
import { sessionRegistry } from './sessions.js';
import { broadcastWs } from './ws/gateway.js';
import { loadConfig } from './config.js';
import { logger } from './logger.js';
import type { Project, Session } from './types.js';
import { BillingModelViolationError } from './subprocess/errors.js';
import { autoCommitAndPush } from './git/commit.js';

interface ActiveContext {
  project: Project;
  session_id: string | null; // assigned once subprocess's init event arrives
  handle: SubprocessHandle | null;
  last_session_id: string | null;
  // Story 10.1 — tiered respawn. We cache the most-recent prompt so a crash
  // recovery can replay it, and track crash timestamps in a sliding 60s
  // window to escalate on the second consecutive crash.
  last_prompt: string | null;
  crash_timestamps: number[];
}

const CRASH_WINDOW_MS = 60_000;

let active: ActiveContext | null = null;

export function getActiveProject(): Project | null {
  return active?.project ?? null;
}

export function getActiveSessionId(): string | null {
  return active?.session_id ?? null;
}

export function setActiveProject(project: Project): void {
  if (active && active.handle) {
    throw new Error('CANNOT_SWITCH_DURING_ACTIVE_SESSION');
  }
  // Switching projects starts a fresh conversation — don't carry session_id
  // across project boundaries.
  active = {
    project, session_id: null, handle: null,
    last_session_id: null, last_prompt: null, crash_timestamps: [],
  };
  broadcastWs.emit('active_project_changed', { project }, null);
}

export function clearActiveProject(): void {
  if (active?.handle) {
    active.handle.stop().catch((err) => logger.warn({ err }, 'stop on clear failed'));
  }
  active = null;
}

/**
 * Handle an incoming WS `prompt` event from the phone.
 * Spawns a Mode A subprocess if none is running for this project; otherwise
 * uses --continue (deferred to v0.5; for v0.4 every prompt = fresh subprocess).
 */
export async function handlePromptFromPhone(text: string): Promise<void> {
  if (!active) {
    broadcastWs.emit('error', {
      code: 'NO_ACTIVE_PROJECT',
      message: 'Open a project before sending prompts',
      recoverable: true,
    });
    return;
  }
  if (active.handle) {
    broadcastWs.emit('error', {
      code: 'SESSION_BUSY',
      message: 'Stop the current session before sending a new prompt',
      recoverable: true,
    });
    return;
  }

  active.last_prompt = text;
  attachSubprocessForPrompt(text);
}

function attachSubprocessForPrompt(text: string): void {
  if (!active) return;
  const config = loadConfig();
  const handle = createSubprocess({
    prompt: text,
    cwd: active.project.working_dir,
    callbackPort: config.callback_port,
    model: 'sonnet',
    resumeSessionId: active.last_session_id,
  });
  active.handle = handle;

  handle.on('session_id', (id) => {
    if (active) {
      active.session_id = id;
      const session: Session = {
        session_id: id,
        source: 'phone',
        mode: 'a',
        started_at: new Date().toISOString(),
        ended_at: null,
        project_id: active.project.project_id,
        cwd: active.project.working_dir,
        permission_mode: 'default',
        subprocess_pid: null,
        settings_file_path: null,
        pending_approval_ids: [],
        status: 'thinking',
        total_tool_calls: 0,
        total_approvals_granted: 0,
        total_approvals_denied: 0,
        total_approvals_timed_out: 0,
      };
      sessionRegistry.register(session);
      broadcastWs.emit('session_started', { session }, id);
      broadcastWs.emit('status', { state: 'thinking' }, id);
    }
  });

  handle.on('event', (event) => {
    // Forward the relevant CLI events to the WS client(s).
    const sessionId = active?.session_id ?? null;
    if (!sessionId) return;
    const t = event.type;
    if (t === 'assistant') {
      const message = (event as { message?: { content?: unknown[] } }).message;
      const content = message?.content ?? [];
      for (const block of content as Array<{ type: string; text?: string; name?: string; input?: Record<string, unknown>; id?: string }>) {
        if (block.type === 'text' && typeof block.text === 'string') {
          broadcastWs.emit('token_delta', { text: block.text, position: 0 }, sessionId);
        } else if (block.type === 'tool_use' && block.id) {
          broadcastWs.emit('tool_use', {
            tool_use_id: block.id,
            tool_name: block.name ?? 'unknown',
            tool_input: block.input ?? {},
            risk: 'medium',
          }, sessionId);
          broadcastWs.emit('status', { state: 'awaiting_approval' }, sessionId);
        }
      }
    } else if (t === 'user') {
      const message = (event as { message?: { content?: unknown[] } }).message;
      const content = message?.content ?? [];
      for (const block of content as Array<{ type: string; tool_use_id?: string; content?: unknown; is_error?: boolean }>) {
        if (block.type === 'tool_result' && block.tool_use_id) {
          broadcastWs.emit('tool_result', {
            tool_use_id: block.tool_use_id,
            content: block.content ?? '',
            is_error: block.is_error ?? false,
            duration_ms: 0,
          }, sessionId);
          broadcastWs.emit('status', { state: 'thinking' }, sessionId);
        }
      }
    } else if (t === 'result') {
      broadcastWs.emit('status', { state: 'idle' }, sessionId);
    }
  });

  handle.on('exit', (code) => {
    const sessionId = active?.session_id;
    if (sessionId) {
      sessionRegistry.end(sessionId, code === 0 ? 'ended' : 'crashed');
      broadcastWs.emit('session_ended', {
        session_id: sessionId,
        reason: code === 0 ? 'ended' : 'crashed',
        exit_code: code,
      }, sessionId);
      if (active && code === 0) active.last_session_id = sessionId;
      else if (active) active.last_session_id = null;
    }
    if (code === 0 && active?.project.mode === 'git') {
      maybeAutoCommit(active.project.working_dir, sessionId ?? null);
    }
    if (active) active.handle = null;

    // Story 10.1 — tiered respawn for crashes. Non-zero exit AND we still have
    // a cached prompt → it's a recoverable crash. Count crashes in the last
    // 60s; auto-respawn on first, escalate on second.
    if (code !== 0 && active?.last_prompt) {
      const now = Date.now();
      active.crash_timestamps = active.crash_timestamps.filter((t) => now - t < CRASH_WINDOW_MS);
      active.crash_timestamps.push(now);
      const recentCrashes = active.crash_timestamps.length;
      if (recentCrashes === 1) {
        logger.warn({ session_id: sessionId, code }, 'first crash in window — auto-respawning');
        broadcastWs.emit('cli_recovered', {
          reason: 'crash_auto_respawn',
          prompt_replayed: true,
        }, null);
        const prompt = active.last_prompt;
        // Defer to next tick so any pending cleanup completes first
        setImmediate(() => {
          if (active && !active.handle) attachSubprocessForPrompt(prompt);
        });
      } else {
        logger.error({ session_id: sessionId, code, recentCrashes }, 'second crash in window — escalating');
        broadcastWs.emit('cli_fatal_crash', {
          reason: 'repeated_crash',
          exit_code: code,
          crashes_in_window: recentCrashes,
        }, null);
        // Wipe the cached prompt so we don't keep retrying
        if (active) active.last_prompt = null;
      }
    }
  });

  handle.on('error', (err) => {
    logger.error({ err: err.message }, 'subprocess error');
    // Clear the active handle whenever a subprocess errors fatally. Node does
    // NOT fire 'exit' for spawn-time failures like ENOENT, so without this
    // active.handle would stay non-null forever and setActiveProject would
    // refuse to switch.
    const isSpawnFailure = /ENOENT|spawn|EACCES/.test(err.message);
    if (active && (err instanceof BillingModelViolationError || isSpawnFailure)) {
      active.handle = null;
    }
    if (err instanceof BillingModelViolationError) {
      broadcastWs.emit('error', {
        code: 'BILLING_MODEL_VIOLATION',
        message: err.message,
        recoverable: false,
        fatal: true,
      });
    } else if (/session not found|no such session|resume failed/i.test(err.message) && active?.last_session_id) {
      // Claude rejected our --resume id (session GC'd / expired). Wipe the
      // cache and surface a system bubble so the user knows context was reset.
      logger.warn({ stale: active.last_session_id }, 'cached session not resumable — falling back to fresh');
      active.last_session_id = null;
      broadcastWs.emit('system_message', {
        text: 'Started a fresh conversation (prior session expired).',
        kind: 'info',
      }, null);
    } else {
      broadcastWs.emit('error', {
        code: 'SUBPROCESS_ERROR',
        message: err.message,
        recoverable: true,
      });
    }
  });
}

function maybeAutoCommit(workingDir: string, sessionId: string | null): void {
  autoCommitAndPush(workingDir)
    .then((result) => {
      if (result.committed) {
        logger.info({ sha: result.sha, message: result.message, pushed: result.pushed }, 'session-end auto-commit succeeded');
        broadcastWs.emit('auto_commit', {
          sha: result.sha,
          message: result.message,
          pushed: result.pushed,
        }, sessionId);
      } else if (result.secretWarnings.length > 0) {
        logger.warn({ secretWarnings: result.secretWarnings }, 'auto-commit skipped due to secret-pattern files');
        broadcastWs.emit('auto_commit_skipped', {
          reason: 'secret_pattern_detected',
          paths: result.secretWarnings,
        }, sessionId);
      }
    })
    .catch((err) => logger.error({ err: (err as Error).message }, 'auto-commit failed'));
}

export async function stopActiveSession(): Promise<{ stopped: boolean }> {
  if (!active) return { stopped: false };
  // User-initiated stop always ends the conversation — clear the resume
  // cache, the replay prompt, AND the crash counter even if there's no
  // active subprocess to kill. Story 10.1: stop interrupts respawn.
  active.last_session_id = null;
  active.last_prompt = null;
  active.crash_timestamps = [];
  if (!active.handle) return { stopped: false };
  await active.handle.stop();
  active.handle = null;
  return { stopped: true };
}
