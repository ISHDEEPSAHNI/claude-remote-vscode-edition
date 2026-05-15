/**
 * /api/settings/* routes.
 * Specs: api-data-spec.md §3.5
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { loadConfig, patchConfig, publicConfig } from '../config.js';
import { installModeBHook, uninstallModeBHook } from '../mode-b/installer.js';

export async function settingsRoutes(app: FastifyInstance) {
  app.get('/api/settings', async () => {
    const config = loadConfig();
    return publicConfig(config);
  });

  const patchSchema = z.object({
    approval_timeout_seconds: z.number().int().min(0).max(86400).optional(),
    theme: z.enum(['auto', 'dark', 'light', 'glass']).optional(),
    acknowledge_sleep_risk: z.boolean().optional(),
    log_level: z.enum(['debug', 'info', 'warn', 'error']).optional(),
    modes: z.object({
      default_policy_offline: z.enum(['default-deny', 'default-allow', 'prompt-locally']).optional(),
      trusted_cwds: z.array(z.string().min(1).max(2048)).max(50).optional(),
    }).optional(),
  });

  app.patch('/api/settings', async (req, reply) => {
    const parse = patchSchema.safeParse(req.body);
    if (!parse.success) return reply.code(400).send({ error: 'INVALID_INPUT', request_id: req.id });
    const current = loadConfig();
    const next = patchConfig({
      ...parse.data,
      modes: parse.data.modes ? { ...current.modes, ...parse.data.modes } : current.modes,
    });
    return { ok: true, applied: Object.keys(parse.data), config: publicConfig(next) };
  });

  app.post('/api/settings/mode-b/enable', async () => {
    const config = loadConfig();
    const result = installModeBHook(config.callback_port);
    patchConfig({ modes: { ...config.modes, mode_b_enabled: true } });
    return { ok: true, hook_installed_at: result.settings_path, marker: '_managed_by:claude-remote' };
  });

  app.post('/api/settings/mode-b/disable', async () => {
    const result = uninstallModeBHook();
    const config = loadConfig();
    patchConfig({ modes: { ...config.modes, mode_b_enabled: false } });
    return { ok: true, hook_removed: result.removed };
  });

  app.get('/api/settings/git-auth/test', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const os = await import('node:os');
    const home = os.default.homedir();

    // 1. Check SSH key presence (preferred)
    const sshDir = path.default.join(home, '.ssh');
    const sshKeyFiles = ['id_ed25519', 'id_rsa', 'id_ecdsa'];
    const hasSshKey = sshKeyFiles.some(f => fs.default.existsSync(path.default.join(sshDir, f)));
    if (hasSshKey) {
      const key = sshKeyFiles.find(f => fs.default.existsSync(path.default.join(sshDir, f)));
      return { method: 'ssh', working: true, identity: `~/.ssh/${key}` };
    }

    // 2. Check gh CLI config (non-blocking file read — avoids keychain block)
    const ghHosts = path.default.join(home, '.config', 'gh', 'hosts.yml');
    if (fs.default.existsSync(ghHosts)) {
      const content = fs.default.readFileSync(ghHosts, 'utf-8');
      if (content.includes('github.com')) {
        const user = content.match(/user:\s*(\S+)/)?.[1];
        return { method: 'gh-oauth', working: true, identity: user ?? 'configured' };
      }
    }

    // 3. Check gh credentials via env (GitHub Actions / CI token)
    if (process.env.GITHUB_TOKEN) {
      return { method: 'env-token', working: true };
    }

    return {
      method: 'none',
      working: false,
      error: 'No SSH key or gh auth found. Run `gh auth login` or add an SSH key. See docs/deployment.md.',
    };
  });
}
