import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Heart,
  Layers,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getSystemById } from '@shared/systems.config';
import { api, type CheatDto, type ProfileDto, type SaveSlotDto } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { listProfileSaves, removeSaveSlot, renameSaveSlot } from '../storage/saveSync';
import { GameArtImage } from './ProceduralArt';
import { CheatsDrawer } from './CheatsDrawer';
import { formatRelativeTime } from './SavesDrawer';
import { NavHintBar, type NavHintItem } from './NavHintBar';
import { useNavAction, useNavBackHandler } from '../input/SpatialNavProvider';

interface GameDetailDrawerProps {
  gameId: string;
  profile: ProfileDto;
  isAdmin: boolean;
  onClose: () => void;
}

const GAME_DETAIL_HINTS: NavHintItem[] = [
  { gamepadKey: 'D-Pad', remoteKey: '▲▼◄►', label: 'Move' },
  { gamepadKey: 'A', remoteKey: 'OK', label: 'Select', tone: 'primary' },
  { gamepadKey: 'Start', label: 'Play / Resume' },
  { gamepadKey: 'X', label: 'Favorite', tone: 'accent' },
  { gamepadKey: 'Y', label: 'Cheats' },
  { gamepadKey: 'B', remoteKey: 'Back', label: 'Close', tone: 'danger' },
];

