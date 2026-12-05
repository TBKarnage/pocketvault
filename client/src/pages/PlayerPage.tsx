import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  FastForward,
  Gamepad2,
  Move,
  Pause,
  Play,
  Rewind,
  Save,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getSystemById, type HotkeyAction, type VirtualButton } from '@shared/systems.config';
import {
  api,
  type AuthMeResponse,
  type CheatDto,
  type GameDetailResponse,
  type ProfileDto,
  type SaveSlotDto,
} from '../api/client';
import {
  DEFAULT_GAMEPAD_MAP,
  DEFAULT_LAYOUT_CONFIG,
  DEFAULT_VIDEO_CONFIG,
  detectDeviceClass,
  useAppStore,
  type GamepadMapConfig,
  type LayoutConfig,
  type VideoConfig,
} from '../store/useAppStore';
import { applyRomPatch, PatchError } from '../patching';
import type { EmulatorBridge } from '../emulator/EmulatorBridge';
import { NostalgistBridge } from '../emulator/NostalgistBridge';
import { GamepadManager } from '../emulator/GamepadManager';
import {
  downloadSaveBytes,
  listProfileSaves,
  persistSave,
  removeSaveSlot,
  renameSaveSlot,
} from '../storage/saveSync';
import { TouchControls } from '../components/TouchControls';
import { SavesDrawer } from '../components/SavesDrawer';
import { CheatsDrawer } from '../components/CheatsDrawer';
import { VideoSettingsDrawer } from '../components/VideoSettingsDrawer';
import { GamepadRemapperModal } from '../components/GamepadRemapperModal';

interface PlayerPageProps {
  authData: AuthMeResponse;
  profile: ProfileDto;
}

const KEYBOARD_MAP: Record<string, VirtualButton> = {
  ArrowUp: 'UP',
  KeyW: 'UP',
  ArrowDown: 'DOWN',
  KeyS: 'DOWN',
  ArrowLeft: 'LEFT',
  KeyA: 'LEFT',
  ArrowRight: 'RIGHT',
  KeyD: 'RIGHT',
  KeyX: 'A',
  KeyK: 'A',
  KeyZ: 'B',
  KeyJ: 'B',
  KeyQ: 'L',
  KeyU: 'L',
  KeyE: 'R',
  KeyO: 'R',
  Enter: 'START',
  ShiftRight: 'SELECT',
  ShiftLeft: 'SELECT',
};

