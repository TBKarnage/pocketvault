import path from 'node:path';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  host: string;
  romsDir: string;
  modsDir: string;
  savesDir: string;
  dataDir: string;
  publicDir: string;
  authMode: 'cloudflare' | 'dev';
  cfTeamDomain: string;
  cfAudTag: string;
  adminEmails: string[];
  devUserEmail: string;
  scanOnStartup: boolean;
  scanIntervalMinutes: number;
  maxModUploadBytes: number;
  maxSaveUploadBytes: number;
  fetchExternalArtwork: boolean;
}

const isProd = process.env.NODE_ENV === 'production';
const defaultRoot = isProd ? '/' : path.resolve(process.cwd(), '../.local-data');

export const config: AppConfig = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  romsDir: path.resolve(process.env.ROMS_DIR || (isProd ? '/roms' : path.join(defaultRoot, 'roms'))),
  modsDir: path.resolve(process.env.MODS_DIR || (isProd ? '/mods' : path.join(defaultRoot, 'mods'))),
  savesDir: path.resolve(process.env.SAVES_DIR || (isProd ? '/saves' : path.join(defaultRoot, 'saves'))),
  dataDir: path.resolve(process.env.DATA_DIR || (isProd ? '/data' : path.join(defaultRoot, 'data'))),
  publicDir: path.resolve(
    process.env.PUBLIC_DIR ||
      (isProd ? '/app/public' : path.resolve(process.cwd(), '../client/dist')),
  ),
  authMode: (process.env.AUTH_MODE === 'cloudflare' ? 'cloudflare' : 'dev') as 'cloudflare' | 'dev',
  cfTeamDomain: (process.env.CF_TEAM_DOMAIN || '').replace(/\/+$/, ''),
  cfAudTag: process.env.CF_AUD_TAG || '',
  adminEmails: (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  devUserEmail: (process.env.DEV_USER_EMAIL || 'admin@pocketvault.local').trim().toLowerCase(),
  scanOnStartup: process.env.SCAN_ON_STARTUP !== 'false',
  scanIntervalMinutes: Math.max(0, Number(process.env.SCAN_INTERVAL_MINUTES || 360)),
  maxModUploadBytes: 32 * 1024 * 1024, // 32 MB
  maxSaveUploadBytes: 32 * 1024 * 1024, // 32 MB
  fetchExternalArtwork: process.env.FETCH_EXTERNAL_ARTWORK !== 'false',
};
