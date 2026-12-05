import type { SaveSlotDto } from '../api/client';

const DB_NAME = 'pocketvault-local-saves';
const DB_VERSION = 1;
const STORE_NAME = 'saves';

export interface LocalSaveRecord {
  key: string; // `${profileId}::${gameId}::${modId || 'vanilla'}::${saveType}::${slotIndex ?? 0}`
  id: string;
  profileId: string;
  gameId: string;
  modId: string | null;
  saveType: 'sram' | 'state' | 'autosave';
  slotIndex: number | null;
  customLabel: string | null;
  data: ArrayBuffer;
  thumbnail: Blob | null;
  sizeBytes: number;
  updatedAt: number;
}

function makeKey(
  profileId: string,
  gameId: string,
  modId: string | null,
  saveType: 'sram' | 'state' | 'autosave',
  slotIndex: number | null,
): string {
  return `${profileId}::${gameId}::${modId ?? 'vanilla'}::${saveType}::${slotIndex ?? 0}`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('byProfileGame', ['profileId', 'gameId'], { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putLocalSave(params: {
  profileId: string;
  gameId: string;
  modId: string | null;
  saveType: 'sram' | 'state' | 'autosave';
  slotIndex: number | null;
  customLabel?: string | null;
  data: Uint8Array;
  thumbnail?: Blob | null;
}): Promise<SaveSlotDto> {
  const db = await openDb();
  const key = makeKey(
    params.profileId,
    params.gameId,
    params.modId,
    params.saveType,
    params.slotIndex,
  );
  const now = Date.now();

  const existing = await new Promise<LocalSaveRecord | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result as LocalSaveRecord | undefined);
    req.onerror = () => reject(req.error);
  });

  const bufferCopy = params.data.slice().buffer;
  const record: LocalSaveRecord = {
    key,
    id: `local:${key}`,
    profileId: params.profileId,
    gameId: params.gameId,
    modId: params.modId,
    saveType: params.saveType,
    slotIndex: params.slotIndex,
    customLabel:
      params.customLabel !== undefined ? params.customLabel : (existing?.customLabel ?? null),
    data: bufferCopy,
    thumbnail: params.thumbnail !== undefined ? params.thumbnail : (existing?.thumbnail ?? null),
    sizeBytes: params.data.byteLength,
    updatedAt: now,
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return recordToDto(record);
}

export async function listLocalSaves(
  profileId: string,
  gameId: string,
  modId: string | null,
): Promise<SaveSlotDto[]> {
  const db = await openDb();
  const records = await new Promise<LocalSaveRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const index = tx.objectStore(STORE_NAME).index('byProfileGame');
    const req = index.getAll([profileId, gameId]);
    req.onsuccess = () => resolve((req.result as LocalSaveRecord[]) || []);
    req.onerror = () => reject(req.error);
  });

  return records
    .filter((r) => (r.modId ?? null) === (modId ?? null))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(recordToDto);
}

export async function getLocalSaveBytes(saveId: string): Promise<Uint8Array | null> {
  const key = saveId.startsWith('local:') ? saveId.slice(6) : saveId;
  const db = await openDb();
  const record = await new Promise<LocalSaveRecord | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result as LocalSaveRecord | undefined);
    req.onerror = () => reject(req.error);
  });
  return record ? new Uint8Array(record.data) : null;
}

export async function renameLocalSave(saveId: string, customLabel: string | null): Promise<void> {
  const key = saveId.startsWith('local:') ? saveId.slice(6) : saveId;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => {
      const rec = req.result as LocalSaveRecord | undefined;
      if (rec) {
        rec.customLabel = customLabel;
        store.put(rec);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteLocalSave(saveId: string): Promise<void> {
  const key = saveId.startsWith('local:') ? saveId.slice(6) : saveId;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function recordToDto(rec: LocalSaveRecord): SaveSlotDto {
  return {
    id: rec.id,
    profileId: rec.profileId,
    gameId: rec.gameId,
    modId: rec.modId,
    saveType: rec.saveType,
    slotIndex: rec.slotIndex,
    customLabel: rec.customLabel,
    sizeBytes: rec.sizeBytes,
    updatedAt: rec.updatedAt,
    hasThumbnail: Boolean(rec.thumbnail),
    thumbnailUrl: rec.thumbnail ? URL.createObjectURL(rec.thumbnail) : null,
    source: 'local',
  };
}