export function GameDetailDrawer({
  gameId,
  profile,
  isAdmin,
  onClose,
}: GameDetailDrawerProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);
  const artType = useAppStore((s) => s.artType);

  const [selectedModId, setSelectedModId] = useState<string | null>(null);
  const [showCheats, setShowCheats] = useState(false);
  const [showAddMod, setShowAddMod] = useState(false);
  const [showEditMeta, setShowEditMeta] = useState(false);

  // Add Mod form
  const [modName, setModName] = useState('');
  const [modDesc, setModDesc] = useState('');
  const [modFile, setModFile] = useState<File | null>(null);
  const [uploadingMod, setUploadingMod] = useState(false);

  // Metadata edit form
  const [metaTitle, setMetaTitle] = useState('');
  const [metaGenre, setMetaGenre] = useState('');
  const [metaYear, setMetaYear] = useState('');
  const [metaDev, setMetaDev] = useState('');
  const [boxArtFile, setBoxArtFile] = useState<File | null>(null);
  const [cartArtFile, setCartArtFile] = useState<File | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);

  // Save slot inline rename
  const [editingSaveId, setEditingSaveId] = useState<string | null>(null);
  const [saveLabelDraft, setSaveLabelDraft] = useState('');

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['gameDetail', gameId, profile.id],
    queryFn: () => api.getGameDetail(gameId, profile.id),
  });

  const { data: saves = [], refetch: refetchSaves } = useQuery({
    queryKey: ['gameSaves', profile.id, gameId, selectedModId ?? 'vanilla', profile.storageMode],
    queryFn: () => listProfileSaves(profile, gameId, selectedModId),
  });

  const [localCheats, setLocalCheats] = useState<CheatDto[]>([]);

  useEffect(() => {
    if (data) {
      setLocalCheats(data.cheats);
      setMetaTitle(data.game.title);
      setMetaGenre(data.game.genre);
      setMetaYear(data.game.releaseYear ? String(data.game.releaseYear) : '');
      setMetaDev(data.game.developer || '');
      if (data.game.lastModId && data.mods.some((m) => m.id === data.game.lastModId)) {
        setSelectedModId(data.game.lastModId);
      }
    }
  }, [data]);

  const game = data?.game;
  const sys = game ? getSystemById(game.systemId) : undefined;
  const canManageMods = !profile.isKidLocked || isAdmin;
  const canDeleteSaves = !profile.isKidLocked || isAdmin;
  const canConfigureCheats = !profile.isKidLocked || profile.allowCheatsWhenLocked || isAdmin;

  const stateSaves = saves.filter((s) => s.saveType === 'autosave' || s.saveType === 'state');
  const latestResumeSave = stateSaves[0] ?? null;
  const activeCheatCount = localCheats.filter((c) => c.enabled).length;

  const launchGame = (saveId?: string | null) => {
    const params = new URLSearchParams();
    if (selectedModId) params.set('modId', selectedModId);
    if (saveId) params.set('saveId', saveId);
    const qs = params.toString();
    navigate(`/play/${gameId}${qs ? `?${qs}` : ''}`);
  };

  const handleToggleFavorite = async () => {
    if (!game) return;
    await api.updateGameStats(profile.id, game.id, { isFavorite: !game.isFavorite });
    await refetch();
    await queryClient.invalidateQueries({ queryKey: ['games'] });
  };

  useNavBackHandler(onClose, !showCheats);
  useNavAction('START', () => launchGame(latestResumeSave?.id ?? null), !showCheats && Boolean(game));
  useNavAction('X', () => void handleToggleFavorite(), !showCheats && Boolean(game));
  useNavAction('Y', () => setShowCheats(true), !showCheats && Boolean(game) && canConfigureCheats);

  const handleUploadMod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modFile) return;
    setUploadingMod(true);
    try {
      const fd = new FormData();
      fd.append('name', modName.trim() || modFile.name);
      fd.append('description', modDesc.trim());
      fd.append('profileId', profile.id);
      fd.append('file', modFile);
      const created = await api.uploadMod(gameId, fd);
      setSelectedModId(created.id);
      setModName('');
      setModDesc('');
      setModFile(null);
      setShowAddMod(false);
      await refetch();
      await queryClient.invalidateQueries({ queryKey: ['games'] });
      addToast({ type: 'success', title: 'Mod attached', detail: created.name });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Mod upload failed',
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setUploadingMod(false);
    }
  };

  const handleDeleteMod = async (modId: string) => {
    try {
      await api.deleteMod(modId);
      if (selectedModId === modId) setSelectedModId(null);
      await refetch();
      await queryClient.invalidateQueries({ queryKey: ['games'] });
      addToast({ type: 'info', title: 'Mod removed' });
    } catch {
      addToast({ type: 'error', title: 'Failed to remove mod' });
    }
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMeta(true);
    try {
      const fd = new FormData();
      fd.append('title', metaTitle.trim());
      fd.append('genre', metaGenre.trim());
      fd.append('releaseYear', metaYear.trim());
      fd.append('developer', metaDev.trim());
      if (boxArtFile) fd.append('boxArt', boxArtFile);
      if (cartArtFile) fd.append('cartArt', cartArtFile);
      await api.updateGameMetadata(gameId, fd);
      setShowEditMeta(false);
      setBoxArtFile(null);
      setCartArtFile(null);
      await refetch();
      await queryClient.invalidateQueries({ queryKey: ['games'] });
      addToast({
        type: 'success',
        title: 'Metadata updated & locked',
        detail: 'Future ROM rescans will preserve your edits.',
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Metadata update failed',
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingMeta(false);
    }
  };

  const handleRenameSave = async (sv: SaveSlotDto) => {
    await renameSaveSlot(sv, saveLabelDraft.trim() || null);
    setEditingSaveId(null);
    await refetchSaves();
  };

  const handleDeleteSave = async (sv: SaveSlotDto) => {
    await removeSaveSlot(sv);
    await refetchSaves();
    addToast({ type: 'info', title: 'Save slot deleted' });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={game?.title || 'Game Details'}
        data-nav-scope="modal"
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-700/70 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            {sys && (
              <span className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${sys.badgeClass}`}>
                {sys.name}
              </span>
            )}
            {game?.genre && (
              <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                {game.genre}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {game && (
              <button
                type="button"
                onClick={() => void handleToggleFavorite()}
                className={`rounded-lg p-1.5 transition ${
                  game.isFavorite
                    ? 'bg-rose-500/20 text-rose-400'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
                aria-label="Toggle favorite"
              >
                <Heart className="h-4 w-4" fill={game.isFavorite ? 'currentColor' : 'none'} />
              </button>
            )}
            {isAdmin && game && (
              <button
                type="button"
                onClick={() => setShowEditMeta((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                <Pencil className="h-3 w-3" /> Edit Metadata
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="Close game sheet"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {isLoading || !game ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
            Loading cartridge details...
          </div>
        ) : (
          <div className="pv-nav-bottom-pad flex-1 space-y-6 overflow-y-auto p-5">
            {/* Hero Header */}
            <div className="flex gap-4">
              <div className="h-36 w-28 shrink-0 overflow-hidden rounded-xl border border-slate-700/80 shadow-lg">
                <GameArtImage
                  gameId={game.id}
                  title={game.title}
                  systemId={game.systemId}
                  genre={game.genre}
                  hasBoxArt={game.hasBoxArt}
                  hasCartArt={game.hasCartArt}
                  artType={artType}
                  className="h-full w-full"
                />
              </div>
              <div className="flex min-w-0 flex-1 flex-col justify-between">
                <div>
                  <h2 className="text-xl font-bold leading-snug text-white">{game.title}</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    {[game.developer, game.releaseYear].filter(Boolean).join(' · ') ||
                      game.fileName}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-slate-500">
                    CRC32: {game.crc32} · {(game.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                  </p>
                </div>

                {/* Primary Launch Buttons */}
                <div className="mt-3 flex flex-wrap gap-2">
                  {latestResumeSave && (
                    <button
                      type="button"
                      data-nav-autofocus="true"
                      onClick={() => launchGame(latestResumeSave.id)}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-indigo-950/50 transition hover:bg-indigo-500 active:scale-[0.98]"
                    >
                      <Play className="h-4 w-4 fill-current" /> Resume Last Save
                    </button>
                  )}
                  <button
                    type="button"
                    data-nav-autofocus={!latestResumeSave ? 'true' : undefined}
                    onClick={() => launchGame(null)}
                    className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition active:scale-[0.98] ${
                      latestResumeSave
                        ? 'border border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700'
                        : 'flex-1 bg-indigo-600 text-white shadow-lg shadow-indigo-950/50 hover:bg-indigo-500'
                    }`}
                  >
                    {latestResumeSave ? (
                      <>
                        <RotateCcw className="h-4 w-4" /> Boot Cartridge
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 fill-current" /> Play Cartridge
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Admin Edit Metadata Form */}
            {showEditMeta && isAdmin && (
              <form
                onSubmit={handleSaveMeta}
                className="space-y-3 rounded-2xl border border-indigo-500/40 bg-slate-950/70 p-4"
              >
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                  Edit Game Metadata & Custom Artwork
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={metaTitle}
                    onChange={(e) => setMetaTitle(e.target.value)}
                    placeholder="Title"
                    className="col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white"
                  />
                  <input
                    type="text"
                    required
                    value={metaGenre}
                    onChange={(e) => setMetaGenre(e.target.value)}
                    placeholder="Genre (e.g. RPG)"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white"
                  />
                  <input
                    type="number"
                    value={metaYear}
                    onChange={(e) => setMetaYear(e.target.value)}
                    placeholder="Release Year"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white"
                  />
                  <input
                    type="text"
                    value={metaDev}
                    onChange={(e) => setMetaDev(e.target.value)}
                    placeholder="Developer"
                    className="col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white"
                  />
                  <label className="rounded-lg border border-dashed border-slate-700 p-2 text-xs text-slate-300">
                    <span className="block font-semibold">Custom Box Art</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => setBoxArtFile(e.target.files?.[0] ?? null)}
                      className="mt-1 w-full text-[11px]"
                    />
                  </label>
                  <label className="rounded-lg border border-dashed border-slate-700 p-2 text-xs text-slate-300">
                    <span className="block font-semibold">Custom Cartridge Art</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => setCartArtFile(e.target.files?.[0] ?? null)}
                      className="mt-1 w-full text-[11px]"
                    />
                  </label>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowEditMeta(false)}
                    className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingMeta}
                    className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    {savingMeta ? 'Saving...' : 'Save & Lock Metadata'}
                  </button>
                </div>
              </form>
            )}

            {/* Pre-Game Cheats Bar */}
            {(!profile.isKidLocked || profile.allowCheatsWhenLocked || isAdmin) && (
              <button
                type="button"
                onClick={() => setShowCheats(true)}
                className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-left transition hover:border-indigo-500/50"
              >
                <div className="flex items-center gap-2.5">
                  <Sparkles className="h-4 w-4 text-indigo-400" />
                  <div>
                    <p className="text-sm font-semibold text-white">Pre-Game Cheats</p>
                    <p className="text-xs text-slate-400">
                      {localCheats.length} codes available · {activeCheatCount} enabled
                    </p>
                  </div>
                </div>
                <span className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-semibold text-indigo-300">
                  Configure
                </span>
              </button>
            )}

            {/* Mod / ROM Patch Selector */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                  <Layers className="h-3.5 w-3.5" /> ROM Version & Mods
                </h3>
                {canManageMods && (
                  <button
                    type="button"
                    onClick={() => setShowAddMod((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-semibold text-indigo-300 hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Mod
                  </button>
                )}
              </div>

              {showAddMod && canManageMods && (
                <form
                  onSubmit={handleUploadMod}
                  className="space-y-2.5 rounded-xl border border-slate-700 bg-slate-950/70 p-3.5"
                >
                  <input
                    type="text"
                    required
                    value={modName}
                    onChange={(e) => setModName(e.target.value)}
                    placeholder="Mod Name (e.g. Modern Emerald v3.1)"
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white"
                  />
                  <input
                    type="text"
                    value={modDesc}
                    onChange={(e) => setModDesc(e.target.value)}
                    placeholder="Short description (optional)"
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  />
                  <label className="flex cursor-pointer items-center justify-between rounded-lg border border-dashed border-slate-700 bg-slate-900/60 px-3 py-2 text-xs text-slate-300 hover:border-indigo-500">
                    <span className="inline-flex items-center gap-2 truncate">
                      <Upload className="h-4 w-4 text-indigo-400" />
                      {modFile ? modFile.name : 'Choose .ips, .bps, .ups, or .xdelta file'}
                    </span>
                    <input
                      type="file"
                      accept=".ips,.bps,.ups,.xdelta,.vcdiff"
                      required
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        setModFile(f);
                        if (f && !modName) {
                          setModName(f.name.replace(/\.[^.]+$/, ''));
                        }
                      }}
                      className="hidden"
                    />
                  </label>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddMod(false)}
                      className="rounded-lg px-3 py-1 text-xs text-slate-400"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={uploadingMod || !modFile}
                      className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {uploadingMod ? 'Uploading...' : 'Attach Mod'}
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedModId(null)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
                    selectedModId === null
                      ? 'border-indigo-500 bg-indigo-950/35 text-white'
                      : 'border-slate-800 bg-slate-950/40 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div>
                    <p className="text-sm font-semibold">Vanilla (Unmodified)</p>
                    <p className="text-[11px] text-slate-400">Original base ROM · Isolated vanilla saves</p>
                  </div>
                  <div
                    className={`h-4 w-4 rounded-full border-2 ${
                      selectedModId === null ? 'border-indigo-400 bg-indigo-400' : 'border-slate-600'
                    }`}
                  />
                </button>

                {data.mods.map((mod) => (
                  <div
                    key={mod.id}
                    className={`flex items-center justify-between rounded-xl border transition ${
                      selectedModId === mod.id
                        ? 'border-fuchsia-500 bg-fuchsia-950/25 text-white'
                        : 'border-slate-800 bg-slate-950/40 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedModId(mod.id)}
                      className="flex min-w-0 flex-1 items-center justify-between px-3.5 py-2.5 text-left"
                    >
                      <div className="min-w-0 flex-1 pr-2">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-semibold">{mod.name}</p>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold uppercase text-fuchsia-300">
                            .{mod.patchFormat}
                          </span>
                        </div>
                        {mod.description && (
                          <p className="mt-0.5 truncate text-[11px] text-slate-400">{mod.description}</p>
                        )}
                      </div>
                      <div
                        className={`h-4 w-4 shrink-0 rounded-full border-2 ${
                          selectedModId === mod.id
                            ? 'border-fuchsia-400 bg-fuchsia-400'
                            : 'border-slate-600'
                        }`}
                      />
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteMod(mod.id)}
                        className="mr-2 rounded p-1.5 text-slate-500 hover:bg-rose-950/60 hover:text-rose-400"
                        aria-label={`Delete mod ${mod.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Save Slots Preview for Selected Version */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  {profile.displayName}&apos;s Save States (
                  {selectedModId
                    ? data.mods.find((m) => m.id === selectedModId)?.name || 'Mod'
                    : 'Vanilla'}
                  )
                </h3>
              </div>

              {stateSaves.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-5 text-center text-xs text-slate-500">
                  No save states yet for this version. Launch the game to create your first save!
                </div>
              ) : (
                <div className="space-y-2">
                  {stateSaves.map((sv) => (
                    <div
                      key={sv.id}
                      className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/50 p-2.5"
                    >
                      <div className="h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
                        {sv.thumbnailUrl ? (
                          <img
                            src={sv.thumbnailUrl}
                            alt={sv.customLabel || 'Save preview'}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center text-[10px] font-bold text-slate-500">
                            {sv.saveType === 'autosave' ? 'AUTO' : `SLOT ${sv.slotIndex}`}
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        {editingSaveId === sv.id ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              autoFocus
                              value={saveLabelDraft}
                              onChange={(e) => setSaveLabelDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleRenameSave(sv);
                                if (e.key === 'Escape') setEditingSaveId(null);
                              }}
                              className="w-full rounded border border-indigo-500 bg-slate-900 px-2 py-0.5 text-xs text-white"
                            />
                            <button
                              type="button"
                              onClick={() => void handleRenameSave(sv)}
                              className="rounded bg-indigo-600 p-1 text-white"
                            >
                              <Check className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-white">
                              {sv.customLabel ||
                                (sv.saveType === 'autosave'
                                  ? 'Auto-Save'
                                  : `Slot ${sv.slotIndex}`)}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSaveId(sv.id);
                                setSaveLabelDraft(sv.customLabel || '');
                              }}
                              className="rounded p-0.5 text-slate-500 hover:text-slate-200"
                              aria-label="Rename save"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                        <p className="text-[11px] text-slate-400">
                          {formatRelativeTime(sv.updatedAt)}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => launchGame(sv.id)}
                          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                        >
                          Load
                        </button>
                        {canDeleteSaves && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteSave(sv)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-950/60 hover:text-rose-400"
                            aria-label="Delete save"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {showCheats && game && (
        <CheatsDrawer
          gameId={game.id}
          systemId={game.systemId}
          profile={profile}
          cheats={localCheats}
          isAdmin={isAdmin}
          onCheatsChanged={setLocalCheats}
          onClose={() => setShowCheats(false)}
        />
      )}

      {!showCheats && <NavHintBar hints={GAME_DETAIL_HINTS} className="z-[60]" />}
    </div>
  );
}
