import { api, type ProfileDto, type SaveSlotDto } from '../api/client';
import {
  deleteLocalSave,
  getLocalSaveBytes,
  listLocalSaves,
  putLocalSave,
  renameLocalSave,
} from './localSaves';

/**
 * Orchestrates saves across Server Sync, Local Browser Only (IndexedDB),
 * and Hybrid (Server + Local Offline Cache) storage modes.
 */
export async function listProfileSaves(
  profile: ProfileDto,
  gameId: string,
  modId: string | null,
): Promise<SaveSlotDto[]> {
  if (profile.storageMode === 'local') {
    return listLocalSaves(profile.id, gameId, modId);
  }

  try {
    const res = await api.getSaves(profile.id, gameId, modId);
    const serverSaves = res.saves.map((s) => ({ ...s, source: 'server' as const }));
    if (profile.storageMode === 'server') {
      return serverSaves;
    }

    // Hybrid: merge server saves with any newer/offline-only local saves
    const localSaves = await listLocalSaves(profile.id, gameId, modId);
    const bySlotKey = new Map<string, SaveSlotDto>();
    for (const s of serverSaves) {
      bySlotKey.set(`${s.saveType}:${s.slotIndex ?? 0}`, s);
    }
    for (const loc of localSaves) {
      const k = `${loc.saveType}:${loc.slotIndex ?? 0}`;
      const existing = bySlotKey.get(k);
      if (!existing || loc.updatedAt > existing.updatedAt) {
        bySlotKey.set(k, loc);
      }
    }
    return Array.from(bySlotKey.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (err) {
    if (profile.storageMode === 'hybrid') {
      return listLocalSaves(profile.id, gameId, modId);
    }
    throw err;
  }
}

export async function downloadSaveBytes(save: SaveSlotDto): Promise<Uint8Array> {
  if (save.id.startsWith('local:') || save.source === 'local') {
    const bytes = await getLocalSaveBytes(save.id);
    if (!bytes) throw new Error('Local save data not found in IndexedDB.');
    return bytes;
  }
  return api.fetchSaveFile(save.id);
}

export async function persistSave(params: {
  profile: ProfileDto;
  gameId: string;
  modId: string | null;
  saveType: 'sram' | 'state' | 'autosave';
  slotIndex: number | null;
  customLabel?: string | null;
  data: Uint8Array;
  thumbnail?: Blob | null;
}): Promise<SaveSlotDto> {
  const mode = params.profile.storageMode;

  if (mode === 'local' || mode === 'hybrid') {
    await putLocalSave({
      profileId: params.profile.id,
      gameId: params.gameId,
      modId: params.modId,
      saveType: params.saveType,
      slotIndex: params.slotIndex,
      customLabel: params.customLabel,
      data: params.data,
      thumbnail: params.thumbnail,
    });
  }

  if (mode === 'local') {
    const all = await listLocalSaves(params.profile.id, params.gameId, params.modId);
    const match = all.find(
      (s) => s.saveType === params.saveType && (s.slotIndex ?? null) === (params.slotIndex ?? null),
    );
    if (!match) throw new Error('Failed to store save in browser IndexedDB.');
    return match;
  }

  const fd = new FormData();
  fd.append('gameId', params.gameId);
  if (params.modId) fd.append('modId', params.modId);
  fd.append('saveType', params.saveType);
  if (params.slotIndex !== null) fd.append('slotIndex', String(params.slotIndex));
  if (params.customLabel !== undefined && params.customLabel !== null) {
    fd.append('customLabel', params.customLabel);
  }
  fd.append(
    'file',
    new Blob([params.data.slice().buffer], { type: 'application/octet-stream' }),
    params.saveType === 'sram' ? 'battery.sav' : 'state.bin',
  );
  if (params.thumbnail) {
    fd.append('thumbnail', params.thumbnail, 'thumbnail.png');
  }

  try {
    const saved = await api.uploadSave(params.profile.id, fd);
    return { ...saved, source: 'server' };
  } catch (err) {
    if (mode === 'hybrid') {
      const localList = await listLocalSaves(params.profile.id, params.gameId, params.modId);
      const fallback = localList.find(
        (s) =>
          s.saveType === params.saveType && (s.slotIndex ?? null) === (params.slotIndex ?? null),
      );
      if (fallback) return fallback;
    }
    throw err;
  }
}

export async function renameSaveSlot(
  save: SaveSlotDto,
  customLabel: string | null,
): Promise<void> {
  if (save.id.startsWith('local:') || save.source === 'local') {
    await renameLocalSave(save.id, customLabel);
    return;
  }
  await api.renameSave(save.id, customLabel);
}

export async function removeSaveSlot(save: SaveSlotDto): Promise<void> {
  if (save.id.startsWith('local:') || save.source === 'local') {
    await deleteLocalSave(save.id);
    return;
  }
  await api.deleteSave(save.id);
}
