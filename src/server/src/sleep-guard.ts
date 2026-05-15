/**
 * Mac-awake guard at boot + heartbeat drift detection.
 * Specs: feature-spec.md Story 11.5 + 04D mandatory section
 */
import { spawnSync } from 'node:child_process';
import { logger } from './logger.js';
import { loadConfig } from './config.js';
import { broadcastWs } from './ws/gateway.js';

export function bootSleepCheck(): void {
  if (process.platform !== 'darwin') return;
  try {
    const config = loadConfig();
    if (config.acknowledge_sleep_risk) {
      logger.info('Mac sleep risk acknowledged via config');
      return;
    }
    const r = spawnSync('pmset', ['-g'], { encoding: 'utf-8' });
    const sleepLine = r.stdout?.split('\n').find((l) => /^\s*sleep\s+\d+/.test(l));
    const sleepVal = sleepLine?.match(/sleep\s+(\d+)/)?.[1] ?? '?';
    if (sleepVal !== '0') {
      logger.warn(
        { sleep_value: sleepVal },
        'Mac is configured to sleep — work will halt when idle. Wrap server with `caffeinate -di` or set `acknowledge_sleep_risk: true` in config to suppress this warning.',
      );
    }
  } catch (err) {
    logger.debug({ err }, 'sleep guard check failed (non-darwin platform or pmset unavailable)');
  }
}

let lastTick = Date.now();
let monotonic = process.hrtime.bigint();

export function startHeartbeat(): NodeJS.Timeout {
  return setInterval(() => {
    const now = Date.now();
    const nowMono = process.hrtime.bigint();
    const wallDelta = now - lastTick;
    const monoDelta = Number((nowMono - monotonic) / 1_000_000n);
    const drift = wallDelta - monoDelta;
    if (drift > 30_000) {
      logger.warn({ drift_ms: drift }, 'host_slept detected (wall-clock drift > 30s)');
      broadcastWs.emit('session_resumed_after_sleep', { sleep_duration_ms: drift, suggests_refresh: true });
    }
    lastTick = now;
    monotonic = nowMono;
  }, 5000);
}
