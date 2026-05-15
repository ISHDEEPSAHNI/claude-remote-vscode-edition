/**
 * SubprocessHandle — public API for Mode A subprocess lifecycle.
 * Specs: 04C Phase 2
 */
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { spawnClaudeSubprocess, cleanupSessionDir, type SpawnOptions } from './spawn.js';
import { StreamJsonParser, type ClaudeEvent } from './parser.js';
import { SubprocessExitedError, WriteAfterCloseError, BillingModelViolationError, ParseError } from './errors.js';
import { logger } from '../logger.js';

export interface SubprocessHandle {
  on(event: 'event', listener: (event: ClaudeEvent) => void): this;
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  on(event: 'error', listener: (err: Error) => void): this;
  on(event: 'session_id', listener: (id: string) => void): this;
  send(line: string): void; // write a line to stdin (for streaming-input mode; unused in v1)
  stop(opts?: { signal?: NodeJS.Signals; forceKillAfterMs?: number }): Promise<void>;
}

export function createSubprocess(opts: SpawnOptions): SubprocessHandle {
  const emitter = new EventEmitter();
  const { proc, session_settings_path } = spawnClaudeSubprocess(opts);
  const sessionDir = path.dirname(session_settings_path);
  let exited = false;
  let sessionIdEmitted = false;

  const parser = new StreamJsonParser(
    (event) => {
      // Surface session_id on the first system/init event
      if (!sessionIdEmitted && event.type === 'system' && (event as { subtype?: string }).subtype === 'init') {
        const id = (event as { session_id?: string }).session_id;
        if (id) {
          sessionIdEmitted = true;
          emitter.emit('session_id', id);
        }
      }
      emitter.emit('event', event);
    },
    (err) => {
      if (err instanceof BillingModelViolationError) {
        logger.fatal({ err: err.message }, 'BILLING MODEL VIOLATION — killing subprocess');
        emitter.emit('error', err);
        proc.kill('SIGKILL');
      } else if (err instanceof ParseError) {
        logger.warn({ err: err.message, line: err.line?.slice(0, 200) }, 'NDJSON parse error');
        // non-fatal; continue
      }
    },
  );

  proc.stdout.on('data', (chunk) => parser.feed(chunk));
  proc.stderr.on('data', (chunk) => {
    logger.debug({ stderr: chunk.toString().slice(0, 500) }, 'claude stderr');
  });

  proc.on('exit', (code, signal) => {
    exited = true;
    parser.end();
    cleanupSessionDir(sessionDir);
    if (code !== 0 && code !== null) {
      emitter.emit('error', new SubprocessExitedError(`claude exited with code ${code} signal ${signal}`, code, signal));
    }
    emitter.emit('exit', code, signal);
  });

  proc.on('error', (err) => {
    logger.error({ err }, 'subprocess error');
    emitter.emit('error', err);
  });

  const handle: SubprocessHandle = {
    on(event: string, listener: (...args: unknown[]) => void) {
      emitter.on(event, listener);
      return this;
    },
    send(line: string) {
      if (exited) throw new WriteAfterCloseError();
      proc.stdin.write(line + '\n');
    },
    async stop({ signal = 'SIGTERM', forceKillAfterMs = 5000 } = {}) {
      if (exited) return;
      proc.kill(signal);
      return new Promise((resolve) => {
        const force = setTimeout(() => {
          if (!exited) proc.kill('SIGKILL');
        }, forceKillAfterMs);
        proc.once('exit', () => {
          clearTimeout(force);
          resolve();
        });
      });
    },
  } as SubprocessHandle;

  return handle;
}
