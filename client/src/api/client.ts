import type { PatchFormat, SystemDefinition } from '@shared/systems.config';

export interface AuthUserDto {
  id: string;
  email: string;
  role: 'admin' | 'member';
}

export type ProfileRole = 'admin' | 'regular' | 'kids';

export interface ProfileDto {
  id: string;
  ownerUserId: string;
  displayName: string;
  avatarKey: string;
  accentColor: string;
  profileRole: ProfileRole;
  isKidLocked: boolean;
  allowCheatsWhenLocked: boolean;
  hasPin: boolean;
  storageMode: 'server' | 'local' | 'hybrid';
  createdAt: number;
}

export interface AuthMeResponse {
  user: AuthUserDto;
  authMode: 'cloudflare' | 'dev';
  profiles: ProfileDto[];
}

export interface SystemWithCountDto extends SystemDefinition {
  gameCount: number;
}

export interface GameSummaryDto {
  id: string;
  systemId: string;
  fileName: string;
  sizeBytes: number;
  crc32: string;
  sha1: string;
  title: string;
  genre: string;
  releaseYear: number | null;
  developer: string | null;
  hasBoxArt: boolean;
  hasCartArt: boolean;
  metadataLocked: boolean;
  modCount: number;
  isFavorite: boolean;
  lastPlayedAt: number | null;
  lastModId: string | null;
  playTimeSeconds: number;
  latestSaveId: string | null;
  latestSaveThumbnailUrl: string | null;
  latestSaveUpdatedAt: number | null;
}

export interface ContinuePlayingDto {
  id: string;
  systemId: string;
  title: string;
  lastPlayedAt: number;
  lastModId: string | null;
  hasBoxArt: boolean;
  hasCartArt: boolean;
  latestSaveId: string | null;
  latestSaveLabel: string | null;
  latestSaveThumbnailUrl: string | null;
}

export interface ModDto {
  id: string;
  gameId: string;
  name: string;
  description: string;
  patchFormat: PatchFormat;
  fileSize: number;
  uploadedBy: string;
  createdAt: number;
}

export interface CheatDto {
  id: string;
  gameId: string;
  source: 'libretro_db' | 'custom';
  name: string;
  format: string;
  code: string;
  requiresReboot: boolean;
  createdBy: string;
  enabled: boolean;
}

export interface SaveSlotDto {
  id: string;
  profileId: string;
  gameId: string;
  modId: string | null;
  saveType: 'sram' | 'state' | 'autosave';
  slotIndex: number | null;
  customLabel: string | null;
  sizeBytes: number;
  updatedAt: number;
  hasThumbnail: boolean;
  thumbnailUrl: string | null;
  source?: 'server' | 'local';
}

export interface GameDetailResponse {
  game: GameSummaryDto;
  mods: ModDto[];
  cheats: CheatDto[];
  saves: SaveSlotDto[];
}

export interface ScanStatusDto {
  isScanning: boolean;
  lastScanStartedAt: number | null;
  lastScanCompletedAt: number | null;
  filesFound: number;
  gamesAdded: number;
  gamesUpdated: number;
  gamesRemoved: number;
  errors: string[];
}

export interface ArtworkSyncStatusDto {
  isSyncing: boolean;
  lastSyncStartedAt: number | null;
  lastSyncCompletedAt: number | null;
  totalChecked: number;
  artworkFound: number;
  stillMissing: number;
  missingTitles: string[];
  errors: string[];
}

