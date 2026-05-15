/**
 * NDJSON parser for the claude CLI's --output-format stream-json output.
 * Handles partial-read chunks at boundaries.
 * Specs: 04C Phase 2 + build/spike-cli-stdin-approval-decision.md §1–2
 */
import { ParseError, BillingModelViolationError } from './errors.js';

export type ClaudeEventType =
  | 'system'
  | 'assistant'
  | 'user'
  | 'rate_limit_event'
  | 'result'
  | string;

export interface ClaudeEvent {
  type: ClaudeEventType;
  [key: string]: unknown;
}

type EventHandler = (event: ClaudeEvent) => void;
type ErrorHandler = (error: ParseError | BillingModelViolationError) => void;

export class StreamJsonParser {
  private buffer = '';
  private billingGuardArmed = true;
  private onEvent: EventHandler;
  private onError: ErrorHandler;

  constructor(onEvent: EventHandler, onError: ErrorHandler) {
    this.onEvent = onEvent;
    this.onError = onError;
  }

  feed(chunk: Buffer | string): void {
    this.buffer += chunk.toString();
    while (true) {
      const nl = this.buffer.indexOf('\n');
      if (nl === -1) break;
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      if (line.trim().length === 0) continue;
      try {
        const event = JSON.parse(line) as ClaudeEvent;
        this.checkBillingGuard(event);
        this.onEvent(event);
      } catch (err) {
        if (err instanceof BillingModelViolationError) {
          this.onError(err);
        } else {
          this.onError(new ParseError(`Failed to parse NDJSON line: ${(err as Error).message}`, line));
        }
      }
    }
  }

  /**
   * MANDATORY billing-model guard (PRD §2 + 04C Phase 2).
   * On the FIRST `init` event, asserts apiKeySource === "none".
   * Throws BillingModelViolationError otherwise.
   */
  private checkBillingGuard(event: ClaudeEvent): void {
    if (!this.billingGuardArmed) return;
    if (event.type !== 'system' || (event as { subtype?: string }).subtype !== 'init') return;
    const apiKeySource = (event as { apiKeySource?: string }).apiKeySource;
    this.billingGuardArmed = false; // only check once
    if (apiKeySource !== 'none') {
      throw new BillingModelViolationError(apiKeySource ?? '<missing>');
    }
  }

  end(): void {
    if (this.buffer.trim().length > 0) {
      this.onError(new ParseError('Stream ended with incomplete final line', this.buffer));
    }
  }
}
