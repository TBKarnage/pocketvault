import {
  ArrowLeft,
  ChevronRight,
  Download,
  FastForward,
  Gamepad2,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Move,
  Play,
  Rewind,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { VideoConfig } from '../store/useAppStore';
import { useNavBackHandler, useSpatialNav } from '../input/SpatialNavProvider';

export type PlayerMenuMode = 'game' | 'controls' | 'pause';

interface PlayerQuickMenuProps {
  mode: PlayerMenuMode;
  gameTitle: string;
  systemShortName?: string;
  modName: string | null;
  profileName: string;
  isFullscreen: boolean;
  fastForward: boolean;
  video: VideoConfig;
  canUseCheats: boolean;
  canEditLayout: boolean;
  activeCheatsCount: number;
  totalCheatsCount: number;
  savedSlotsCount: number;
  hasSlot1Save: boolean;
  busySlot: number | null;
  connectedGamepad: string | null;
  forceTouchVisible: boolean;
  isTvMode: boolean;
  exiting: boolean;
  onClose: () => void;
  onResume: () => void;
  onQuickSave: () => void;
  onQuickLoad: () => void;
  onToggleFastForward: () => void;
  onChangeFastForwardSpeed: (speed: 2 | 3 | 4) => void;
  onRewindHold: (pressed: boolean) => void;
  onToggleMute: () => void;
  onOpenSaves: () => void;
  onOpenCheats: () => void;
  onOpenControlsMenu: () => void;
  onOpenGamepadMapper: () => void;
  onOpenTouchEditor: () => void;
  onToggleForceTouch: (force: boolean) => void;
  onOpenDisplaySettings: () => void;
  onToggleFullscreen: () => void;
  onRestartGame: () => void;
  onExitToLibrary: () => void;
}

export function PlayerQuickMenu({
  mode,
  gameTitle,
  systemShortName,
  modName,
  profileName,
  isFullscreen,
  fastForward,
  video,
  canUseCheats,
  canEditLayout,
  activeCheatsCount,
  totalCheatsCount,
  savedSlotsCount,
  hasSlot1Save,
  busySlot,
  connectedGamepad,
  forceTouchVisible,
  isTvMode,
  exiting,
  onClose,
  onResume,
  onQuickSave,
  onQuickLoad,
  onToggleFastForward,
  onChangeFastForwardSpeed,
  onRewindHold,
  onToggleMute,
  onOpenSaves,
  onOpenCheats,
  onOpenControlsMenu,
  onOpenGamepadMapper,
  onOpenTouchEditor,
  onToggleForceTouch,
  onOpenDisplaySettings,
  onToggleFullscreen,
  onRestartGame,
  onExitToLibrary,
}: PlayerQuickMenuProps) {
  const { inputMode } = useSpatialNav();

  useNavBackHandler(() => {
    if (mode === 'pause') {
      onResume();
    } else {
      onClose();
    }
  }, true);

  const isCentered = mode === 'pause' || isTvMode || inputMode !== 'pointer';

  const headerTitle =
    mode === 'game' ? 'Game Menu' : mode === 'controls' ? 'Controls & Input' : gameTitle;

  const HeaderIcon = mode === 'game' ? Layers : mode === 'controls' ? Gamepad2 : Play;

  return (
    <div
      className={`fixed inset-0 z-[65] flex bg-slate-950/75 backdrop-blur-sm ${
        isCentered ? 'items-center justify-center p-4' : 'items-end justify-center sm:items-start sm:justify-end sm:p-4 sm:pt-14'
      }`}
      onClick={() => (mode === 'pause' ? onResume() : onClose())}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={headerTitle}
        data-nav-scope="modal"
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[86dvh] w-full flex-col overflow-hidden border border-slate-700/80 bg-slate-900/95 shadow-2xl ${
          isCentered
            ? 'max-w-md rounded-3xl'
            : 'max-w-md rounded-t-3xl sm:max-w-sm sm:rounded-2xl'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <HeaderIcon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-white sm:text-base">{headerTitle}</h2>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                {mode === 'pause' ? (
                  <>
                    {systemShortName && (
                      <span className="rounded bg-slate-800 px-1.5 py-0.2 font-bold text-slate-200">
                        {systemShortName}
                      </span>
                    )}
                    <span>{profileName}</span>
                    {modName && (
                      <span className="rounded bg-fuchsia-600/80 px-1.5 py-0.2 font-bold text-white">
                        {modName}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="truncate">{gameTitle}</span>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => (mode === 'pause' ? onResume() : onClose())}
            className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Close menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* PAUSE MODE: Unified Console Quick Menu */}
          {mode === 'pause' && (
            <>
              <button
                type="button"
                data-nav-autofocus="true"
                onClick={onResume}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-950/50 transition hover:bg-indigo-500 active:scale-[0.98]"
              >
                <Play className="h-4 w-4 fill-current" /> Resume Game
              </button>

              {/* Quick Toggle Strip */}
              <div
                data-nav-group="pause-quick"
                data-nav-group-axis="x"
                className="grid grid-cols-4 gap-2"
              >
                <button
                  type="button"
                  disabled={busySlot === 1}
                  onClick={onQuickSave}
                  className="flex flex-col items-center justify-center gap-1 rounded-xl border border-slate-800 bg-slate-950/60 px-2 py-2.5 text-[11px] font-semibold text-slate-200 transition hover:border-indigo-500/60 hover:bg-slate-800 disabled:opacity-50"
                >
                  {busySlot === 1 ? (
                    <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                  ) : (
                    <Save className="h-4 w-4 text-indigo-400" />
                  )}
                  <span>Quick Save</span>
                </button>

                <button
                  type="button"
                  disabled={!hasSlot1Save}
                  onClick={onQuickLoad}
                  className="flex flex-col items-center justify-center gap-1 rounded-xl border border-slate-800 bg-slate-950/60 px-2 py-2.5 text-[11px] font-semibold text-slate-200 transition hover:border-indigo-500/60 hover:bg-slate-800 disabled:opacity-40"
                >
                  <Download className="h-4 w-4 text-sky-400" />
                  <span>Quick Load</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleFastForward}
                  className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-[11px] font-semibold transition ${
                    fastForward
                      ? 'border-indigo-500 bg-indigo-600/25 text-indigo-200'
                      : 'border-slate-800 bg-slate-950/60 text-slate-200 hover:border-slate-700 hover:bg-slate-800'
                  }`}
                >
                  <FastForward className="h-4 w-4" />
                  <span>{fastForward ? `${video.fastForwardSpeed}× On` : 'Speed'}</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleMute}
                  className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-[11px] font-semibold transition ${
                    video.muted
                      ? 'border-rose-500/60 bg-rose-950/40 text-rose-200'
                      : 'border-slate-800 bg-slate-950/60 text-slate-200 hover:border-slate-700 hover:bg-slate-800'
                  }`}
                >
                  {video.muted ? (
                    <VolumeX className="h-4 w-4 text-rose-400" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-emerald-400" />
                  )}
                  <span>{video.muted ? 'Muted' : 'Audio'}</span>
                </button>
              </div>

              {/* Navigation Menu List */}
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={onOpenSaves}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-left transition hover:border-slate-700 hover:bg-slate-800/80"
                >
                  <div className="flex items-center gap-3">
                    <Save className="h-4 w-4 text-indigo-400" />
                    <div>
                      <p className="text-sm font-semibold text-white">Save States &amp; Battery</p>
                      <p className="text-[11px] text-slate-400">
                        {savedSlotsCount > 0 ? `${savedSlotsCount} saved states` : '8 manual slots & auto-save'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-500" />
                </button>

                {canUseCheats && (
                  <button
                    type="button"
                    onClick={onOpenCheats}
                    className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-left transition hover:border-slate-700 hover:bg-slate-800/80"
                  >
                    <div className="flex items-center gap-3">
                      <Sparkles className="h-4 w-4 text-amber-400" />
                      <div>
                        <p className="text-sm font-semibold text-white">Live Cheats</p>
                        <p className="text-[11px] text-slate-400">
                          {activeCheatsCount} active · {totalCheatsCount} available
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-slate-500" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={onOpenControlsMenu}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-left transition hover:border-slate-700 hover:bg-slate-800/80"
                >
                  <div className="flex items-center gap-3">
                    <Gamepad2 className="h-4 w-4 text-emerald-400" />
                    <div>
                      <p className="text-sm font-semibold text-white">Controls &amp; Mapping</p>
                      <p className="text-[11px] text-slate-400">
                        {connectedGamepad ? 'Controller connected · Touch & bindings' : 'Controller mapping & touch layout'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-500" />
                </button>

                <button
                  type="button"
                  onClick={onOpenDisplaySettings}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-left transition hover:border-slate-700 hover:bg-slate-800/80"
                >
                  <div className="flex items-center gap-3">
                    <SlidersHorizontal className="h-4 w-4 text-sky-400" />
                    <div>
                      <p className="text-sm font-semibold text-white">Display, Audio &amp; TV</p>
                      <p className="text-[11px] text-slate-400">
                        Volume, fullscreen, scaling, shaders &amp; speed
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-500" />
                </button>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onToggleFullscreen}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-700 hover:bg-slate-800"
                  >
                    {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                    {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                  </button>

                  <button
                    type="button"
                    onClick={onRestartGame}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-700 hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Restart Game
                  </button>
                </div>

                <button
                  type="button"
                  disabled={exiting}
                  onClick={onExitToLibrary}
                  className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-950/25 px-4 py-2.5 text-xs font-bold text-rose-200 transition hover:border-rose-500/60 hover:bg-rose-950/50 disabled:opacity-50"
                >
                  {exiting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowLeft className="h-4 w-4" />
                  )}
                  {exiting ? 'Saving & Exiting...' : 'Save & Return to Library'}
                </button>
              </div>
            </>
          )}

          {/* GAME MENU: Grouped Saves, Cheats, Fast-Forward, Rewind & Restart */}
          {mode === 'game' && (
            <>
              {/* Speed & Quick Actions */}
              <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-950/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-nav-autofocus="true"
                    onClick={onToggleFastForward}
                    className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                      fastForward
                        ? 'border-indigo-500 bg-indigo-600 text-white'
                        : 'border-slate-700/80 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <FastForward className="h-3.5 w-3.5" />
                    {fastForward ? `Fast-Forward (${video.fastForwardSpeed}×)` : 'Fast-Forward'}
                  </button>

                  <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/80 p-0.5">
                    {([2, 3, 4] as const).map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => onChangeFastForwardSpeed(spd)}
                        className={`rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                          video.fastForwardSpeed === spd
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {spd}×
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busySlot === 1}
                    onClick={() => {
                      onQuickSave();
                      onClose();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-100 transition hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5 text-indigo-400" />
                    {busySlot === 1 ? 'Saving...' : 'Quick Save #1'}
                  </button>

                  {video.rewindEnabled ? (
                    <button
                      type="button"
                      onPointerDown={() => onRewindHold(true)}
                      onPointerUp={() => onRewindHold(false)}
                      onPointerLeave={() => onRewindHold(false)}
                      onClick={() => {
                        onRewindHold(true);
                        window.setTimeout(() => onRewindHold(false), 180);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-100 transition hover:bg-slate-800 active:bg-amber-600"
                    >
                      <Rewind className="h-3.5 w-3.5 text-amber-400" /> Hold to Rewind
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!hasSlot1Save}
                      onClick={() => {
                        onQuickLoad();
                        onClose();
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-100 transition hover:bg-slate-800 disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5 text-sky-400" /> Quick Load #1
                    </button>
                  )}
                </div>
              </div>

              {/* Drawers & Cartridge Actions */}
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={onOpenSaves}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-3 text-left transition hover:border-indigo-500/50 hover:bg-slate-800/70"
                >
                  <div className="flex items-center gap-3">
                    <Save className="h-4 w-4 text-indigo-400" />
                    <div>
                      <p className="text-sm font-semibold text-white">Save States &amp; Battery</p>
                      <p className="text-[11px] text-slate-400">
                        {savedSlotsCount > 0
                          ? `${savedSlotsCount} state${savedSlotsCount === 1 ? '' : 's'} saved`
                          : 'Manage 8 slots & auto-save'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-500" />
                </button>

                {canUseCheats && (
                  <button
                    type="button"
                    onClick={onOpenCheats}
                    className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-3 text-left transition hover:border-amber-500/50 hover:bg-slate-800/70"
                  >
                    <div className="flex items-center gap-3">
                      <Sparkles className="h-4 w-4 text-amber-400" />
                      <div>
                        <p className="text-sm font-semibold text-white">Live Cheats</p>
                        <p className="text-[11px] text-slate-400">
                          {activeCheatsCount} active · {totalCheatsCount} available
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-slate-500" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={onRestartGame}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-3 text-left transition hover:border-slate-700 hover:bg-slate-800/70"
                >
                  <div className="flex items-center gap-3">
                    <RotateCcw className="h-4 w-4 text-slate-300" />
                    <div>
                      <p className="text-sm font-semibold text-white">Restart Cartridge</p>
                      <p className="text-[11px] text-slate-400">Reboot game from title screen</p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-500" />
                </button>
              </div>
            </>
          )}

          {/* CONTROLS MENU: Grouped Controller Mapping + Touch Layout + Touch Visibility */}
          {mode === 'controls' && (
            <>
              {/* Controller Status & Mapping */}
              <div className="space-y-2">
                <button
                  type="button"
                  data-nav-autofocus="true"
                  onClick={onOpenGamepadMapper}
                  className="flex w-full items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-left transition hover:border-indigo-500/60 hover:bg-slate-800/70"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        connectedGamepad
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      <Gamepad2 className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white">Controller Mapping</p>
                      <p className="truncate text-[11px] text-slate-400">
                        {connectedGamepad || 'No controller connected — plug in or pair anytime'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />
                </button>

                {canEditLayout && (
                  <button
                    type="button"
                    onClick={onOpenTouchEditor}
                    className="flex w-full items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-left transition hover:border-indigo-500/60 hover:bg-slate-800/70"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
                        <Move className="h-4 w-4" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-white">Edit Touch &amp; Screen Layout</p>
                        <p className="text-[11px] text-slate-400">
                          Reposition, resize, and customize on-screen buttons
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />
                  </button>
                )}

                <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/50 px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-white">Always Show Touch Controls</p>
                    <p className="text-[11px] text-slate-400">
                      Keep touch overlay visible on TV, desktop, or with a gamepad
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={forceTouchVisible}
                    onClick={() => onToggleForceTouch(!forceTouchVisible)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      forceTouchVisible ? 'bg-indigo-500' : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                        forceTouchVisible ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Controller & TV Shortcuts Summary */}
              <div className="rounded-2xl border border-slate-800/80 bg-slate-950/40 p-3.5 text-[11px] text-slate-400">
                <p className="mb-2 flex items-center gap-1.5 font-bold uppercase tracking-wider text-slate-300">
                  <Tv className="h-3.5 w-3.5 text-indigo-400" /> Gamepad &amp; TV Menu Shortcuts
                </p>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                  <div>
                    <span className="font-mono font-semibold text-slate-200">L3 + R3</span> Pause Menu
                  </div>
                  <div>
                    <span className="font-mono font-semibold text-slate-200">Hold Sel+Start</span> Pause Menu
                  </div>
                  <div>
                    <span className="font-mono font-semibold text-slate-200">TV Back / Esc</span> Pause Menu
                  </div>
                  <div>
                    <span className="font-mono font-semibold text-slate-200">RT / LT</span> Speed / Rewind
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
