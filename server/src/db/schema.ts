import { sqliteTable, text, integer, uniqueIndex, index } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  role: text('role', { enum: ['admin', 'member'] }).notNull().default('member'),
  createdAt: integer('created_at').notNull(),
});

export const profiles = sqliteTable('profiles', {
  id: text('id').primaryKey(),
  ownerUserId: text('owner_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  displayName: text('display_name').notNull(),
  avatarKey: text('avatar_key').notNull().default('gameboy'),
  accentColor: text('accent_color').notNull().default('#6366f1'),
  profileRole: text('profile_role', { enum: ['admin', 'regular', 'kids'] })
    .notNull()
    .default('regular'),
  isKidLocked: integer('is_kid_locked', { mode: 'boolean' }).notNull().default(false),
  allowCheatsWhenLocked: integer('allow_cheats_when_locked', { mode: 'boolean' })
    .notNull()
    .default(true),
  pinHash: text('pin_hash'),
  storageMode: text('storage_mode', { enum: ['server', 'local', 'hybrid'] })
    .notNull()
    .default('server'),
  createdAt: integer('created_at').notNull(),
});

export const games = sqliteTable(
  'games',
  {
    id: text('id').primaryKey(),
    systemId: text('system_id').notNull(),
    relPath: text('rel_path').notNull().unique(),
    zipEntryName: text('zip_entry_name'),
    fileName: text('file_name').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    crc32: text('crc32').notNull(),
    sha1: text('sha1').notNull(),
    title: text('title').notNull(),
    genre: text('genre').notNull().default('Action'),
    releaseYear: integer('release_year'),
    developer: text('developer'),
    boxArtPath: text('box_art_path'),
    cartArtPath: text('cart_art_path'),
    metadataLocked: integer('metadata_locked', { mode: 'boolean' }).notNull().default(false),
    lastScannedAt: integer('last_scanned_at').notNull(),
  },
  (table) => [
    index('idx_games_system').on(table.systemId),
    index('idx_games_crc32').on(table.crc32),
  ],
);

export const profileGameStats = sqliteTable(
  'profile_game_stats',
  {
    id: text('id').primaryKey(),
    profileId: text('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    isFavorite: integer('is_favorite', { mode: 'boolean' }).notNull().default(false),
    lastPlayedAt: integer('last_played_at'),
    lastModId: text('last_mod_id'),
    playTimeSeconds: integer('play_time_seconds').notNull().default(0),
  },
  (table) => [uniqueIndex('uq_profile_game_stats').on(table.profileId, table.gameId)],
);

export const mods = sqliteTable(
  'mods',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    patchFormat: text('patch_format', { enum: ['ips', 'bps', 'ups', 'xdelta'] }).notNull(),
    filePath: text('file_path').notNull(),
    fileSize: integer('file_size').notNull(),
    uploadedBy: text('uploaded_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_mods_game').on(table.gameId)],
);

export const saves = sqliteTable(
  'saves',
  {
    id: text('id').primaryKey(),
    profileId: text('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    modId: text('mod_id').references(() => mods.id, { onDelete: 'set null' }),
    saveType: text('save_type', { enum: ['sram', 'state', 'autosave'] }).notNull(),
    slotIndex: integer('slot_index'),
    customLabel: text('custom_label'),
    filePath: text('file_path').notNull(),
    thumbnailPath: text('thumbnail_path'),
    sizeBytes: integer('size_bytes').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_saves_profile_game').on(table.profileId, table.gameId),
    index('idx_saves_updated').on(table.updatedAt),
  ],
);

export const cheats = sqliteTable(
  'cheats',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    source: text('source', { enum: ['libretro_db', 'custom'] }).notNull().default('custom'),
    name: text('name').notNull(),
    format: text('format').notNull(),
    code: text('code').notNull(),
    requiresReboot: integer('requires_reboot', { mode: 'boolean' }).notNull().default(false),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_cheats_game').on(table.gameId)],
);

export const profileCheatStates = sqliteTable(
  'profile_cheat_states',
  {
    id: text('id').primaryKey(),
    profileId: text('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    cheatId: text('cheat_id')
      .notNull()
      .references(() => cheats.id, { onDelete: 'cascade' }),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [uniqueIndex('uq_profile_cheat').on(table.profileId, table.cheatId)],
);

export const profilePreferences = sqliteTable(
  'profile_preferences',
  {
    id: text('id').primaryKey(),
    profileId: text('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    deviceClass: text('device_class', { enum: ['desktop', 'tablet', 'mobile', 'tv'] }).notNull(),
    layoutJson: text('layout_json'),
    videoJson: text('video_json'),
    gamepadMapJson: text('gamepad_map_json'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [uniqueIndex('uq_profile_device_pref').on(table.profileId, table.deviceClass)],
);

export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  actorEmail: text('actor_email').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id'),
  details: text('details'),
  createdAt: integer('created_at').notNull(),
});
