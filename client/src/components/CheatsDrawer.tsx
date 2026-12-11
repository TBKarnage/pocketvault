import { useMemo, useRef, useState } from 'react';
import {
  FileUp,
  Plus,
  PowerOff,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getSystemById } from '@shared/systems.config';
import { api, type CheatDto, type ProfileDto } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { useNavBackHandler } from '../input/SpatialNavProvider';

interface CheatsDrawerProps {
  gameId: string;
  systemId: string;
  profile: ProfileDto;
  cheats: CheatDto[];
  isAdmin: boolean;
  isLiveInGame?: boolean;
  onCheatsChanged: (updated: CheatDto[]) => void;
  onApplyAndRestart?: () => void;
  onClose: () => void;
}

export function CheatsDrawer({
  gameId,
  systemId,
  profile,
  cheats,
  isAdmin,
  isLiveInGame = false,
  onCheatsChanged,
  onApplyAndRestart,
  onClose,
}: CheatsDrawerProps) {
  const addToast = useAppStore((s) => s.addToast);
  const sys = getSystemById(systemId);
  const formats = sys?.cheatFormats ?? ['GameShark', 'ActionReplay', 'CodeBreaker', 'GameGenie'];

  const [search, setSearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [format, setFormat] = useState(formats[0] || 'GameShark');
  const [code, setCode] = useState('');
  const [requiresReboot, setRequiresReboot] = useState(false);
  const [saving, setSaving] = useState(false);
  const chtInputRef = useRef<HTMLInputElement | null>(null);

  useNavBackHandler(() => {
    if (showAddForm) {
      setShowAddForm(false);
      return;
    }
    onClose();
  }, true);

  const cheatsDisabledByLock = profile.isKidLocked && !profile.allowCheatsWhenLocked && !isAdmin;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cheats;
    return cheats.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.format.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q),
    );
  }, [cheats, search]);

  const enabledCount = cheats.filter((c) => c.enabled).length;
  const hasRebootCheatEnabled = cheats.some((c) => c.enabled && c.requiresReboot);

  const handleToggle = async (cheat: CheatDto) => {
    if (cheatsDisabledByLock) return;
    const nextEnabled = !cheat.enabled;
    const optimistic = cheats.map((c) =>
      c.id === cheat.id ? { ...c, enabled: nextEnabled } : c,
    );
    onCheatsChanged(optimistic);
    try {
      await api.toggleCheat(profile.id, cheat.id, nextEnabled);
    } catch {
      onCheatsChanged(cheats);
      addToast({ type: 'error', title: 'Failed to update cheat state' });
    }
  };

  const handleDisableAll = async () => {
    const active = cheats.filter((c) => c.enabled);
    if (active.length === 0) return;
    const updated = cheats.map((c) => ({ ...c, enabled: false }));
    onCheatsChanged(updated);
    try {
      await Promise.all(active.map((c) => api.toggleCheat(profile.id, c.id, false)));
      addToast({ type: 'info', title: 'All cheats disabled' });
    } catch {
      addToast({ type: 'error', title: 'Could not disable all cheats' });
    }
  };

  const handleAddCheat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !code.trim()) return;
    setSaving(true);
    try {
      const created = await api.addCustomCheat(gameId, {
        name: name.trim(),
        format,
        code: code.trim(),
        requiresReboot,
      });
      // Auto-enable newly added custom cheat for convenience
      await api.toggleCheat(profile.id, created.id, true);
      onCheatsChanged([...cheats, { ...created, enabled: true }]);
      setName('');
      setCode('');
      setRequiresReboot(false);
      setShowAddForm(false);
      addToast({ type: 'success', title: 'Cheat added & enabled', detail: created.name });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Failed to add cheat',
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCheat = async (cheat: CheatDto) => {
    try {
      await api.deleteCheat(cheat.id);
      onCheatsChanged(cheats.filter((c) => c.id !== cheat.id));
      addToast({ type: 'info', title: 'Cheat deleted', detail: cheat.name });
    } catch {
      addToast({ type: 'error', title: 'Failed to delete cheat' });
    }
  };

  const handleImportCht = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await api.importChtCheats(gameId, text);
      const refreshed = await api.getCheats(gameId, profile.id);
      onCheatsChanged(refreshed.cheats);
      addToast({
        type: 'success',
        title: `Imported ${res.imported} cheats`,
        detail: file.name,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Cheat import failed',
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      if (chtInputRef.current) chtInputRef.current.value = '';
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex justify-end bg-slate-950/70 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isLiveInGame ? 'Live Cheats' : 'Pre-Game Cheats'}
        data-nav-scope="modal"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-slate-700/70 bg-slate-900 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-indigo-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                {isLiveInGame ? 'Live Cheats' : 'Pre-Game Cheats'}
              </h2>
              <p className="text-xs text-slate-400">
                {enabledCount} active · {cheats.length} available
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close cheats drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Controls bar */}
        <div className="space-y-2.5 border-b border-slate-800 p-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search cheats or codes..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950/70 py-2 pl-9 pr-3 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!cheatsDisabledByLock && (
              <>
                <button
                  type="button"
                  onClick={() => setShowAddForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Custom Code
                </button>
                <button
                  type="button"
                  onClick={() => chtInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  <FileUp className="h-3.5 w-3.5" /> Import .cht
                </button>
                <input
                  ref={chtInputRef}
                  type="file"
                  accept=".cht,.txt"
                  onChange={handleImportCht}
                  className="hidden"
                />
              </>
            )}

            {enabledCount > 0 && (
              <button
                type="button"
                onClick={handleDisableAll}
                className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/50"
              >
                <PowerOff className="h-3.5 w-3.5" /> Disable All
              </button>
            )}
          </div>

          {isLiveInGame && hasRebootCheatEnabled && onApplyAndRestart && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
              <span>One or more active cheats require a restart to take effect.</span>
              <button
                type="button"
                onClick={onApplyAndRestart}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 font-semibold text-slate-950 hover:bg-amber-400"
              >
                <RefreshCw className="h-3 w-3" /> Apply & Restart
              </button>
            </div>
          )}
        </div>

        {/* Add Custom Cheat Form */}
        {showAddForm && (
          <form onSubmit={handleAddCheat} className="space-y-3 border-b border-slate-800 bg-slate-950/50 p-4">
            <div className="flex items-center gap-2">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Cheat label (e.g. Infinite Rare Candies)"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:border-indigo-500 focus:outline-none"
              >
                {formats.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>

            <textarea
              required
              rows={3}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Paste single or multi-line code (e.g. 82025840 0044)"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />

            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={requiresReboot}
                  onChange={(e) => setRequiresReboot(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                />
                Requires reboot (ROM patch)
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save & Enable'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Cheat List */}
        <div className="flex-1 overflow-y-auto p-4">
          {cheatsDisabledByLock ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-sm text-slate-400">
              Cheats are disabled for this Kid-Locked profile.
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center">
              <p className="text-sm font-medium text-slate-300">No cheats found</p>
              <p className="mt-1 text-xs text-slate-500">
                Add a custom GameShark/ActionReplay/CodeBreaker/GameGenie code or import a Libretro{' '}
                <code className="text-slate-300">.cht</code> file.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((cheat) => (
                <div
                  key={cheat.id}
                  className={`flex items-start justify-between gap-3 rounded-xl border p-3 transition ${
                    cheat.enabled
                      ? 'border-indigo-500/50 bg-indigo-950/25'
                      : 'border-slate-800 bg-slate-950/40'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-white">{cheat.name}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                        {cheat.format}
                      </span>
                      {cheat.requiresReboot && (
                        <span className="rounded bg-amber-900/50 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                          Takes effect on restart
                        </span>
                      )}
                    </div>
                    <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] text-slate-400">
                      {cheat.code}
                    </pre>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {(cheat.source === 'custom' || isAdmin) && !profile.isKidLocked && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteCheat(cheat)}
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                        aria-label={`Delete cheat ${cheat.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      role="switch"
                      aria-checked={cheat.enabled}
                      onClick={() => void handleToggle(cheat)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                        cheat.enabled ? 'bg-indigo-500' : 'bg-slate-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                          cheat.enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
