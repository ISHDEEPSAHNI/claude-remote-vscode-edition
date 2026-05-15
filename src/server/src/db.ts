/**
 * SQLite store for projects, push subscriptions, auth log, and (optional) session history.
 * Specs: api-data-spec.md §1.2
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import { paths } from './config.js';
import { logger } from './logger.js';

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (db) return db;

  fs.mkdirSync(paths.configDir, { recursive: true, mode: 0o700 });
  db = new Database(paths.storeDb, {});
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');

  // Migrations are simple linear DDL. Versioned via user_version pragma.
  const currentVersion = (db.pragma('user_version', { simple: true }) as number) ?? 0;
  if (currentVersion < 1) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        project_id TEXT PRIMARY KEY,
        mode TEXT NOT NULL CHECK (mode IN ('git', 'local')),
        name TEXT NOT NULL,
        git_url TEXT,
        git_branch TEXT,
        local_path TEXT,
        working_dir TEXT NOT NULL,
        added_at TEXT NOT NULL,
        last_opened_at TEXT NOT NULL,
        total_sessions INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_projects_last_opened ON projects(last_opened_at DESC);

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        endpoint TEXT PRIMARY KEY,
        p256dh_key TEXT NOT NULL,
        auth_key TEXT NOT NULL,
        user_agent TEXT,
        is_ios_installed_pwa INTEGER NOT NULL DEFAULT 0,
        subscribed_at TEXT NOT NULL,
        last_delivered_at TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'degraded', 'pruned'))
      );

      CREATE TABLE IF NOT EXISTS auth_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        attempt_at TEXT NOT NULL,
        ip_address TEXT,
        result TEXT NOT NULL CHECK (result IN ('success', 'fail', 'locked'))
      );
      CREATE INDEX IF NOT EXISTS idx_auth_log_attempt ON auth_log(attempt_at DESC);

      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        mode TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        project_id TEXT REFERENCES projects(project_id),
        cwd TEXT NOT NULL,
        total_tool_calls INTEGER NOT NULL DEFAULT 0,
        total_approvals_granted INTEGER NOT NULL DEFAULT 0,
        total_approvals_denied INTEGER NOT NULL DEFAULT 0,
        total_approvals_timed_out INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL
      );
    `);
    db.pragma('user_version = 1');
    logger.info('db: applied migration v1');
  }

  // Migration v2 — conversation-history persistence (Item I).
  if (((db.pragma('user_version', { simple: true }) as number) ?? 0) < 2) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        message_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        session_id TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('user', 'assistant', 'system', 'tool_use', 'tool_result')),
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_project_created
        ON messages(project_id, created_at);
    `);
    db.pragma('user_version = 2');
    logger.info('db: applied migration v2 (messages table)');
  }

  return db;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
