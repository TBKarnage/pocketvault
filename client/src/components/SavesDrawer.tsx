import { useState } from 'react';
import {
  Check,
  Cloud,
  Download,
  HardDrive,
  Pencil,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { ProfileDto, SaveSlotDto } from '../api/client';
import { useNavBackHandler } from '../input/SpatialNavProvider';

interface SavesDrawerProps {
  profile: ProfileDto;
  isAdmin: boolean;
  modName: string | null;
  saves: SaveSlotDto[];
  busySlot: number | null;
  onSaveToSlot: (slotIndex: number) => Promise<void>;
  onLoadSave: (save: SaveSlotDto) => Promise<void>;
  onRenameSave: (save: SaveSlotDto, label: string | null) => Promise<void>;
  onDeleteSave: (save: SaveSlotDto) => Promise<void>;
  onClose: () => void;
}

export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  const d = new Date(timestamp);
  const today = new Date();
  const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) {
    return `Today, ${timeStr}`;
  }
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) {
    return `Yesterday, ${timeStr}`;
  }
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`;
}

export function SavesDrawer({
  profile,
  isAdmin,
  modName,
  saves,
  busySlot,
  onSaveToSlot,
  onLoadSave,
  onRenameSave,
  onDeleteSave,
  onClose,
}: SavesDrawerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');

  useNavBackHandler(() => {
    if (editingId) {
      setEditingId(null);
      return;
    }
    onClose();
  }, true);

  const autoSave = saves.find((s) => s.saveType === 'autosave');
  const sramSave = saves.find((s) => s.saveType === 'sram');
  const slotMap = new Map<number, SaveSlotDto>();
  for (const s of saves) {
    if (s.saveType === 'state' && s.slotIndex !== null) {
      slotMap.set(s.slotIndex, s);
    }
  }

  const canDelete = !profile.isKidLocked || isAdmin;

  const commitRename = async (sv: SaveSlotDto) => {
    await onRenameSave(sv, draftLabel.trim() || null);
    setEditingId(null);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex justify-end bg-slate-950/70 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Save States & Battery"
        data-nav-scope="modal"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-slate-700/70 bg-slate-900 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-white">Save States & Battery</h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold text-white"
                style={{ backgroundColor: `${profile.accentColor}33`, border: `1px solid ${profile.accentColor}66` }}
              >
                {profile.displayName}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                {profile.storageMode === 'local' ? (
                  <>
                    <HardDrive className="h-3 w-3" /> Local Browser
                  </>
                ) : (
                  <>
                    <Cloud className="h-3 w-3" />{' '}
                    {profile.storageMode === 'hybrid' ? 'Hybrid Sync' : 'Server Sync'}
                  </>
                )}
              </span>
              {modName && (
                <span className="rounded-full bg-fuchsia-950/60 px-2 py-0.5 text-[11px] font-medium text-fuchsia-200 border border-fuchsia-700/40">
                  Mod: {modName}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close saves drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* Battery Save info */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-300">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200">In-Game Battery Save (.sav)</span>
              <span className="text-slate-400">
                {sramSave ? `Synced ${formatRelativeTime(sramSave.updatedAt)}` : 'Auto-syncs on save'}
              </span>
            </div>
          </div>

          {/* Auto-Save Slot */}
          {autoSave && (
            <div className="rounded-xl border border-indigo-500/35 bg-indigo-950/20 p-3">
              <div className="flex gap-3">
                <div className="h-16 w-24 shrink-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-950">
                  {autoSave.thumbnailUrl ? (
                    <img
                      src={autoSave.thumbnailUrl}
                      alt="Auto-Save preview"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[10px] text-slate-500">
                      AUTO
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                      Auto-Save
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {formatRelativeTime(autoSave.updatedAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    Captured automatically on exit or tab switch.
                  </p>
                  <button
                    type="button"
                    onClick={() => void onLoadSave(autoSave)}
                    className="mt-2 inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    <Download className="h-3 w-3" /> Load Auto-Save
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Manual Slots 1–8 */}
          <div className="space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Manual Slots (1–8)
            </p>
            {[1, 2, 3, 4, 5, 6, 7, 8].map((slotIdx) => {
              const sv = slotMap.get(slotIdx);
              const isBusy = busySlot === slotIdx;

              return (
                <div
                  key={slotIdx}
                  className="flex gap-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3"
                >
                  <div className="relative h-16 w-24 shrink-0 overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
                    {sv?.thumbnailUrl ? (
                      <img
                        src={sv.thumbnailUrl}
                        alt={`Slot ${slotIdx}`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs font-bold text-slate-600">
                        Slot {slotIdx}
                      </div>
                    )}
                    <span className="absolute left-1 top-1 rounded bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-200">
                      #{slotIdx}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    {sv ? (
                      <>
                        {editingId === sv.id ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              autoFocus
                              value={draftLabel}
                              onChange={(e) => setDraftLabel(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void commitRename(sv);
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              placeholder="Custom label..."
                              className="w-full rounded border border-indigo-500 bg-slate-900 px-2 py-0.5 text-xs text-white focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => void commitRename(sv)}
                              className="rounded bg-indigo-600 p-1 text-white"
                              aria-label="Save label"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-white">
                              {sv.customLabel || `Save Slot ${slotIdx}`}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(sv.id);
                                setDraftLabel(sv.customLabel || '');
                              }}
                              className="rounded p-0.5 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                              aria-label="Rename save slot"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {formatRelativeTime(sv.updatedAt)}
                        </p>
                      </>
                    ) : (
                      <div className="pt-1">
                        <p className="text-sm font-medium text-slate-500">Empty Slot {slotIdx}</p>
                        <p className="text-[11px] text-slate-600">Tap Save to capture state</p>
                      </div>
                    )}

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onSaveToSlot(slotIdx)}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-100 hover:bg-indigo-600 disabled:opacity-50"
                      >
                        <Save className="h-3 w-3" /> {isBusy ? 'Saving...' : sv ? 'Overwrite' : 'Save'}
                      </button>

                      {sv && (
                        <button
                          type="button"
                          onClick={() => void onLoadSave(sv)}
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600/85 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500"
                        >
                          <Download className="h-3 w-3" /> Load
                        </button>
                      )}

                      {sv && canDelete && (
                        <button
                          type="button"
                          onClick={() => void onDeleteSave(sv)}
                          className="ml-auto rounded-lg p-1 text-slate-500 hover:bg-rose-950/60 hover:text-rose-400"
                          aria-label={`Delete Slot ${slotIdx}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
