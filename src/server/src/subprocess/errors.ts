/**
 * Typed error classes for subprocess lifecycle.
 * Specs: 04C Phase 2
 */

export class SubprocessSpawnError extends Error {
  constructor(message: string, public override readonly cause?: unknown) {
    super(message);
    this.name = 'SubprocessSpawnError';
  }
}

export class SubprocessExitedError extends Error {
  constructor(message: string, public readonly code: number | null, public readonly signal: NodeJS.Signals | null) {
    super(message);
    this.name = 'SubprocessExitedError';
  }
}

export class ParseError extends Error {
  constructor(message: string, public readonly line?: string) {
    super(message);
    this.name = 'ParseError';
  }
}

export class WriteAfterCloseError extends Error {
  constructor(message = 'Cannot write to stdin after subprocess has exited') {
    super(message);
    this.name = 'WriteAfterCloseError';
  }
}

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

/**
 * THE billing-model guard. If a claude subprocess reports apiKeySource != "none",
 * this fires immediately, the subprocess is killed, and the caller is told.
 * Specs: PRD §2 + §6 + 04C MANDATORY Billing-model guard.
 */
export class BillingModelViolationError extends Error {
  constructor(observed: string) {
    super(
      `Refusing to proceed: claude CLI reported apiKeySource="${observed}". ` +
      `Claude Remote must run on OAuth subscription auth only — never API-key billing. ` +
      `Investigate ~/.claude/, ANTHROPIC_API_KEY env, and apiKeyHelper settings.`,
    );
    this.name = 'BillingModelViolationError';
  }
}
