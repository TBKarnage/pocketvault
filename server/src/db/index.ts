import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import path from 'node:path';
import { config } from '../config.js';
import { ensureWritableDirs } from '../utils/fs.js';
import * as schema from './schema.js';

ensureWritableDirs([
  config.dataDir,
  path.join(config.dataDir, 'artwork'),
  path.join(config.dataDir, 'cheats'),
  config.modsDir,
  config.savesDir,
]);

const dbPath = path.join(config.dataDir, 'pocketvault.db');
export const sqlite = new Database(dbPath);

// Performance and safety pragmas
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

export const db = drizzle(sqlite, { schema });

export function runMigrations(): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY NOT NULL,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL DEFAULT 'member',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY NOT NULL,
      owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      display_name TEXT NOT NULL,
      avatar_key TEXT NOT NULL DEFAULT 'gameboy',
      accent_color TEXT NOT NULL DEFAULT '#6366f1',
      profile_role TEXT NOT NULL DEFAULT 'regular',
      is_kid_locked INTEGER NOT NULL DEFAULT 0,
      allow_cheats_when_locked INTEGER NOT NULL DEFAULT 1,
      pin_hash TEXT,
      storage_mode TEXT NOT NULL DEFAULT 'server',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY NOT NULL,
      system_id TEXT NOT NULL,
      rel_path TEXT NOT NULL UNIQUE,
      zip_entry_name TEXT,
      file_name TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      crc32 TEXT NOT NULL,
      sha1 TEXT NOT NULL,
      title TEXT NOT NULL,
      genre TEXT NOT NULL DEFAULT 'Action',
      release_year INTEGER,
      developer TEXT,
      box_art_path TEXT,
      cart_art_path TEXT,
      metadata_locked INTEGER NOT NULL DEFAULT 0,
      last_scanned_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_games_system ON games(system_id);
    CREATE INDEX IF NOT EXISTS idx_games_crc32 ON games(crc32);

    CREATE TABLE IF NOT EXISTS profile_game_stats (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      last_played_at INTEGER,
      last_mod_id TEXT,
      play_time_seconds INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_profile_game_stats ON profile_game_stats(profile_id, game_id);

    CREATE TABLE IF NOT EXISTS mods (
      id TEXT PRIMARY KEY NOT NULL,
      game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      patch_format TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      uploaded_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mods_game ON mods(game_id);

    CREATE TABLE IF NOT EXISTS saves (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      mod_id TEXT REFERENCES mods(id) ON DELETE SET NULL,
      save_type TEXT NOT NULL,
      slot_index INTEGER,
      custom_label TEXT,
      file_path TEXT NOT NULL,
      thumbnail_path TEXT,
      size_bytes INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_saves_profile_game ON saves(profile_id, game_id);
    CREATE INDEX IF NOT EXISTS idx_saves_updated ON saves(updated_at);

    CREATE TABLE IF NOT EXISTS cheats (
      id TEXT PRIMARY KEY NOT NULL,
      game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      source TEXT NOT NULL DEFAULT 'custom',
      name TEXT NOT NULL,
      format TEXT NOT NULL,
      code TEXT NOT NULL,
      requires_reboot INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cheats_game ON cheats(game_id);

    CREATE TABLE IF NOT EXISTS profile_cheat_states (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      cheat_id TEXT NOT NULL REFERENCES cheats(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_profile_cheat ON profile_cheat_states(profile_id, cheat_id);

    CREATE TABLE IF NOT EXISTS profile_preferences (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      device_class TEXT NOT NULL,
      layout_json TEXT,
      video_json TEXT,
      gamepad_map_json TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_profile_device_pref ON profile_preferences(profile_id, device_class);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY NOT NULL,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      details TEXT,
      created_at INTEGER NOT NULL
    );
  `);

  // Idempotent migration: add profile_role ('admin' | 'regular' | 'kids') to existing DBs
  const profileCols = sqlite.prepare('PRAGMA table_info(profiles)').all() as Array<{
    name: string;
  }>;
  if (!profileCols.some((col) => col.name === 'profile_role')) {
    sqlite.exec(`ALTER TABLE profiles ADD COLUMN profile_role TEXT NOT NULL DEFAULT 'regular';`);
    // Mark existing kid-locked profiles as 'kids'
    sqlite.exec(`UPDATE profiles SET profile_role = 'kids' WHERE is_kid_locked = 1;`);
    // Promote each admin user's earliest non-kid profile to 'admin'
    sqlite.exec(`
      UPDATE profiles
      SET profile_role = 'admin'
      WHERE id IN (
        SELECT p.id
        FROM profiles p
        INNER JOIN users u ON u.id = p.owner_user_id
        WHERE u.role = 'admin'
          AND p.is_kid_locked = 0
          AND p.created_at = (
            SELECT MIN(p2.created_at)
            FROM profiles p2
            WHERE p2.owner_user_id = p.owner_user_id AND p2.is_kid_locked = 0
          )
      );
    `);
  }
}
