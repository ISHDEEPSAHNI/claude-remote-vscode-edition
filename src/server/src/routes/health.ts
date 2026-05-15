/**
 * /api/health endpoints.
 * Specs: api-data-spec.md §3.7
 */
import type { FastifyInstance } from 'fastify';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { loadConfig, configExists } from '../config.js';
import { sessionRegistry } from '../sessions.js';
import { pendingApprovals } from '../hooks/pending-approvals.js';
import { ringBuffer } from '../ws/ring-buffer.js';
import { getDb } from '../db.js';

const SERVER_START_TS = Date.now();

function detectClaudeVersion(): string | null {
  try {
    const result = spawnSync('claude', ['--version'], { encoding: 'utf-8', timeout: 2000 });
    return result.stdout?.trim() ?? null;
  } catch {
    return null;
  }
}

function checkMacAwakeStatus(): boolean {
  if (process.platform !== 'darwin') return true; // not applicable
  try {
    const r = spawnSync('pmset', ['-g'], { encoding: 'utf-8', timeout: 2000 });
    const sleepLine = r.stdout?.split('\n').find((l) => /^\s*sleep\s+\d+/.test(l));
    if (!sleepLine) return true;
    const m = sleepLine.match(/sleep\s+(\d+)/);
    if (!m) return true;
    return parseInt(m[1]!, 10) === 0; // 0 = never sleep
  } catch {
    return true;
  }
}

export async function healthRoutes(app: FastifyInstance) {
  app.get('/api/health', async () => ({
    ok: true,
    uptime_s: Math.floor((Date.now() - SERVER_START_TS) / 1000),
    claude_cli_version: detectClaudeVersion(),
    mac_awake_ok: checkMacAwakeStatus(),
    mode_b_installed: configExists() ? loadConfig().modes.mode_b_enabled : false,
  }));

  app.get('/api/health/deep', async () => {
    const base = {
      ok: true,
      uptime_s: Math.floor((Date.now() - SERVER_START_TS) / 1000),
      claude_cli_version: detectClaudeVersion(),
      mac_awake_ok: checkMacAwakeStatus(),
      mode_b_installed: configExists() ? loadConfig().modes.mode_b_enabled : false,
    };
    return {
      ...base,
      active_sessions: sessionRegistry.activeOnly().length,
      pending_approvals: pendingApprovals.list().filter((a) => a.status === 'pending').length,
      push_subscriptions_active: (getDb().prepare(`SELECT COUNT(*) AS n FROM push_subscriptions WHERE state IN ('active', 'degraded')`).get() as { n: number }).n,
      ring_buffer_event_count: ringBuffer.size(),
    };
  });
}