export function PlayerPage({ authData, profile }: PlayerPageProps) {
  const { gameId } = useParams<{ gameId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const addToast = useAppStore((s) => s.addToast);

  const modId = searchParams.get('modId') || null;
  const initialSaveId = searchParams.get('saveId') || null;
  const isAdmin = authData.user.role === 'admin';
  const canEditLayout = !profile.isKidLocked || isAdmin;
  const canUseCheats = !profile.isKidLocked || profile.allowCheatsWhenLocked || isAdmin;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bridgeRef = useRef<EmulatorBridge | null>(null);
  const gamepadRef = useRef<GamepadManager | null>(null);
  const rewindHoldTimer = useRef<number | null>(null);
  const sramHashRef = useRef<string>('');
  const sessionStartRef = useRef<number>(Date.now());
  const hudTimerRef = useRef<number | null>(null);
  const profileRef = useRef<ProfileDto>(profile);
  profileRef.current = profile;
  const exitingRef = useRef<boolean>(false);

  const [deviceClass] = useState(() => detectDeviceClass());
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(() =>
    window.innerHeight > window.innerWidth ? 'portrait' : 'landscape',
  );
  const [viewportDims, setViewportDims] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));

  const [detail, setDetail] = useState<GameDetailResponse | null>(null);
  const [cheats, setCheats] = useState<CheatDto[]>([]);
  const [saves, setSaves] = useState<SaveSlotDto[]>([]);
  const [statusMessage, setStatusMessage] = useState('Preparing cartridge...');
  const [bootError, setBootError] = useState<string | null>(null);
  const [isBooted, setIsBooted] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [fastForward, setFastForward] = useState(false);
  const [audioSuspended, setAudioSuspended] = useState(false);
  const [connectedGamepad, setConnectedGamepad] = useState<string | null>(null);

  // Drawers & Modals
  const [hudVisible, setHudVisible] = useState(true);
  const [showSaves, setShowSaves] = useState(false);
  const [showCheats, setShowCheats] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [showGamepad, setShowGamepad] = useState(false);
  const [editLayout, setEditLayout] = useState(false);
  const [busySlot, setBusySlot] = useState<number | null>(null);

  // Per-profile & per-device preferences
  const [layout, setLayout] = useState<LayoutConfig>(DEFAULT_LAYOUT_CONFIG);
  const [video, setVideo] = useState<VideoConfig>(DEFAULT_VIDEO_CONFIG);
  const [gamepadMap, setGamepadMap] = useState<GamepadMapConfig>(DEFAULT_GAMEPAD_MAP);

  const system = detail ? getSystemById(detail.game.systemId) : undefined;
  const activeMod = useMemo(
    () => (modId && detail ? detail.mods.find((m) => m.id === modId) ?? null : null),
    [detail, modId],
  );

  // Track window resize & orientation for iPad/mobile adaptive layout
  useEffect(() => {
    const onResize = () => {
      setViewportDims({ w: window.innerWidth, h: window.innerHeight });
      setOrientation(window.innerHeight > window.innerWidth ? 'portrait' : 'landscape');
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  // Auto-hide top toolbar after 2s of inactivity on desktop / controller mode
  const bumpHud = useCallback(() => {
    setHudVisible(true);
    if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => {
      if (!showSaves && !showCheats && !showVideo && !showGamepad && !editLayout && !isPaused) {
        setHudVisible(false);
      }
    }, 2400);
  }, [editLayout, isPaused, showCheats, showGamepad, showSaves, showVideo]);

  useEffect(() => {
    bumpHud();
    return () => {
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    };
  }, [bumpHud]);

  // Save preferences debounced to server
  const persistPrefs = useCallback(
    (patch: {
      layoutJson?: LayoutConfig;
      videoJson?: VideoConfig;
      gamepadMapJson?: GamepadMapConfig;
    }) => {
      void api
        .savePreferences(profile.id, {
          deviceClass,
          ...patch,
        })
        .catch(() => {
          // non-fatal on offline/Kid-Lock
        });
    },
    [deviceClass, profile.id],
  );

  // Debounced SRAM (.sav) sync helper
  const syncSramNow = useCallback(async () => {
    if (!gameId || !bridgeRef.current?.isRunning()) return;
    try {
      const sram = await bridgeRef.current.getSram();
      if (!sram || sram.byteLength === 0) return;
      // Fast fingerprint to avoid redundant uploads
      let hash = sram.byteLength;
      for (let i = 0; i < sram.length; i += Math.max(1, Math.floor(sram.length / 512))) {
        hash = ((hash << 5) - hash + sram[i]) | 0;
      }
      const sig = `${sram.byteLength}:${hash}`;
      if (sig === sramHashRef.current) return;
      sramHashRef.current = sig;

      await persistSave({
        profile,
        gameId,
        modId,
        saveType: 'sram',
        slotIndex: null,
        data: sram,
      });
    } catch {
      // ignore transient sync error
    }
  }, [gameId, modId, profile]);

  const captureAutosave = useCallback(async () => {
    if (!gameId || !bridgeRef.current?.isRunning()) return;
    try {
      const { state, thumbnail } = await bridgeRef.current.saveState();
      await persistSave({
        profile,
        gameId,
        modId,
        saveType: 'autosave',
        slotIndex: null,
        customLabel: 'Auto-Save',
        data: state,
        thumbnail,
      });
    } catch {
      // ignore
    }
  }, [gameId, modId, profile]);

  const refreshSavesList = useCallback(async () => {
    if (!gameId) return;
    try {
      const list = await listProfileSaves(profile, gameId, modId);
      setSaves(list);
    } catch {
      // ignore
    }
  }, [gameId, modId, profile]);

  // Boot pipeline: fetch details, preferences, ROM, optional Mod patch, saves, and launch mgba_libretro WASM
  useEffect(() => {
    if (!gameId) return;
    let cancelled = false;
    sessionStartRef.current = Date.now();

    async function boot() {
      const activeProfile = profileRef.current;
      setBootError(null);
      setIsBooted(false);
      setStatusMessage('Loading game metadata & preferences...');

      try {
        const [gameDetail, prefs, existingSaves] = await Promise.all([
          api.getGameDetail(gameId!, activeProfile.id),
          api.getPreferences(activeProfile.id, deviceClass).catch(() => null),
          listProfileSaves(activeProfile, gameId!, modId).catch(() => [] as SaveSlotDto[]),
        ]);

        if (cancelled) return;
        setDetail(gameDetail);
        setCheats(gameDetail.cheats);
        setSaves(existingSaves);

        const loadedLayout: LayoutConfig = prefs?.layoutJson
          ? { ...DEFAULT_LAYOUT_CONFIG, ...(prefs.layoutJson as Partial<LayoutConfig>) }
          : DEFAULT_LAYOUT_CONFIG;
        const loadedVideo: VideoConfig = prefs?.videoJson
          ? { ...DEFAULT_VIDEO_CONFIG, ...(prefs.videoJson as Partial<VideoConfig>) }
          : DEFAULT_VIDEO_CONFIG;
        const loadedGamepad: GamepadMapConfig = prefs?.gamepadMapJson
          ? { ...DEFAULT_GAMEPAD_MAP, ...(prefs.gamepadMapJson as Partial<GamepadMapConfig>) }
          : DEFAULT_GAMEPAD_MAP;

        setLayout(loadedLayout);
        setVideo(loadedVideo);
        setGamepadMap(loadedGamepad);

        const sysDef = getSystemById(gameDetail.game.systemId);
        if (!sysDef) {
          throw new Error(`System "${gameDetail.game.systemId}" is not enabled.`);
        }

        setStatusMessage(`Streaming ${gameDetail.game.title}...`);
        const { buffer: baseRomBytes, fileName } = await api.fetchRomBuffer(gameId!);
        if (cancelled) return;

        let finalRomBytes = baseRomBytes;
        if (modId) {
          setStatusMessage('Applying mod patch in memory...');
          const { buffer: patchBuf, format } = await api.fetchModBuffer(modId);
          if (cancelled) return;
          finalRomBytes = applyRomPatch(baseRomBytes, patchBuf, format);
        }

        // Load battery SRAM + optional resume save state
        let initialSram: Uint8Array | null = null;
        let initialState: Uint8Array | null = null;

        const sramRecord = existingSaves.find((s) => s.saveType === 'sram');
        if (sramRecord) {
          try {
            initialSram = await downloadSaveBytes(sramRecord);
          } catch {
            // proceed cleanly without sram
          }
        }

        if (initialSaveId) {
          const targetSave = existingSaves.find((s) => s.id === initialSaveId);
          if (targetSave) {
            setStatusMessage('Restoring save state...');
            try {
              initialState = await downloadSaveBytes(targetSave);
            } catch {
              addToast({
                type: 'warning',
                title: 'Could not restore save state',
                detail: 'Booting cartridge from battery save instead.',
              });
            }
          }
        }

        if (cancelled || !canvasRef.current) return;
        setStatusMessage(`Starting ${sysDef.name} WASM core...`);

        const bridge = new NostalgistBridge();
        bridgeRef.current = bridge;

        await bridge.launch({
          system: sysDef,
          canvas: canvasRef.current,
          romBytes: finalRomBytes,
          romFileName: fileName,
          initialSram,
          initialState,
          initialCheats: gameDetail.cheats,
          fastForwardRatio: loadedVideo.fastForwardSpeed,
          rewindEnabled: loadedVideo.rewindEnabled,
          volume: loadedVideo.volume,
          muted: loadedVideo.muted,
          onAudioStateChange: (suspended) => setAudioSuspended(suspended),
        });

        if (cancelled) {
          await bridge.exit();
          return;
        }

        setIsBooted(true);
        setStatusMessage('');

        // Record play start in profile stats
        void api.updateGameStats(activeProfile.id, gameId!, {
          touchLastPlayed: true,
          lastModId: modId,
        });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof PatchError) {
          setBootError(err.message);
          addToast({
            type: 'error',
            title: 'ROM Patch Mismatch',
            detail: err.message,
          });
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to boot emulator.';
          setBootError(msg);
        }
      }
    }

    void boot();

    return () => {
      cancelled = true;
      const elapsedSec = Math.max(1, Math.floor((Date.now() - sessionStartRef.current) / 1000));
      void api
        .updateGameStats(profile.id, gameId, { addPlayTimeSeconds: elapsedSec })
        .catch(() => {});
      if (rewindHoldTimer.current !== null) {
        window.clearInterval(rewindHoldTimer.current);
      }
      void bridgeRef.current?.exit();
      bridgeRef.current = null;
    };
  }, [addToast, deviceClass, gameId, initialSaveId, modId, profile.id]);

  // Periodic SRAM sync (every 20s while running) + auto-pause & autosave on tab hide/pagehide
  useEffect(() => {
    if (!isBooted) return;
    const sramInterval = window.setInterval(() => {
      void syncSramNow();
    }, 20_000);

    const handleVisibility = () => {
      if (document.hidden && bridgeRef.current?.isRunning()) {
        void syncSramNow();
        void captureAutosave();
        bridgeRef.current.pause();
        setIsPaused(true);
      }
    };

    const handlePageHide = () => {
      void syncSramNow();
      void captureAutosave();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.clearInterval(sramInterval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [captureAutosave, isBooted, syncSramNow]);

  // Quick Save & Quick Load handlers
  const handleSaveSlot = useCallback(
    async (slotIndex: number) => {
      if (!gameId || !bridgeRef.current?.isRunning()) return;
      setBusySlot(slotIndex);
      try {
        const { state, thumbnail } = await bridgeRef.current.saveState();
        await persistSave({
          profile,
          gameId,
          modId,
          saveType: 'state',
          slotIndex,
          data: state,
          thumbnail,
        });
        await syncSramNow();
        await refreshSavesList();
        addToast({ type: 'success', title: `Saved to Slot ${slotIndex}` });
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Save failed',
          detail: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setBusySlot(null);
      }
    },
    [addToast, gameId, modId, profile, refreshSavesList, syncSramNow],
  );

  const handleLoadSave = useCallback(
    async (sv: SaveSlotDto) => {
      if (!bridgeRef.current?.isRunning()) return;
      try {
        const bytes = await downloadSaveBytes(sv);
        await bridgeRef.current.loadState(bytes);
        if (bridgeRef.current.isPaused()) {
          bridgeRef.current.resume();
          setIsPaused(false);
        }
        setShowSaves(false);
        addToast({
          type: 'success',
          title: 'Save state loaded',
          detail: sv.customLabel || (sv.saveType === 'autosave' ? 'Auto-Save' : `Slot ${sv.slotIndex}`),
        });
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Failed to load save',
          detail: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [addToast],
  );

  const handleTogglePause = useCallback(() => {
    const b = bridgeRef.current;
    if (!b?.isRunning()) return;
    if (b.isPaused()) {
      b.resume();
      setIsPaused(false);
    } else {
      b.pause();
      setIsPaused(true);
      void syncSramNow();
    }
  }, [syncSramNow]);

  const handleFastForwardTrigger = useCallback(
    (pressed: boolean) => {
      const b = bridgeRef.current;
      if (!b?.isRunning()) return;
      if (video.fastForwardMode === 'hold') {
        setFastForward(pressed);
        b.setFastForward(pressed, video.fastForwardSpeed);
      } else if (pressed) {
        setFastForward((prev) => {
          const next = !prev;
          b.setFastForward(next, video.fastForwardSpeed);
          return next;
        });
      }
    },
    [video.fastForwardMode, video.fastForwardSpeed],
  );

  const handleRewindHold = useCallback(
    (pressed: boolean) => {
      if (!video.rewindEnabled || !bridgeRef.current?.isRunning()) return;
      if (pressed) {
        if (rewindHoldTimer.current !== null) return;
        void bridgeRef.current.stepRewindBack();
        rewindHoldTimer.current = window.setInterval(() => {
          void bridgeRef.current?.stepRewindBack();
        }, 160);
      } else if (rewindHoldTimer.current !== null) {
        window.clearInterval(rewindHoldTimer.current);
        rewindHoldTimer.current = null;
      }
    },
    [video.rewindEnabled],
  );

  // Keep latest gamepad hotkey handlers in a ref so GamepadManager is created once per session
  const gamepadHandlersRef = useRef({
    bumpHud,
    handleFastForwardTrigger,
    handleLoadSave,
    handleRewindHold,
    handleSaveSlot,
    saves,
  });
  gamepadHandlersRef.current = {
    bumpHud,
    handleFastForwardTrigger,
    handleLoadSave,
    handleRewindHold,
    handleSaveSlot,
    saves,
  };

  // Web Gamepad API manager (created once on mount — never torn down on drawer/settings changes)
  useEffect(() => {
    const mgr = new GamepadManager(DEFAULT_GAMEPAD_MAP, {
      onConnect: (name, isInitial) => {
        setConnectedGamepad(name);
        if (!isInitial) {
          addToast({ type: 'info', title: 'Controller Connected', detail: name });
        }
      },
      onDisconnect: (name) => {
        setConnectedGamepad(null);
        addToast({ type: 'info', title: 'Controller Disconnected', detail: name });
      },
      onButtonChange: (btn, pressed) => {
        bridgeRef.current?.setButtonState(btn, pressed);
      },
      onHotkeyPress: (action: HotkeyAction, pressed: boolean) => {
        const h = gamepadHandlersRef.current;
        if (action === 'FAST_FORWARD') {
          h.handleFastForwardTrigger(pressed);
        } else if (action === 'REWIND') {
          h.handleRewindHold(pressed);
        } else if (pressed && action === 'QUICK_SAVE') {
          void h.handleSaveSlot(1);
        } else if (pressed && action === 'QUICK_LOAD') {
          const slot1 = h.saves.find((s) => s.saveType === 'state' && s.slotIndex === 1);
          if (slot1) void h.handleLoadSave(slot1);
        } else if (pressed && action === 'OPEN_MENU') {
          setShowSaves((v) => !v);
          h.bumpHud();
        }
      },
    });
    gamepadRef.current = mgr;
    mgr.start();
    return () => {
      mgr.stop();
      gamepadRef.current = null;
    };
  }, [addToast]);

  // Keep GamepadManager button mapping synced without restarting it
  useEffect(() => {
    gamepadRef.current?.updateMap(gamepadMap);
  }, [gamepadMap]);

  // Desktop keyboard controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const btn = KEYBOARD_MAP[e.code];
      if (btn) {
        e.preventDefault();
        bridgeRef.current?.setButtonState(btn, true);
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        handleFastForwardTrigger(true);
      } else if (e.code === 'Backspace' && !e.repeat) {
        e.preventDefault();
        handleRewindHold(true);
      } else if (e.code === 'Escape') {
        e.preventDefault();
        bumpHud();
        handleTogglePause();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const btn = KEYBOARD_MAP[e.code];
      if (btn) {
        e.preventDefault();
        bridgeRef.current?.setButtonState(btn, false);
        return;
      }
      if (e.code === 'Space') {
        handleFastForwardTrigger(false);
      } else if (e.code === 'Backspace') {
        handleRewindHold(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [bumpHud, handleFastForwardTrigger, handleRewindHold, handleTogglePause]);

  // Live video settings changes
  const handleVideoChange = (next: VideoConfig) => {
    setVideo(next);
    const b = bridgeRef.current;
    if (b?.isRunning()) {
      b.setVolume(next.volume);
      b.setMuted(next.muted);
      b.setRewindEnabled(next.rewindEnabled);
      if (fastForward) {
        b.setFastForward(true, next.fastForwardSpeed);
      }
    }
    persistPrefs({ videoJson: next });
  };

  // Live layout changes
  const handleLayoutChange = (next: LayoutConfig) => {
    setLayout(next);
    persistPrefs({ layoutJson: next });
  };

  // Live cheats update (immediate RAM application without restart!)
  const handleCheatsChanged = (updated: CheatDto[]) => {
    setCheats(updated);
    if (bridgeRef.current?.isRunning()) {
      bridgeRef.current.applyCheats(updated);
    }
  };

  const handleExitToLibrary = async () => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    try {
      if (bridgeRef.current?.isRunning()) {
        // Best-effort quick sync bounded to 1.5s so leaving a game never hangs
        await Promise.race([
          Promise.allSettled([syncSramNow(), captureAutosave()]),
          new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
        ]);
      }
    } finally {
      try {
        await bridgeRef.current?.exit();
      } catch {
        // ignore exit errors
      }
      bridgeRef.current = null;
      navigate('/library');
    }
  };

  // Compute exact canvas viewport sizing (Fit / Integer Scale / Fill)
  const nativeW = system?.nativeResolution[0] ?? 240;
  const nativeH = system?.nativeResolution[1] ?? 160;
  const showTouchControls =
    editLayout ||
    layout.forceTouchVisible ||
    (deviceClass !== 'desktop' && !connectedGamepad);

  const canvasBoxStyle = useMemo<React.CSSProperties>(() => {
    const isPortraitHandheld = showTouchControls && orientation === 'portrait';
    const availW = viewportDims.w * layout.viewportScale * (isPortraitHandheld ? 0.96 : 0.94);
    const availH =
      viewportDims.h * layout.viewportScale * (isPortraitHandheld ? 0.44 : 0.88);

    if (video.scalingMode === 'fill') {
      return {
        width: `${Math.round(availW)}px`,
        height: `${Math.round(availH)}px`,
      };
    }

    if (video.scalingMode === 'integer') {
      const mult = Math.max(1, Math.floor(Math.min(availW / nativeW, availH / nativeH)));
      return {
        width: `${nativeW * mult}px`,
        height: `${nativeH * mult}px`,
      };
    }

    // Fit preserving exact aspect ratio
    const scale = Math.min(availW / nativeW, availH / nativeH);
    return {
      width: `${Math.max(160, Math.round(nativeW * scale))}px`,
      height: `${Math.max(144, Math.round(nativeH * scale))}px`,
    };
  }, [
    layout.viewportScale,
    nativeH,
    nativeW,
    orientation,
    showTouchControls,
    video.scalingMode,
    viewportDims.h,
    viewportDims.w,
  ]);

  const filterClass =
    video.filter === 'dmg'
      ? 'pv-filter-dmg'
      : video.filter === 'gba-color'
        ? 'pv-filter-gba-color'
        : '';

  return (
    <div
      className="pv-player-root flex flex-col bg-[#060a14]"
      onMouseMove={bumpHud}
      onPointerDown={() => {
        if (audioSuspended) {
          void bridgeRef.current?.unlockAudio().then((ok) => {
            if (ok) setAudioSuspended(false);
          });
        }
      }}
    >
      {/* Inline SVG color-matrix filter for authentic GBA Color Correction */}
      <svg className="hidden" aria-hidden="true">
        <defs>
          <filter id="pv-gba-color-correction">
            <feColorMatrix
              type="matrix"
              values="
                0.86 0.12 0.02 0 0
                0.04 0.82 0.14 0 0
                0.02 0.14 0.84 0 0
                0    0    0    1 0"
            />
          </filter>
        </defs>
      </svg>

      {/* Auto-Hiding Top Toolbar */}
      <header
        className={`fixed inset-x-0 top-0 z-40 flex items-center justify-between gap-2 bg-gradient-to-b from-slate-950/95 via-slate-950/75 to-transparent px-3 py-2.5 transition-opacity duration-300 sm:px-5 ${
          hudVisible || editLayout || isPaused || Boolean(bootError)
            ? 'opacity-100'
            : 'pointer-events-none opacity-0'
        }`}
        style={{ paddingTop: 'max(0.6rem, env(safe-area-inset-top))' }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExitToLibrary()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-slate-900/90 px-3 py-1.5 text-xs font-bold text-slate-100 hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Library</span>
          </button>

          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-white sm:text-sm">
              {detail?.game.title || 'Loading...'}
            </p>
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
              <span>{profile.displayName}</span>
              {activeMod && (
                <span className="rounded bg-fuchsia-600/80 px-1.5 py-0.2 font-bold text-white">
                  {activeMod.name}
                </span>
              )}
              {connectedGamepad && (
                <span className="hidden rounded bg-emerald-900/70 px-1.5 text-emerald-300 sm:inline">
                  Gamepad Active
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Emulator Action Controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleTogglePause}
            className={`rounded-xl border p-2 text-xs transition ${
              isPaused
                ? 'border-indigo-500 bg-indigo-600 text-white'
                : 'border-slate-700/70 bg-slate-900/90 text-slate-200 hover:bg-slate-800'
            }`}
            title={isPaused ? 'Resume' : 'Pause'}
          >
            {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => handleFastForwardTrigger(true)}
            className={`hidden items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-bold sm:inline-flex ${
              fastForward
                ? 'border-indigo-500 bg-indigo-600 text-white'
                : 'border-slate-700/70 bg-slate-900/90 text-slate-200 hover:bg-slate-800'
            }`}
            title="Fast-Forward"
          >
            <FastForward className="h-3.5 w-3.5" /> {video.fastForwardSpeed}×
          </button>

          {video.rewindEnabled && (
            <button
              type="button"
              onPointerDown={() => handleRewindHold(true)}
              onPointerUp={() => handleRewindHold(false)}
              onPointerLeave={() => handleRewindHold(false)}
              className="hidden items-center gap-1 rounded-xl border border-slate-700/70 bg-slate-900/90 px-2.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 active:bg-amber-600 sm:inline-flex"
              title="Hold to Rewind"
            >
              <Rewind className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              void syncSramNow();
              void refreshSavesList();
              setShowSaves(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-slate-900/90 px-2.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800"
            title="Save States"
          >
            <Save className="h-4 w-4 text-indigo-400" />
            <span className="hidden md:inline">Saves</span>
          </button>

          {canUseCheats && (
            <button
              type="button"
              onClick={() => setShowCheats(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-slate-900/90 px-2.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800"
              title="Live Cheats"
            >
              <Sparkles className="h-4 w-4 text-amber-400" />
              <span className="hidden md:inline">Cheats</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowGamepad(true)}
            className="rounded-xl border border-slate-700/70 bg-slate-900/90 p-2 text-slate-200 hover:bg-slate-800"
            title="Controller Remapper"
          >
            <Gamepad2 className="h-4 w-4" />
          </button>

          {canEditLayout && (
            <button
              type="button"
              onClick={() => setEditLayout((v) => !v)}
              className={`rounded-xl border p-2 transition ${
                editLayout
                  ? 'border-indigo-400 bg-indigo-600 text-white'
                  : 'border-slate-700/70 bg-slate-900/90 text-slate-200 hover:bg-slate-800'
              }`}
              title="Edit Touch & Screen Layout"
            >
              <Move className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowVideo(true)}
            className="rounded-xl border border-slate-700/70 bg-slate-900/90 p-2 text-slate-200 hover:bg-slate-800"
            title="Display, Shaders & Audio"
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              const nextMuted = !video.muted;
              handleVideoChange({
                ...video,
                muted: nextMuted,
                volume: !nextMuted && video.volume === 0 ? 0.5 : video.volume,
              });
            }}
            className="rounded-xl border border-slate-700/70 bg-slate-900/90 p-2 text-slate-200 hover:bg-slate-800"
            title={video.muted ? 'Unmute' : 'Mute'}
          >
            {video.muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* iOS Safari Tap-to-Unmute Banner */}
      {audioSuspended && isBooted && (
        <button
          type="button"
          onClick={() =>
            void bridgeRef.current?.unlockAudio().then((ok) => {
              if (ok) setAudioSuspended(false);
            })
          }
          className="fixed left-1/2 top-16 z-50 -translate-x-1/2 rounded-full border border-indigo-400/60 bg-indigo-600/95 px-4 py-2 text-xs font-bold text-white shadow-xl backdrop-blur-md"
        >
          Tap here to enable game audio
        </button>
      )}

      {/* Emulator Canvas Viewport */}
      <div
        onClick={bumpHud}
        className={`relative flex flex-1 items-center justify-center ${
          showTouchControls && orientation === 'portrait' ? 'items-start pt-14' : 'items-center'
        }`}
      >
        <div
          style={canvasBoxStyle}
          className="relative overflow-hidden rounded-xl border border-slate-800/90 bg-black shadow-[0_0_50px_rgba(0,0,0,0.85)]"
        >
          <canvas
            ref={canvasRef}
            width={nativeW}
            height={nativeH}
            className={`pv-canvas-pixelated h-full w-full ${filterClass}`}
          />

          {/* Authentic LCD Pixel Grid overlay */}
          {video.filter === 'lcd' && (
            <div className="pv-lcd-grid-overlay absolute inset-0" />
          )}

          {/* Booting / Error overlay */}
          {(!isBooted || bootError) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 p-6 text-center">
              {bootError ? (
                <>
                  <p className="text-sm font-bold text-rose-400">Unable to Launch Game</p>
                  <p className="mt-2 max-w-sm text-xs leading-relaxed text-slate-300">
                    {bootError}
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('/library')}
                    className="mt-4 rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
                  >
                    Back to Library
                  </button>
                </>
              ) : (
                <>
                  <div className="h-8 w-8 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
                  <p className="mt-3 text-xs font-semibold text-slate-300">{statusMessage}</p>
                </>
              )}
            </div>
          )}

          {/* Paused Overlay */}
          {isBooted && isPaused && !showSaves && !showCheats && !showVideo && !showGamepad && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/65 backdrop-blur-[2px]">
              <p className="text-lg font-extrabold tracking-wide text-white">PAUSED</p>
              <button
                type="button"
                onClick={handleTogglePause}
                className="mt-3 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-lg hover:bg-indigo-500"
              >
                <Play className="h-4 w-4 fill-current" /> Resume Game
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Adaptive Touch Controls + Interactive Layout Editor */}
      {showTouchControls && system && (
        <TouchControls
          system={system}
          orientation={orientation}
          layout={layout}
          editMode={editLayout}
          fastForwardActive={fastForward}
          rewindEnabled={video.rewindEnabled}
          onButtonChange={(btn, down) => bridgeRef.current?.setButtonState(btn, down)}
          onQuickSave={() => void handleSaveSlot(1)}
          onToggleFastForward={handleFastForwardTrigger}
          onRewindHold={handleRewindHold}
          onLayoutChange={handleLayoutChange}
          onDoneEdit={() => setEditLayout(false)}
        />
      )}

      {/* Drawers & Modals */}
      {showSaves && (
        <SavesDrawer
          profile={profile}
          isAdmin={isAdmin}
          modName={activeMod?.name ?? null}
          saves={saves}
          busySlot={busySlot}
          onSaveToSlot={handleSaveSlot}
          onLoadSave={handleLoadSave}
          onRenameSave={async (sv, label) => {
            await renameSaveSlot(sv, label);
            await refreshSavesList();
          }}
          onDeleteSave={async (sv) => {
            await removeSaveSlot(sv);
            await refreshSavesList();
            addToast({ type: 'info', title: 'Save slot deleted' });
          }}
          onClose={() => setShowSaves(false)}
        />
      )}

      {showCheats && detail && (
        <CheatsDrawer
          gameId={detail.game.id}
          systemId={detail.game.systemId}
          profile={profile}
          cheats={cheats}
          isAdmin={isAdmin}
          isLiveInGame
          onCheatsChanged={handleCheatsChanged}
          onApplyAndRestart={() => {
            bridgeRef.current?.applyCheats(cheats);
            bridgeRef.current?.restart();
            setShowCheats(false);
            addToast({ type: 'info', title: 'Cheats applied & system restarted' });
          }}
          onClose={() => setShowCheats(false)}
        />
      )}

      {showVideo && detail && (
        <VideoSettingsDrawer
          systemId={detail.game.systemId}
          config={video}
          forceTouchVisible={layout.forceTouchVisible}
          onChangeVideo={handleVideoChange}
          onToggleForceTouch={(force) =>
            handleLayoutChange({ ...layout, forceTouchVisible: force })
          }
          onClose={() => setShowVideo(false)}
        />
      )}

      {showGamepad && system && (
        <GamepadRemapperModal
          system={system}
          gamepadName={connectedGamepad}
          manager={gamepadRef.current}
          config={gamepadMap}
          onSave={(next) => {
            setGamepadMap(next);
            gamepadRef.current?.updateMap(next);
            persistPrefs({ gamepadMapJson: next });
            addToast({ type: 'success', title: 'Controller mapping saved' });
          }}
          onClose={() => setShowGamepad(false)}
        />
      )}
    </div>
  );
}