export interface AuditLogDto {
  id: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  details: string | null;
  createdAt: number;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    let code = 'HTTP_ERROR';
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      code = data.error || code;
      message = data.message || message;
    } catch {
      // ignore json parse failure
    }
    throw new ApiError(res.status, code, message);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getAuthMe: () => requestJson<AuthMeResponse>('/api/auth/me'),

  getProfiles: () => requestJson<{ profiles: ProfileDto[] }>('/api/profiles'),

  createProfile: (body: {
    displayName: string;
    avatarKey: string;
    accentColor: string;
    profileRole: ProfileRole;
    isKidLocked?: boolean;
    allowCheatsWhenLocked?: boolean;
    pin?: string | null;
    storageMode?: 'server' | 'local' | 'hybrid';
  }) =>
    requestJson<ProfileDto>('/api/profiles', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateProfile: (
    id: string,
    body: {
      displayName?: string;
      avatarKey?: string;
      accentColor?: string;
      profileRole?: ProfileRole;
      isKidLocked?: boolean;
      allowCheatsWhenLocked?: boolean;
      pin?: string | null;
      clearPin?: boolean;
      storageMode?: 'server' | 'local' | 'hybrid';
    },
  ) =>
    requestJson<ProfileDto>(`/api/profiles/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteProfile: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/profiles/${id}`, {
      method: 'DELETE',
    }),

  verifyProfilePin: (id: string, pin: string) =>
    requestJson<{ valid: boolean }>(`/api/profiles/${id}/verify-pin`, {
      method: 'POST',
      body: JSON.stringify({ pin }),
    }),

  getSystems: () => requestJson<{ systems: SystemWithCountDto[] }>('/api/systems'),

  getGames: (params: {
    system?: string;
    genre?: string;
    q?: string;
    favorite?: boolean;
    recent?: boolean;
    modded?: boolean;
    profileId?: string;
    sort?: string;
  }) => {
    const sp = new URLSearchParams();
    if (params.system && params.system !== 'all') sp.set('system', params.system);
    if (params.genre && params.genre !== 'all') sp.set('genre', params.genre);
    if (params.q) sp.set('q', params.q);
    if (params.favorite) sp.set('favorite', 'true');
    if (params.recent) sp.set('recent', 'true');
    if (params.modded) sp.set('modded', 'true');
    if (params.profileId) sp.set('profileId', params.profileId);
    if (params.sort) sp.set('sort', params.sort);
    return requestJson<{
      games: GameSummaryDto[];
      genres: string[];
      continuePlaying: ContinuePlayingDto[];
    }>(`/api/games?${sp.toString()}`);
  },

  getGameDetail: (gameId: string, profileId?: string) => {
    const sp = profileId ? `?profileId=${encodeURIComponent(profileId)}` : '';
    return requestJson<GameDetailResponse>(`/api/games/${gameId}${sp}`);
  },

  fetchRomBuffer: async (gameId: string): Promise<{ buffer: Uint8Array; fileName: string }> => {
    const res = await fetch(`/api/games/${gameId}/rom`, { credentials: 'include' });
    if (!res.ok) throw new ApiError(res.status, 'ROM_FETCH_FAILED', 'Failed to download ROM file.');
    const rawHeader = res.headers.get('X-Rom-Filename');
    const fileName = rawHeader ? decodeURIComponent(rawHeader) : `${gameId}.gba`;
    const buf = new Uint8Array(await res.arrayBuffer());
    return { buffer: buf, fileName };
  },

  updateGameMetadata: (gameId: string, formData: FormData) =>
    requestJson<GameSummaryDto>(`/api/games/${gameId}/metadata`, {
      method: 'PATCH',
      body: formData,
    }),

  updateGameStats: (
    profileId: string,
    gameId: string,
    body: {
      isFavorite?: boolean;
      touchLastPlayed?: boolean;
      lastModId?: string | null;
      addPlayTimeSeconds?: number;
    },
  ) =>
    requestJson<unknown>(`/api/profiles/${profileId}/stats/${gameId}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Mods
  getMods: (gameId: string) => requestJson<{ mods: ModDto[] }>(`/api/games/${gameId}/mods`),

  uploadMod: (gameId: string, formData: FormData) =>
    requestJson<ModDto>(`/api/games/${gameId}/mods`, {
      method: 'POST',
      body: formData,
    }),

  fetchModBuffer: async (modId: string): Promise<{ buffer: Uint8Array; format: PatchFormat }> => {
    const res = await fetch(`/api/mods/${modId}/download`, { credentials: 'include' });
    if (!res.ok) throw new ApiError(res.status, 'MOD_FETCH_FAILED', 'Failed to download patch file.');
    const format = (res.headers.get('X-Patch-Format') || 'ips') as PatchFormat;
    return { buffer: new Uint8Array(await res.arrayBuffer()), format };
  },

  deleteMod: (modId: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/mods/${modId}`, {
      method: 'DELETE',
    }),

  // Saves
  getSaves: (profileId: string, gameId: string, modId?: string | null) => {
    const sp = new URLSearchParams({ gameId });
    sp.set('modId', modId ?? 'vanilla');
    return requestJson<{ saves: SaveSlotDto[] }>(`/api/profiles/${profileId}/saves?${sp.toString()}`);
  },

  fetchSaveFile: async (saveId: string): Promise<Uint8Array> => {
    const res = await fetch(`/api/saves/${saveId}/file`, { credentials: 'include' });
    if (!res.ok) throw new ApiError(res.status, 'SAVE_FETCH_FAILED', 'Failed to load save file.');
    return new Uint8Array(await res.arrayBuffer());
  },

  uploadSave: (profileId: string, formData: FormData) =>
    requestJson<SaveSlotDto>(`/api/profiles/${profileId}/saves`, {
      method: 'PUT',
      body: formData,
    }),

  renameSave: (saveId: string, customLabel: string | null) =>
    requestJson<SaveSlotDto>(`/api/saves/${saveId}`, {
      method: 'PATCH',
      body: JSON.stringify({ customLabel }),
    }),

  deleteSave: (saveId: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/saves/${saveId}`, {
      method: 'DELETE',
    }),

  // Cheats
  getCheats: (gameId: string, profileId?: string) => {
    const sp = profileId ? `?profileId=${encodeURIComponent(profileId)}` : '';
    return requestJson<{ cheats: CheatDto[] }>(`/api/games/${gameId}/cheats${sp}`);
  },

  addCustomCheat: (
    gameId: string,
    body: { name: string; format: string; code: string; requiresReboot: boolean },
  ) =>
    requestJson<CheatDto>(`/api/games/${gameId}/cheats`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  importChtCheats: (gameId: string, content: string) =>
    requestJson<{ ok: boolean; imported: number }>(`/api/games/${gameId}/cheats/import`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    }),

  toggleCheat: (profileId: string, cheatId: string, enabled: boolean) =>
    requestJson<{ ok: boolean; cheatId: string; enabled: boolean }>(
      `/api/profiles/${profileId}/cheats/${cheatId}`,
      {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      },
    ),

  deleteCheat: (cheatId: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/cheats/${cheatId}`, {
      method: 'DELETE',
    }),

  // Preferences
  getPreferences: (profileId: string, deviceClass: 'desktop' | 'tablet' | 'mobile' | 'tv') =>
    requestJson<{
      profileId: string;
      deviceClass: 'desktop' | 'tablet' | 'mobile' | 'tv';
      layoutJson: Record<string, unknown> | null;
      videoJson: Record<string, unknown> | null;
      gamepadMapJson: Record<string, unknown> | null;
      updatedAt: number | null;
    }>(`/api/profiles/${profileId}/preferences?deviceClass=${deviceClass}`),

  savePreferences: (
    profileId: string,
    body: {
      deviceClass: 'desktop' | 'tablet' | 'mobile' | 'tv';
      layoutJson?: unknown;
      videoJson?: unknown;
      gamepadMapJson?: unknown;
    },
  ) =>
    requestJson<{ ok: boolean; updatedAt: number }>(`/api/profiles/${profileId}/preferences`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  // Admin
  triggerScan: (sync = false) =>
    requestJson<{ status: ScanStatusDto; message?: string }>(
      `/api/admin/scan${sync ? '?sync=true' : ''}`,
      { method: 'POST' },
    ),

  getScanStatus: () => requestJson<{ status: ScanStatusDto }>('/api/admin/scan/status'),

  triggerArtworkSync: (sync = true, refresh = true) =>
    requestJson<{ status: ArtworkSyncStatusDto; message?: string }>(
      `/api/admin/artwork/sync?sync=${sync ? 'true' : 'false'}&refresh=${refresh ? 'true' : 'false'}`,
      { method: 'POST' },
    ),

  getAdminAudit: () => requestJson<{ logs: AuditLogDto[] }>('/api/admin/audit'),

  getAdminStats: () =>
    requestJson<{
      authMode: 'cloudflare' | 'dev';
      romsDir: string;
      counts: {
        games: number;
        missingArtwork: number;
        profiles: number;
        saves: number;
        saveBytes: number;
        mods: number;
        cheats: number;
      };
      scanStatus: ScanStatusDto;
      artworkSyncStatus: ArtworkSyncStatusDto;
    }>('/api/admin/stats'),
};
