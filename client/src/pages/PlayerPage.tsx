import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  FastForward,
  Gamepad2,
  Layers,
  Loader2,
  Maximize2,
  Menu,
  Minimize2,
  Pause,
  Play,
  Save,
  SlidersHorizontal,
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
  mergeLayoutConfig,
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
import { PlayerQuickMenu, type PlayerMenuMode } from '../components/PlayerQuickMenu';
import { NavHintBar, type NavHintItem } from '../components/NavHintBar';
import { useNavBackHandler, useSpatialNav } from '../input/SpatialNavProvider';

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
  const tvModePreference = useAppStore((s) => s.tvModePreference);
  const { isTvMode, setEmulatorGameplayActive } = useSpatialNav();

  const modId = searchParams.get('modId') || null;
  const initialSaveId = searchParams.get('saveId') || null;
  const isAdmin = authData.user.role === 'admin' && profile.profileRole === 'admin';
  const canEditLayout = !profile.isKidLocked || isAdmin;
  const canUseCheats = !profile.isKidLocked || profile.allowCheatsWhenLocked || isAdmin;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bridgeRef = useRef<EmulatorBridge | null>(null);
  const gamepadRef = useRef<GamepadManager | null>(null);
  const rewindHoldTimer = useRef<number | null>(null);
  const sramHashRef = useRef<string>('');
  const sessionStartRef = useRef<number>(Date.now());
  const profileRef = useRef<ProfileDto>(profile);
  profileRef.current = profile;
  const exitingRef = useRef<boolean>(false);
  const returnToPauseRef = useRef<boolean>(false);

  // Snapshot initial deviceClass for ROM boot so toggling TV mode mid-game never restarts the emulator
  const [bootDeviceClass] = useState(() => detectDeviceClass(tvModePreference));
  const deviceClass = useMemo(() => detectDeviceClass(tvModePreference), [tvModePreference]);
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
  const [showTvBootHint, setShowTvBootHint] = useState(false);
  const [exitingState, setExitingState] = useState<{
    remainingMs: number;
    totalMs: number;
  } | null>(null);

  // Fullscreen, Grouped Menus & Drawers / Modals
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeMenu, setActiveMenu] = useState<PlayerMenuMode | null>(null);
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

  // Show brief non-intrusive menu shortcut hint on TV / controller boot
  useEffect(() => {
    if (!isBooted) return;
    if (!isTvMode && !connectedGamepad) return;
    setShowTvBootHint(true);
    const timer = window.setTimeout(() => setShowTvBootHint(false), 4500);
    return () => window.clearTimeout(timer);
  }, [connectedGamepad, isBooted, isTvMode]);

  // Track window resize, orientation & native fullscreen changes
  useEffect(() => {
    const onResize = () => {
      setViewportDims({ w: window.innerWidth, h: window.innerHeight });
      setOrientation(window.innerHeight > window.innerWidth ? 'portrait' : 'landscape');
    };
    const onFullscreenChange = () => {
      const nativeFs = Boolean(document.fullscreenElement);
      setIsFullscreen(nativeFs);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    if (!isFullscreen) {
      setIsFullscreen(true);
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Fallback cleanly to in-app fullscreen (e.g. iOS Safari)
      }
    } else {
      setIsFullscreen(false);
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        }
      } catch {
        // ignore
      }
    }
  }, [isFullscreen]);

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
          api.getPreferences(activeProfile.id, bootDeviceClass).catch(() => null),
          listProfileSaves(activeProfile, gameId!, modId).catch(() => [] as SaveSlotDto[]),
        ]);

        if (cancelled) return;
        setDetail(gameDetail);
        setCheats(gameDetail.cheats);
        setSaves(existingSaves);

        const loadedLayout: LayoutConfig = mergeLayoutConfig(
          prefs?.layoutJson as Partial<LayoutConfig> | null,
        );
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
  }, [addToast, bootDeviceClass, gameId, initialSaveId, modId, profile.id]);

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
        returnToPauseRef.current = false;
        setActiveMenu(null);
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

  const unlockAudioIfNeeded = useCallback(() => {
    if (!audioSuspended) return;
    void bridgeRef.current?.unlockAudio().then((ok) => {
      if (ok) setAudioSuspended(false);
    });
  }, [audioSuspended]);

  const openPauseMenu = useCallback(() => {
    const b = bridgeRef.current;
    if (b?.isRunning() && !b.isPaused()) {
      b.pause();
      setIsPaused(true);
      void syncSramNow();
    }
    setActiveMenu('pause');
  }, [syncSramNow]);

  const resumeFromPauseMenu = useCallback(() => {
    setActiveMenu(null);
    returnToPauseRef.current = false;
    const b = bridgeRef.current;
    if (b?.isRunning() && b.isPaused()) {
      b.resume();
      setIsPaused(false);
    }
  }, []);

  const isAnyOverlayOpen =
    activeMenu !== null ||
    showSaves ||
    showCheats ||
    showVideo ||
    showGamepad ||
    editLayout ||
    Boolean(bootError) ||
    exitingState !== null;

  // Hand off controller/remote input between emulator gameplay and UI spatial navigation cleanly
  useEffect(() => {
    setEmulatorGameplayActive(!isAnyOverlayOpen);
    gamepadRef.current?.setSuppressed(isAnyOverlayOpen);
  }, [isAnyOverlayOpen, setEmulatorGameplayActive]);

  // Always re-enable UI controller browsing when leaving PlayerPage
  useEffect(() => {
    return () => {
      setEmulatorGameplayActive(false);
    };
  }, [setEmulatorGameplayActive]);

  useNavBackHandler(() => setEditLayout(false), editLayout);
  useNavBackHandler(() => navigate('/library'), Boolean(bootError));

  // Keep latest gamepad hotkey handlers in a ref so GamepadManager is created once per session
  const gamepadHandlersRef = useRef({
    handleFastForwardTrigger,
    handleLoadSave,
    handleRewindHold,
    handleSaveSlot,
    openPauseMenu,
    unlockAudioIfNeeded,
    saves,
  });
  gamepadHandlersRef.current = {
    handleFastForwardTrigger,
    handleLoadSave,
    handleRewindHold,
    handleSaveSlot,
    openPauseMenu,
    unlockAudioIfNeeded,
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
          h.openPauseMenu();
        }
      },
      onAnyInput: () => {
        gamepadHandlersRef.current.unlockAudioIfNeeded();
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

  // Desktop keyboard & Google TV Remote gameplay/menu controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      unlockAudioIfNeeded();

      // When any menu/drawer is open, let SpatialNavProvider own all keyboard/remote navigation
      if (isAnyOverlayOpen) {
        return;
      }

      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      const key = e.key;
      const keyCode = e.keyCode;

      // TV Remote Back / Menu / Escape opens the unified Console Pause Menu
      const isMenuTrigger =
        e.code === 'Escape' ||
        key === 'Escape' ||
        key === 'GoBack' ||
        key === 'BrowserBack' ||
        key === 'ContextMenu' ||
        key === 'Menu' ||
        keyCode === 4 ||
        keyCode === 82 ||
        keyCode === 10009 ||
        (isTvMode && e.code === 'Backspace');

      if (isMenuTrigger && !e.repeat) {
        e.preventDefault();
        openPauseMenu();
        return;
      }

      if (key === 'MediaPlayPause' && !e.repeat) {
        e.preventDefault();
        handleTogglePause();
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
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (isAnyOverlayOpen) return;
      const btn = KEYBOARD_MAP[e.code];
      if (btn) {
        e.preventDefault();
        bridgeRef.current?.setButtonState(btn, false);
        return;
      }
      if (e.code === 'Space') {
        handleFastForwardTrigger(false);
      } else if (e.code === 'Backspace' && !isTvMode) {
        handleRewindHold(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    handleFastForwardTrigger,
    handleRewindHold,
    handleTogglePause,
    isAnyOverlayOpen,
    isTvMode,
    openPauseMenu,
    unlockAudioIfNeeded,
  ]);

  // Live video settings changes
  const handleVideoChange = (next: VideoConfig) => {
    setVideo(next);
    const b = bridgeRef.current;
    if (b?.isRunning()) {
      b.setVolume(next.volume);
      b.setMuted(next.muted);
      if (!next.muted && b.isAudioSuspended()) {
        void b.unlockAudio().then((ok) => {
          if (ok) setAudioSuspended(false);
        });
      }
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

    const EXIT_SYNC_TIMEOUT_MS = 2000;
    const startedAt = Date.now();
    let countdownTimer: number | null = null;

    if (bridgeRef.current?.isRunning()) {
      setExitingState({ remainingMs: EXIT_SYNC_TIMEOUT_MS, totalMs: EXIT_SYNC_TIMEOUT_MS });
      countdownTimer = window.setInterval(() => {
        const elapsed = Date.now() - startedAt;
        const remaining = Math.max(0, EXIT_SYNC_TIMEOUT_MS - elapsed);
        setExitingState({ remainingMs: remaining, totalMs: EXIT_SYNC_TIMEOUT_MS });
      }, 100);
    }

    try {
      if (bridgeRef.current?.isRunning()) {
        // Best-effort quick sync bounded to 2s with visible emulator countdown
        await Promise.race([
          Promise.allSettled([syncSramNow(), captureAutosave()]),
          new Promise<void>((resolve) => window.setTimeout(resolve, EXIT_SYNC_TIMEOUT_MS)),
        ]);
      }
    } finally {
      if (countdownTimer !== null) {
        window.clearInterval(countdownTimer);
      }
      if (document.fullscreenElement && document.exitFullscreen) {
        try {
          await document.exitFullscreen();
        } catch {
          // ignore
        }
      }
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
    (deviceClass !== 'desktop' && deviceClass !== 'tv' && !connectedGamepad);

  const isTvImmersive = isTvMode && !editLayout && !bootError;
  const showFullHeader = (!isFullscreen && !isTvImmersive) || editLayout || Boolean(bootError);

  const canvasBoxStyle = useMemo<React.CSSProperties>(() => {
    const isPortraitHandheld = showTouchControls && orientation === 'portrait';
    const headerReserve = !showFullHeader ? 0 : 56;
    const usableH = Math.max(160, viewportDims.h - headerReserve);
    const widthRatio = isPortraitHandheld ? 0.96 : isTvImmersive ? 0.94 : 0.95;
    const heightRatio = isPortraitHandheld ? 0.46 : isTvImmersive ? 0.93 : 0.92;
    const availW = viewportDims.w * layout.viewportScale * widthRatio;
    const availH = usableH * layout.viewportScale * heightRatio;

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
    isTvImmersive,
    layout.viewportScale,
    nativeH,
    nativeW,
    orientation,
    showFullHeader,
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

  const activeCheatsCount = useMemo(() => cheats.filter((c) => c.enabled).length, [cheats]);
  const savedStatesCount = useMemo(
    () => saves.filter((s) => s.saveType === 'state' || s.saveType === 'autosave').length,
    [saves],
  );
  const slot1Save = useMemo(
    () => saves.find((s) => s.saveType === 'state' && s.slotIndex === 1) ?? null,
    [saves],
  );

  const handleToggleMute = () => {
    const nextMuted = !video.muted;
    handleVideoChange({
      ...video,
      muted: nextMuted,
      volume: !nextMuted && video.volume === 0 ? 0.5 : video.volume,
    });
  };

  const openSubDrawer = (
    target: 'saves' | 'cheats' | 'video' | 'gamepad',
    fromPause = false,
  ) => {
    returnToPauseRef.current = fromPause;
    setActiveMenu(null);
    if (target === 'saves') {
      void syncSramNow();
      void refreshSavesList();
      setShowSaves(true);
    } else if (target === 'cheats') {
      setShowCheats(true);
    } else if (target === 'video') {
      setShowVideo(true);
    } else if (target === 'gamepad') {
      setShowGamepad(true);
    }
  };

  const closeSubDrawer = (setter: (v: boolean) => void) => {
    setter(false);
    if (returnToPauseRef.current) {
      returnToPauseRef.current = false;
      setActiveMenu('pause');
    }
  };

  const playerMenuHints: NavHintItem[] = [
    { gamepadKey: 'D-Pad', remoteKey: '▲▼◄►', label: 'Move' },
    { gamepadKey: 'A', remoteKey: 'OK', label: 'Select', tone: 'primary' },
    { gamepadKey: 'B', remoteKey: 'Back', label: activeMenu === 'pause' ? 'Resume' : 'Back', tone: 'danger' },
  ];

  return (
    <div
      className="pv-player-root flex flex-col bg-[#060a14]"
      onPointerDown={unlockAudioIfNeeded}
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

      {/* Clean, Uncrowded Top Toolbar (4 grouped actions on mobile portrait) */}
      {showFullHeader ? (
        <header
          className="relative z-40 flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/95 px-2.5 py-2 sm:px-5"
          style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              disabled={exitingState !== null}
              onClick={() => void handleExitToLibrary()}
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-700/70 bg-slate-900/90 px-2.5 text-xs font-bold text-slate-100 transition hover:bg-slate-800 disabled:opacity-60 sm:px-3"
              title="Save & Return to Library"
              aria-label="Back to Library"
            >
              {exitingState ? (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
              ) : (
                <ArrowLeft className="h-4 w-4" />
              )}
              <span className="hidden sm:inline">{exitingState ? 'Saving...' : 'Library'}</span>
            </button>

            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-white sm:text-sm">
                {detail?.game.title || 'Loading...'}
              </p>
              <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                <span className="truncate">{profile.displayName}</span>
                {activeMod && (
                  <span className="shrink-0 rounded bg-fuchsia-600/80 px-1.5 py-0.2 font-bold text-white">
                    {activeMod.name}
                  </span>
                )}
                {fastForward && (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-indigo-600/85 px-1.5 py-0.2 font-bold text-white">
                    <FastForward className="h-2.5 w-2.5" /> {video.fastForwardSpeed}×
                  </span>
                )}
                {video.muted && (
                  <span className="shrink-0 rounded bg-rose-950/90 px-1.5 py-0.2 font-semibold text-rose-300 ring-1 ring-rose-500/40">
                    Muted
                  </span>
                )}
                {connectedGamepad && (
                  <span className="hidden shrink-0 rounded bg-emerald-900/70 px-1.5 text-emerald-300 sm:inline">
                    Gamepad Active
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Clean Grouped Action Controls */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleTogglePause}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border text-xs font-semibold transition md:w-auto md:gap-1.5 md:px-2.5 ${
                isPaused
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-slate-700/70 bg-slate-900/90 text-slate-200 hover:bg-slate-800'
              }`}
              title={isPaused ? 'Resume Game' : 'Pause Game'}
              aria-label={isPaused ? 'Resume Game' : 'Pause Game'}
            >
              {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
              <span className="hidden md:inline">{isPaused ? 'Resume' : 'Pause'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void refreshSavesList();
                setActiveMenu((prev) => (prev === 'game' ? null : 'game'));
              }}
              className={`relative inline-flex h-9 w-9 items-center justify-center rounded-xl border text-xs font-semibold transition md:w-auto md:gap-1.5 md:px-3 ${
                activeMenu === 'game'
                  ? 'border-indigo-400 bg-indigo-600 text-white'
                  : 'border-slate-700/70 bg-slate-900/90 text-slate-100 hover:bg-slate-800'
              }`}
              title="Game Menu (Saves, Cheats, Speed & Rewind)"
              aria-label="Game Menu"
            >
              <Layers className="h-4 w-4 text-indigo-400" />
              <span className="hidden md:inline">Game</span>
              {(fastForward || activeCheatsCount > 0) && activeMenu !== 'game' && (
                <span
                  className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${
                    fastForward ? 'bg-indigo-400' : 'bg-amber-400'
                  }`}
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveMenu((prev) => (prev === 'controls' ? null : 'controls'))}
              className={`relative inline-flex h-9 w-9 items-center justify-center rounded-xl border text-xs font-semibold transition md:w-auto md:gap-1.5 md:px-3 ${
                activeMenu === 'controls' || editLayout
                  ? 'border-indigo-400 bg-indigo-600 text-white'
                  : 'border-slate-700/70 bg-slate-900/90 text-slate-100 hover:bg-slate-800'
              }`}
              title="Controls Menu (Touch Layout & Controller Mapping)"
              aria-label="Controls Menu"
            >
              <Gamepad2 className="h-4 w-4" />
              <span className="hidden md:inline">Controls</span>
              {connectedGamepad && activeMenu !== 'controls' && !editLayout && (
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400" />
              )}
            </button>

            <button
              type="button"
              onClick={() => openSubDrawer('video', false)}
              className={`relative inline-flex h-9 w-9 items-center justify-center rounded-xl border text-xs font-semibold transition md:w-auto md:gap-1.5 md:px-3 ${
                showVideo
                  ? 'border-indigo-400 bg-indigo-600 text-white'
                  : 'border-slate-700/70 bg-slate-900/90 text-slate-100 hover:bg-slate-800'
              }`}
              title="Display, Audio, Fullscreen & TV Settings"
              aria-label="Display & Audio Settings"
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span className="hidden md:inline">Display</span>
              {video.muted && !showVideo && (
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-rose-400" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleToggleFullscreen()}
              className={`hidden h-9 w-9 items-center justify-center rounded-xl border transition md:inline-flex ${
                isFullscreen
                  ? 'border-indigo-400 bg-indigo-600 text-white'
                  : 'border-slate-700/70 bg-slate-900/90 text-slate-200 hover:bg-slate-800'
              }`}
              title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          </div>
        </header>
      ) : isTvImmersive ? (
        /* Unobtrusive corner Menu trigger in TV Mode (for pointer/air-mouse users) */
        <button
          type="button"
          data-nav-skip="true"
          onClick={openPauseMenu}
          className="fixed right-5 top-4 z-40 inline-flex items-center gap-1.5 rounded-full border border-slate-700/60 bg-slate-950/60 px-3 py-1.5 text-xs font-semibold text-slate-300 opacity-55 backdrop-blur-md transition hover:opacity-100 hover:text-white"
          title="Open Pause Menu"
        >
          <Menu className="h-3.5 w-3.5" /> Menu
        </button>
      ) : (
        /* Condensed Floating Pill Menu in Fullscreen Mode */
        <div
          className="fixed right-3 top-2.5 z-40 flex items-center gap-1 rounded-full border border-slate-700/70 bg-slate-950/85 px-2 py-1 shadow-xl backdrop-blur-md"
          style={{ top: 'max(0.6rem, env(safe-area-inset-top))' }}
        >
          <button
            type="button"
            onClick={openPauseMenu}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold text-slate-100 hover:bg-slate-800 hover:text-white"
            title="Open In-Game Menu"
          >
            <Menu className="h-3.5 w-3.5" />
            <span>Menu</span>
          </button>

          <div className="h-3.5 w-px bg-slate-700/80" />

          <button
            type="button"
            onClick={handleTogglePause}
            className={`rounded-full p-1.5 transition ${
              isPaused ? 'bg-indigo-600 text-white' : 'text-slate-200 hover:bg-slate-800'
            }`}
            title={isPaused ? 'Resume' : 'Pause'}
          >
            {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => openSubDrawer('saves', false)}
            className="rounded-full p-1.5 text-indigo-300 hover:bg-slate-800 hover:text-indigo-200"
            title="Save States"
          >
            <Save className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            className="rounded-full p-1.5 text-slate-200 hover:bg-slate-800"
            title="Exit Fullscreen"
          >
            <Minimize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Audio Unlock Banner (supports Tap, Controller Press, or TV Remote OK) */}
      {audioSuspended && isBooted && (
        <button
          type="button"
          onClick={unlockAudioIfNeeded}
          className="fixed left-1/2 top-16 z-50 -translate-x-1/2 rounded-full border border-indigo-400/60 bg-indigo-600/95 px-4 py-2 text-xs font-bold text-white shadow-xl backdrop-blur-md"
        >
          {isTvMode || connectedGamepad
            ? 'Press any button to enable game audio'
            : 'Tap here to enable game audio'}
        </button>
      )}

      {/* Brief TV / Controller Menu Shortcut Hint on Boot */}
      {showTvBootHint && !isAnyOverlayOpen && (
        <div
          data-nav-skip="true"
          className="pointer-events-none fixed bottom-5 left-1/2 z-40 -translate-x-1/2 rounded-full border border-slate-700/80 bg-slate-950/90 px-4 py-2 text-xs font-medium text-slate-200 shadow-2xl backdrop-blur-md"
        >
          Press <span className="font-mono font-bold text-indigo-300">L3 + R3</span>, hold{' '}
          <span className="font-mono font-bold text-indigo-300">Select + Start</span>, or press{' '}
          <span className="font-mono font-bold text-indigo-300">Back</span> for Pause Menu
        </div>
      )}

      {/* PocketVault Emulator Exit-Saving Overlay (distinct from in-game UI) */}
      {exitingState && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xs rounded-2xl border border-indigo-500/40 bg-slate-900/95 p-5 text-center shadow-2xl">
            <div className="mx-auto inline-flex items-center gap-1.5 rounded-full border border-indigo-500/40 bg-indigo-950/70 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-300">
              <Save className="h-3 w-3" /> PocketVault Emulator
            </div>

            <div className="mt-4 flex items-center justify-center">
              <Loader2 className="h-7 w-7 animate-spin text-indigo-400" />
            </div>

            <p className="mt-3 text-sm font-bold text-white">Saving emulator state...</p>
            <p className="mt-1 text-xs text-slate-400">
              Syncing auto-save &amp; battery data before returning to Library
            </p>

            <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-indigo-500 transition-[width] duration-100 ease-linear"
                style={{
                  width: `${Math.min(
                    100,
                    Math.max(
                      8,
                      Math.round(
                        ((exitingState.totalMs - exitingState.remainingMs) / exitingState.totalMs) *
                          100,
                      ),
                    ),
                  )}%`,
                }}
              />
            </div>

            <p className="mt-2 font-mono text-[11px] font-semibold text-slate-300">
              Returning in {(exitingState.remainingMs / 1000).toFixed(1)}s
            </p>
          </div>
        </div>
      )}

      {/* Emulator Canvas Viewport */}
      <div
        className={`relative flex flex-1 items-center justify-center ${
          showTouchControls && orientation === 'portrait'
            ? isFullscreen
              ? 'items-start pt-12'
              : 'items-start pt-3'
            : 'items-center'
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
                    data-nav-autofocus="true"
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

          {/* Simple Paused Overlay (shown when paused via toolbar Pause button without Pause Menu open) */}
          {isBooted && isPaused && !isAnyOverlayOpen && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/65 backdrop-blur-[2px]">
              <p className="text-lg font-extrabold tracking-wide text-white">PAUSED</p>
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTogglePause}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-lg hover:bg-indigo-500"
                >
                  <Play className="h-4 w-4 fill-current" /> Resume
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMenu('pause')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-2 text-xs font-bold text-slate-100 hover:bg-slate-800"
                >
                  <Menu className="h-4 w-4" /> Menu
                </button>
              </div>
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

      {/* Grouped Menus (Game Menu, Controls Menu, & Console Pause Menu) */}
      {activeMenu && (
        <PlayerQuickMenu
          mode={activeMenu}
          gameTitle={detail?.game.title || 'Game'}
          systemShortName={system?.shortName}
          modName={activeMod?.name ?? null}
          profileName={profile.displayName}
          isFullscreen={isFullscreen}
          fastForward={fastForward}
          video={video}
          canUseCheats={canUseCheats}
          canEditLayout={canEditLayout}
          activeCheatsCount={activeCheatsCount}
          totalCheatsCount={cheats.length}
          savedSlotsCount={savedStatesCount}
          hasSlot1Save={Boolean(slot1Save)}
          busySlot={busySlot}
          connectedGamepad={connectedGamepad}
          forceTouchVisible={layout.forceTouchVisible}
          isTvMode={isTvMode}
          exiting={exitingState !== null}
          onClose={() => setActiveMenu(null)}
          onResume={resumeFromPauseMenu}
          onQuickSave={() => void handleSaveSlot(1)}
          onQuickLoad={() => {
            if (slot1Save) {
              setActiveMenu(null);
              void handleLoadSave(slot1Save);
            }
          }}
          onToggleFastForward={() => handleFastForwardTrigger(true)}
          onChangeFastForwardSpeed={(speed) => handleVideoChange({ ...video, fastForwardSpeed: speed })}
          onRewindHold={handleRewindHold}
          onToggleMute={handleToggleMute}
          onOpenSaves={() => openSubDrawer('saves', activeMenu === 'pause')}
          onOpenCheats={() => openSubDrawer('cheats', activeMenu === 'pause')}
          onOpenControlsMenu={() => {
            if (isTvMode && !canEditLayout) {
              openSubDrawer('gamepad', activeMenu === 'pause');
            } else {
              returnToPauseRef.current = activeMenu === 'pause';
              setActiveMenu('controls');
            }
          }}
          onOpenGamepadMapper={() => openSubDrawer('gamepad', returnToPauseRef.current || activeMenu === 'pause')}
          onOpenTouchEditor={() => {
            returnToPauseRef.current = false;
            setActiveMenu(null);
            setEditLayout(true);
          }}
          onToggleForceTouch={(force) =>
            handleLayoutChange({ ...layout, forceTouchVisible: force })
          }
          onOpenDisplaySettings={() => openSubDrawer('video', activeMenu === 'pause')}
          onToggleFullscreen={() => void handleToggleFullscreen()}
          onRestartGame={() => {
            bridgeRef.current?.restart();
            resumeFromPauseMenu();
            addToast({ type: 'info', title: 'Cartridge restarted' });
          }}
          onExitToLibrary={() => {
            setActiveMenu(null);
            void handleExitToLibrary();
          }}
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
          onClose={() => closeSubDrawer(setShowSaves)}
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
            returnToPauseRef.current = false;
            setShowCheats(false);
            if (bridgeRef.current?.isPaused()) {
              bridgeRef.current.resume();
              setIsPaused(false);
            }
            addToast({ type: 'info', title: 'Cheats applied & system restarted' });
          }}
          onClose={() => closeSubDrawer(setShowCheats)}
        />
      )}

      {showVideo && (
        <VideoSettingsDrawer
          systemId={detail?.game.systemId ?? 'gba'}
          config={video}
          isFullscreen={isFullscreen}
          onChangeVideo={handleVideoChange}
          onToggleFullscreen={() => void handleToggleFullscreen()}
          onClose={() => closeSubDrawer(setShowVideo)}
        />
      )}

      {showGamepad && (system ?? getSystemById('gba')) && (
        <GamepadRemapperModal
          system={(system ?? getSystemById('gba'))!}
          gamepadName={connectedGamepad}
          manager={gamepadRef.current}
          config={gamepadMap}
          onSave={(next) => {
            setGamepadMap(next);
            gamepadRef.current?.updateMap(next);
            persistPrefs({ gamepadMapJson: next });
            addToast({ type: 'success', title: 'Controller mapping saved' });
          }}
          onClose={() => closeSubDrawer(setShowGamepad)}
        />
      )}

      {/* Controller / TV Remote Legend Bar while any in-game menu or drawer is open */}
      {isAnyOverlayOpen && !editLayout && !exitingState && (
        <NavHintBar hints={playerMenuHints} className="z-[85]" />
      )}
    </div>
  );
}
