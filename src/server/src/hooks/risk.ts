/**
 * Risk classifier for pending approvals.
 * Specs: api-data-spec.md §1.3 + feature-spec.md Story 3.6
 */
import type { Risk } from '../types.js';

const HIGH_TOOLS = new Set(['Bash', 'Task']);
const MEDIUM_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const DANGEROUS_BASH_PATTERNS = [
  /\brm\s+-[rRf]/,
  /\bsudo\b/,
  /\|\s*sh\b/,
  /\|\s*bash\b/,
  /\bchmod\s+777/,
  /\bdd\s+if=/,
  /\bmkfs\b/,
  /\b>\s*\/dev\/sd/,
];

const SECRET_FILE_PATTERNS = [
  /\.env(\.|$)/i,
  /\.pem$/i,
  /\.key$/i,
  /secret/i,
  /credential/i,
  /password/i,
];

export function classifyRisk(toolName: string, toolInput: Record<string, unknown>): Risk {
  let base: Risk = 'low';
  if (HIGH_TOOLS.has(toolName) || toolName.startsWith('mcp__')) base = 'high';
  else if (MEDIUM_TOOLS.has(toolName)) base = 'medium';

  // Escalation rules — never demote
  if (toolName === 'Bash' && typeof toolInput.command === 'string') {
    if (DANGEROUS_BASH_PATTERNS.some((p) => p.test(toolInput.command as string))) return 'high';
  }
  if ((toolName === 'Edit' || toolName === 'Write' || toolName === 'MultiEdit') && typeof toolInput.file_path === 'string') {
    if (SECRET_FILE_PATTERNS.some((p) => p.test(toolInput.file_path as string))) return 'high';
  }
  return base;
}
