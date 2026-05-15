/**
 * AppConfig — load and save ~/.claude-remote/config.json
 * Specs: api-data-spec.md §1.1
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import webpush from 'web-push';
import type { AppConfig } from './types.js';
import { logger } from './logger.js';

const CONFIG_DIR = path.join(os.homedir(), '.claude-remote');
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');

export const paths = {
  configDir: CONFIG_DIR,
  configFile: CONFIG_PATH,
  storeDb: path.join(CONFIG_DIR, 'store.db'),
  authLog: path.join(CONFIG_DIR, 'auth.log'),
  cliLog: path.join(CONFIG_DIR, 'cli.log'),
  hooksDir: path.join(CONFIG_DIR, 'hooks'),
  sessionsDir: path.join(CONFIG_DIR, 'sessions'),
  riskRules: path.join(CONFIG_DIR, 'risk-rules.json'),
};

export function configExists(): boolean {
  return fs.existsSync(CONFIG_PATH);
}

export function loadConfig(): AppConfig {
  if (!configExists()) {
    throw new Error(`CONFIG_NOT_FOUND: ${CONFIG_PATH}. Run first-run setup via POST /api/auth/setup-pin.`);
  }
  const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
  const parsed = JSON.parse(raw) as AppConfig;
  if (parsed.schema_version !== '1') {
    throw new Error(`CONFIG_SCHEMA_MISMATCH: expected schema_version "1", got "${parsed.schema_version}"`);
  }
  return parsed;
}

export function saveConfig(config: AppConfig): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(paths.hooksDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(paths.sessionsDir, { recursive: true, mode: 0o700 });
  // Atomic write: temp + rename
  const tmp = `${CONFIG_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, CONFIG_PATH);
  logger.info({ path: CONFIG_PATH }, 'config saved');
}

export function patchConfig(patch: Partial<AppConfig>): AppConfig {
  const current = loadConfig();
  const next: AppConfig = { ...current, ...patch };
  saveConfig(next);
  return next;
}

/**
 * Returns a fresh AppConfig with secure defaults. Call this during first-run
 * setup; the caller then sets `pin_hmac` and `pin_salt` from user-provided PIN.
 */
export function newConfigSkeleton(): Omit<AppConfig, 'pin_hmac' | 'pin_salt' | 'tunnel_url'> {
  const vapidKeys = webpush.generateVAPIDKeys();
  return {
    version: '1',
    hmac_secret: crypto.randomBytes(32).toString('base64'),
    vapid: {
      public_key: vapidKeys.publicKey,
      private_key: vapidKeys.privateKey,
      subject: `mailto:owner@claude-remote.local`,
    },
    approval_timeout_seconds: 900, // 15 min default
    modes: {
      mode_a_enabled: true,
      mode_b_enabled: false, // off by default; user opts in
      default_policy_offline: 'default-deny',
      trusted_cwds: [],
    },
    theme: 'auto',
    acknowledge_sleep_risk: false,
    callback_port: 38765 + Math.floor(Math.random() * 1000), // random in private range
    ws_port: 4000,
    log_level: 'info',
    created_at: new Date().toISOString(),
    schema_version: '1',
  };
}

/**
 * Redact secrets from a config object before exposing to the client.
 * Used by GET /api/settings.
 */
export function publicConfig(config: AppConfig): Omit<AppConfig, 'pin_hmac' | 'pin_salt' | 'hmac_secret'> & {
  vapid_public_key: string;
} {
  const { pin_hmac, pin_salt, hmac_secret, vapid, ...rest } = config;
  return {
    ...rest,
    vapid: {
      public_key: vapid.public_key,
      private_key: '<redacted>',
      subject: vapid.subject,
    },
    vapid_public_key: vapid.public_key,
  };
}
