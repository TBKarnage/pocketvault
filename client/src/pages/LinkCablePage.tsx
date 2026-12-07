import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Cable,
  Check,
  Copy,
  Gamepad2,
  Globe,
  Loader2,
  Lock,
  Move,
  Radio,
  RefreshCw,
  Save,
  Search,
  Users,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { getSystemById, type VirtualButton } from '@shared/systems.config';
import {
  api,
  type AuthMeResponse,
  type GameDetailResponse,
  type GameSummaryDto,
  type ProfileDto,
} from '../api/client';
import {
  DEFAULT_GAMEPAD_MAP,
  DEFAULT_LAYOUT_CONFIG,
  detectDeviceClass,
  mergeLayoutConfig,
  useAppStore,
  type GamepadMapConfig,
  type LayoutConfig,
} from '../store/useAppStore';
import { applyRomPatch } from '../patching';
import { downloadSaveBytes, listProfileSaves, persistSave } from '../storage/saveSync';
import { GamepadManager } from '../emulator/GamepadManager';
import { MgbaLinkHost } from '../link/MgbaLinkHost';
import {
  LinkSessionClient,
  uint8ToBase64,
  type LinkPeerInfo,
  type LinkRoomVisibility,
  type LinkSystemId,
  type PartnerPayloadMsg,
  type PublicLinkRoom,
} from '../link/LinkSessionClient';
import { ProfileAvatar } from '../components/ProfileAvatar';
import { TouchControls } from '../components/TouchControls';
import { GamepadRemapperModal } from '../components/GamepadRemapperModal';

interface LinkCablePageProps {
  authData: AuthMeResponse;
  profile: ProfileDto;
}

type LinkPhase = 'lobby' | 'waiting' | 'linking' | 'active';
type LinkRole = 'host' | 'partner' | null;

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

function systemsCompatible(a: string, b: string): boolean {
  if (a === 'gba' || b === 'gba') return a === b;
  return true;
}

export function LinkCablePage({ authData, profile }: LinkCablePageProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const addToast = useAppStore((s) => s.addToast);

  const initialGameId = searchParams.get('gameId') || '';
  const initialModId = searchParams.get('modId') || null;
  const isAdmin = authData.user.role === 'admin' && profile.profileRole === 'admin';
  const canEditLayout = !profile.isKidLocked || isAdmin;

  const [deviceClass] = useState(() => detectDeviceClass());
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(() =>
    window.innerHeight > window.innerWidth ? 'portrait' : 'landscape',
  );

  // Library selection state
  const [games, setGames] = useState<GameSummaryDto[]>([]);
  const [loadingGames, setLoadingGames] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGameId, setSelectedGameId] = useState(initialGameId);
  const [selectedGameDetail, setSelectedGameDetail] = useState<GameDetailResponse | null>(null);
  const [selectedModId, setSelectedModId] = useState<string | null>(initialModId);

  // Lobby & Link session state
  const [wsConnected, setWsConnected] = useState(false);
  const [lobbyRooms, setLobbyRooms] = useState<PublicLinkRoom[]>([]);
  const [visibility, setVisibility] = useState<LinkRoomVisibility>('lobby');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [phase, setPhase] = useState<LinkPhase>('lobby');
  const [role, setRole] = useState<LinkRole>(null);
  const [activeRoom, setActiveRoom] = useState<PublicLinkRoom | null>(null);
  const [statusText, setStatusText] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [savingExit, setSavingExit] = useState(false);

  // Controls & Audio
  const [muted, setMuted] = useState(false);
  const [layout, setLayout] = useState<LayoutConfig>(DEFAULT_LAYOUT_CONFIG);
  const [gamepadMap, setGamepadMap] = useState<GamepadMapConfig>(DEFAULT_GAMEPAD_MAP);
  const [connectedGamepad, setConnectedGamepad] = useState<string | null>(null);
  const [editLayout, setEditLayout] = useState(false);
  const [showGamepad, setShowGamepad] = useState(false);

  // Refs for canvases, video, engine, WS/WebRTC client
  const emuCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hostCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const partnerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);

  const clientRef = useRef<LinkSessionClient | null>(null);
  const mgbaHostRef = useRef<MgbaLinkHost | null>(null);
  const gamepadRef = useRef<GamepadManager | null>(null);

  const roleRef = useRef<LinkRole>(null);
  roleRef.current = role;
  const phaseRef = useRef<LinkPhase>('lobby');
  phaseRef.current = phase;
  const selectedGameRef = useRef<GameSummaryDto | null>(null);
  const selectedModIdRef = useRef<string | null>(selectedModId);
  selectedModIdRef.current = selectedModId;
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const selectedGame = useMemo(
    () => games.find((g) => g.id === selectedGameId) ?? null,
    [games, selectedGameId],
  );
  selectedGameRef.current = selectedGame;

  const selectedMod = useMemo(
    () =>
      selectedModId && selectedGameDetail
        ? selectedGameDetail.mods.find((m) => m.id === selectedModId) ?? null
        : null,
    [selectedGameDetail, selectedModId],
  );

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return games;
    return games.filter(
      (g) =>
        g.title.toLowerCase().includes(q) || g.systemId.toLowerCase().includes(q),
    );
  }, [games, searchQuery]);

  // Track orientation
  useEffect(() => {
    const onResize = () => {
      setOrientation(window.innerHeight > window.innerWidth ? 'portrait' : 'landscape');
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  // Load user's library & saved layout/gamepad preferences
  useEffect(() => {
    let cancelled = false;
    setLoadingGames(true);
    Promise.all([
      api.getGames({ profileId: profile.id }),
      api.getPreferences(profile.id, deviceClass).catch(() => null),
    ])
      .then(([gamesRes, prefs]) => {
        if (cancelled) return;
        const list = gamesRes.games;
        setGames(list);
        if (!selectedGameId && list.length > 0) {
          setSelectedGameId(list[0].id);
        }
        if (prefs?.layoutJson) {
          setLayout(mergeLayoutConfig(prefs.layoutJson as Partial<LayoutConfig>));
        }
        if (prefs?.gamepadMapJson) {
          setGamepadMap({
            ...DEFAULT_GAMEPAD_MAP,
            ...(prefs.gamepadMapJson as Partial<GamepadMapConfig>),
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          addToast({ type: 'error', title: 'Failed to load games library' });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingGames(false);
      });
    return () => {
      cancelled = true;
    };
  }, [addToast, deviceClass, profile.id]);

  // Load mods for selected game
  useEffect(() => {
    if (!selectedGameId) {
      setSelectedGameDetail(null);
      return;
    }
    let cancelled = false;
    api
      .getGameDetail(selectedGameId, profile.id)
      .then((d) => {
        if (cancelled) return;
        setSelectedGameDetail(d);
        if (selectedModId && !d.mods.some((m) => m.id === selectedModId)) {
          setSelectedModId(null);
        }
      })
      .catch(() => {
        if (!cancelled) setSelectedGameDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [profile.id, selectedGameId, selectedModId]);

  // Attach remote stream whenever <video> mounts in active partner view
  useEffect(() => {
    if (phase === 'active' && role === 'partner' && remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
      void remoteVideoRef.current.play().catch(() => {});
    }
  }, [phase, role]);

  // Persist Host's P1 save and send P2 save back to Partner
  const syncBothSavesFromHost = useCallback(async () => {
    const host = mgbaHostRef.current;
    const game = selectedGameRef.current;
    if (!host?.isRunning() || !game) return;
    const { p1Save, p2Save } = host.getPlayerSaves();
    if (p1Save && p1Save.byteLength > 0) {
      await persistSave({
        profile: profileRef.current,
        gameId: game.id,
        modId: selectedModIdRef.current,
        saveType: 'sram',
        slotIndex: null,
        data: p1Save,
      }).catch(() => {});
    }
    if (p2Save && p2Save.byteLength > 0) {
      clientRef.current?.sendPartnerSaveSync(p2Save);
    }
  }, []);

  // Load a ROM (+ optional mod patch) and latest SRAM for a given game
  const loadRomAndSram = useCallback(
    async (
      gameId: string,
      modId: string | null,
      fetchOwnSram: boolean,
    ): Promise<{ romBytes: Uint8Array; fileName: string; sram: Uint8Array | null }> => {
      const { buffer: baseRom, fileName } = await api.fetchRomBuffer(gameId);
      let finalRom = baseRom;
      if (modId) {
        const { buffer: patchBuf, format } = await api.fetchModBuffer(modId);
        finalRom = applyRomPatch(baseRom, patchBuf, format);
      }
      let sram: Uint8Array | null = null;
      if (fetchOwnSram) {
        const existingSaves = await listProfileSaves(profileRef.current, gameId, modId).catch(
          () => [],
        );
        const sramRecord = existingSaves.find((s) => s.saveType === 'sram');
        if (sramRecord) {
          sram = await downloadSaveBytes(sramRecord).catch(() => null);
        }
      }
      return { romBytes: finalRom, fileName, sram };
    },
    [],
  );

  // Boot dual-console mGBA on Host once Partner sends their ROM/save payload
  const bootHostLinkSession = useCallback(
    async (payload: PartnerPayloadMsg) => {
      const hostGame = selectedGameRef.current;
      if (!hostGame) return;

      setPhase('linking');
      setStatusText('Loading both cartridges & battery saves...');

      try {
        const [p1Data, p2Data] = await Promise.all([
          loadRomAndSram(hostGame.id, selectedModIdRef.current, true),
          loadRomAndSram(payload.gameId, payload.modId, false),
        ]);

        const p2SramBytes = payload.sramBase64
          ? Uint8Array.from(atob(payload.sramBase64), (c) => c.charCodeAt(0))
          : null;

        setStatusText('Booting dual-console mGBA Link Cable...');

        // Ensure canvases exist in DOM
        const emuCanvas = emuCanvasRef.current;
        const hostCanvas = hostCanvasRef.current;
        const partnerCanvas = partnerCanvasRef.current;
        if (!emuCanvas || !hostCanvas || !partnerCanvas) {
          throw new Error('Link canvases not ready');
        }

        const mgba = new MgbaLinkHost();
        mgbaHostRef.current = mgba;

        await mgba.start({
          emuCanvas,
          hostCanvas,
          partnerCanvas,
          p1RomBytes: p1Data.romBytes,
          p1FileName: p1Data.fileName,
          p1Sram: p1Data.sram,
          p2RomBytes: p2Data.romBytes,
          p2FileName: payload.romFileName || p2Data.fileName,
          p2Sram: p2SramBytes,
          volume: 0.85,
          muted,
          onCrash: () => {
            addToast({
              type: 'error',
              title: 'Link Cable core crashed',
              detail: 'Try reconnecting the Link Cable session.',
            });
          },
        });

        setStatusText('Connecting live WebRTC Link stream to partner...');
        await clientRef.current?.startHostWebRtc(partnerCanvas);
        clientRef.current?.sendSessionReady();

        setPhase('active');
        setStatusText('');
        addToast({
          type: 'success',
          title: 'Link Cable Connected!',
          detail: 'Both consoles are linked and running.',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to start Link Cable';
        addToast({ type: 'error', title: 'Link Cable Error', detail: msg });
        await mgbaHostRef.current?.stop();
        mgbaHostRef.current = null;
        clientRef.current?.leaveRoom();
        setPhase('lobby');
        setRole(null);
        setActiveRoom(null);
      }
    },
    [addToast, loadRomAndSram, muted],
  );

  // Partner: send gameId + modId + battery .sav to Host right after joining
  const sendPartnerInfoToHost = useCallback(async () => {
    const myGame = selectedGameRef.current;
    if (!myGame) return;
    setStatusText('Sending your battery save (.sav) to Link Host...');
    try {
      const existingSaves = await listProfileSaves(
        profileRef.current,
        myGame.id,
        selectedModIdRef.current,
      ).catch(() => []);
      const sramRecord = existingSaves.find((s) => s.saveType === 'sram');
      const sramBytes = sramRecord ? await downloadSaveBytes(sramRecord).catch(() => null) : null;

      clientRef.current?.sendPartnerPayload({
        gameId: myGame.id,
        modId: selectedModIdRef.current,
        romFileName: myGame.fileName,
        sramBase64: sramBytes ? uint8ToBase64(sramBytes) : null,
      });
      setStatusText('Waiting for Host to boot dual-console Link Cable...');
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Failed to prepare Link save',
        detail: err instanceof Error ? err.message : undefined,
      });
    }
  }, [addToast]);

  // Initialize WebSocket / WebRTC LinkSessionClient
  useEffect(() => {
    const client = new LinkSessionClient({
      onConnectionChange: (connected) => setWsConnected(connected),
      onLobbyUpdate: (rooms) => setLobbyRooms(rooms),
      onRoomCreated: (room) => {
        setActiveRoom(room);
        setRole('host');
        setPhase('waiting');
      },
      onRoomJoined: (room) => {
        setActiveRoom(room);
        setRole('partner');
        setPhase('linking');
        void sendPartnerInfoToHost();
      },
      onPartnerJoined: (room, partner: LinkPeerInfo) => {
        setActiveRoom(room);
        setPhase('linking');
        setStatusText(`${partner.displayName} connected! Receiving battery save...`);
      },
      onPartnerPayload: (payload) => {
        void bootHostLinkSession(payload);
      },
      onSessionReady: () => {
        setPhase('active');
        setStatusText('');
        addToast({
          type: 'success',
          title: 'Link Cable Connected!',
          detail: 'You are controlling Player 2.',
        });
      },
      onRemoteStream: (stream) => {
        remoteStreamRef.current = stream;
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = stream;
          void remoteVideoRef.current.play().catch(() => {});
        }
      },
      onRemoteInput: (button, pressed) => {
        mgbaHostRef.current?.setPlayerButton(2, button, pressed);
      },
      onPartnerSaveSync: (sramBytes) => {
        const myGame = selectedGameRef.current;
        if (!myGame || sramBytes.byteLength === 0) return;
        void persistSave({
          profile: profileRef.current,
          gameId: myGame.id,
          modId: selectedModIdRef.current,
          saveType: 'sram',
          slotIndex: null,
          data: sramBytes,
        })
          .then(() => {
            addToast({
              type: 'success',
              title: 'Link save synced',
              detail: 'Your battery save (.sav) has been updated.',
            });
          })
          .catch(() => {});
      },
      onRequestSaveSync: () => {
        void syncBothSavesFromHost();
      },
      onPeerDisconnected: (reason) => {
        void (async () => {
          if (roleRef.current === 'host') {
            await syncBothSavesFromHost();
            await mgbaHostRef.current?.stop();
            mgbaHostRef.current = null;
          }
          remoteStreamRef.current = null;
          setPhase('lobby');
          setRole(null);
          setActiveRoom(null);
          addToast({ type: 'info', title: 'Link Cable Disconnected', detail: reason });
        })();
      },
      onError: (message) => {
        addToast({ type: 'error', title: 'Link Cable', detail: message });
      },
    });

    clientRef.current = client;
    client.connect();

    return () => {
      void mgbaHostRef.current?.stop();
      mgbaHostRef.current = null;
      client.destroy();
      clientRef.current = null;
    };
  }, [addToast, bootHostLinkSession, sendPartnerInfoToHost, syncBothSavesFromHost]);

  // Periodic save sync while Host is active (every 25s)
  useEffect(() => {
    if (phase !== 'active' || role !== 'host') return;
    const timer = window.setInterval(() => {
      void syncBothSavesFromHost();
    }, 25_000);
    return () => window.clearInterval(timer);
  }, [phase, role, syncBothSavesFromHost]);

  // Unified local button input dispatcher (P1 on Host, P2 over WebRTC/WS on Partner)
  const sendLocalButton = useCallback((btn: VirtualButton, pressed: boolean) => {
    if (phaseRef.current !== 'active') return;
    if (roleRef.current === 'host') {
      mgbaHostRef.current?.setPlayerButton(1, btn, pressed);
    } else if (roleRef.current === 'partner') {
      clientRef.current?.sendP2Input(btn, pressed);
    }
  }, []);

  // Desktop keyboard input while in active Link session
  useEffect(() => {
    if (phase !== 'active') return;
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
        sendLocalButton(btn, true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const btn = KEYBOARD_MAP[e.code];
      if (btn) {
        e.preventDefault();
        sendLocalButton(btn, false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [phase, sendLocalButton]);

  // Physical Gamepad support during Link session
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
      onButtonChange: (btn, pressed) => sendLocalButton(btn, pressed),
      onHotkeyPress: () => {},
    });
    gamepadRef.current = mgr;
    mgr.start();
    return () => {
      mgr.stop();
      gamepadRef.current = null;
    };
  }, [addToast, sendLocalButton]);

  useEffect(() => {
    gamepadRef.current?.updateMap(gamepadMap);
  }, [gamepadMap]);

  const handleHostRoom = () => {
    if (!selectedGame) {
      addToast({ type: 'warning', title: 'Select a game first' });
      return;
    }
    clientRef.current?.createRoom({
      profileId: profile.id,
      displayName: profile.displayName,
      avatarKey: profile.avatarKey,
      gameId: selectedGame.id,
      gameTitle: selectedGame.title,
      modId: selectedMod?.id ?? null,
      modName: selectedMod?.name ?? null,
      systemId: selectedGame.systemId as LinkSystemId,
      visibility,
    });
  };

  const handleJoinRoom = (code: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) {
      addToast({ type: 'warning', title: 'Enter a 6-character room code' });
      return;
    }
    if (!selectedGame) {
      addToast({ type: 'warning', title: 'Select your game first before joining' });
      return;
    }
    clientRef.current?.joinRoom({
      roomCode: clean,
      profileId: profile.id,
      displayName: profile.displayName,
      avatarKey: profile.avatarKey,
      gameId: selectedGame.id,
      gameTitle: selectedGame.title,
      modId: selectedMod?.id ?? null,
      modName: selectedMod?.name ?? null,
      systemId: selectedGame.systemId as LinkSystemId,
    });
  };

  const handleDisconnectAndSave = async () => {
    setSavingExit(true);
    try {
      if (role === 'host') {
        await syncBothSavesFromHost();
        await new Promise((r) => window.setTimeout(r, 250));
        await mgbaHostRef.current?.stop();
        mgbaHostRef.current = null;
      } else if (role === 'partner') {
        clientRef.current?.requestSaveSync();
        await new Promise((r) => window.setTimeout(r, 400));
      }
      clientRef.current?.leaveRoom();
      remoteStreamRef.current = null;
      setPhase('lobby');
      setRole(null);
      setActiveRoom(null);
    } finally {
      setSavingExit(false);
    }
  };

  const handleCopyCode = () => {
    if (!activeRoom?.roomCode) return;
    void navigator.clipboard?.writeText(activeRoom.roomCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const activeSystem = selectedGame ? getSystemById(selectedGame.systemId) : undefined;
  const showTouchControls =
    phase === 'active' &&
    (editLayout || layout.forceTouchVisible || (deviceClass !== 'desktop' && !connectedGamepad));

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#060a14] text-slate-100">
      {/* Offscreen canvases used by Host's dual-console mGBA engine */}
      <canvas ref={emuCanvasRef} width={240} height={160} className="hidden" />
      <canvas ref={partnerCanvasRef} width={240} height={160} className="hidden" />

      {/* Top Header */}
      <header className="sticky top-0 z-40 flex items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/95 px-4 py-2.5 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          {phase === 'active' ? (
            <button
              type="button"
              disabled={savingExit}
              onClick={() => void handleDisconnectAndSave()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/50 bg-rose-950/50 px-3 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-900/60 disabled:opacity-60"
            >
              {savingExit ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ArrowLeft className="h-3.5 w-3.5" />
              )}
              {savingExit ? 'Syncing Saves...' : 'Disconnect & Save'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (phase !== 'lobby') {
                  clientRef.current?.leaveRoom();
                }
                navigate('/library');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Library
            </button>
          )}

          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/40">
              <Cable className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-extrabold tracking-tight text-white">Link Cable</h1>
              <p className="flex items-center gap-1.5 text-[10px] text-slate-400">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    wsConnected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
                  }`}
                />
                {phase === 'active' && activeRoom
                  ? `${activeRoom.host.displayName} ↔ ${activeRoom.partner?.displayName ?? 'Partner'} (${role === 'host' ? 'P1' : 'P2'})`
                  : wsConnected
                    ? 'Ready for Local & Internet Link'
                    : 'Connecting to Link Lobby...'}
              </p>
            </div>
          </div>
        </div>

        {/* Active session controls */}
        {phase === 'active' && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (role === 'host') {
                  void syncBothSavesFromHost().then(() =>
                    addToast({ type: 'success', title: 'Synced both P1 & P2 saves' }),
                  );
                } else {
                  clientRef.current?.requestSaveSync();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-800"
              title="Sync Battery Saves Now"
            >
              <Save className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden sm:inline">Sync Saves</span>
            </button>

            <button
              type="button"
              onClick={() => setShowGamepad(true)}
              className="rounded-xl border border-slate-700/70 bg-slate-900 p-2 text-slate-200 hover:bg-slate-800"
              title="Controller Mapping"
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
                    : 'border-slate-700/70 bg-slate-900 text-slate-200 hover:bg-slate-800'
                }`}
                title="Customize Touch UI"
              >
                <Move className="h-4 w-4" />
              </button>
            )}

            {role === 'host' && (
              <button
                type="button"
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  mgbaHostRef.current?.setMuted(next);
                  if (!next) void mgbaHostRef.current?.unlockAudio();
                }}
                className="rounded-xl border border-slate-700/70 bg-slate-900 p-2 text-slate-200 hover:bg-slate-800"
                title={muted ? 'Unmute' : 'Mute'}
              >
                {muted ? (
                  <VolumeX className="h-4 w-4 text-rose-400" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
            )}
          </div>
        )}
      </header>

      {/* PHASE: LOBBY */}
      {phase === 'lobby' && (
        <main className="mx-auto grid w-full max-w-6xl flex-1 gap-6 p-4 sm:p-6 lg:grid-cols-12">
          {/* Left Column: Pick Your Cartridge */}
          <section className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                1. Choose Your Cartridge
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Pick the game &amp; save you want to bring to the Link Cable (e.g. Pokémon Ruby &amp;
                Sapphire, FireRed &amp; LeafGreen, or Mario Kart).
              </p>

              <div className="relative mt-3">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter your games..."
                  className="w-full rounded-xl border border-slate-800 bg-slate-950/80 py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="mt-2.5 max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {loadingGames ? (
                  <div className="flex items-center justify-center py-8 text-xs text-slate-400">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading library...
                  </div>
                ) : filteredGames.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">No games found.</p>
                ) : (
                  filteredGames.map((g) => {
                    const active = g.id === selectedGameId;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          setSelectedGameId(g.id);
                          setSelectedModId(null);
                        }}
                        className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                          active
                            ? 'border-indigo-500 bg-indigo-950/50 text-white'
                            : 'border-slate-800/80 bg-slate-950/40 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <span className="truncate text-xs font-semibold">{g.title}</span>
                        <span className="ml-2 shrink-0 rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-300">
                          {g.systemId}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Optional Mod selector if game has ROM hacks/mods */}
              {selectedGameDetail && selectedGameDetail.mods.length > 0 && (
                <div className="mt-3 border-t border-slate-800 pt-3">
                  <label className="block text-[11px] font-semibold text-slate-300">
                    ROM Hack / Mod (Optional)
                  </label>
                  <select
                    value={selectedModId ?? ''}
                    onChange={(e) => setSelectedModId(e.target.value || null)}
                    className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="">Base Game (Unmodified)</option>
                    {selectedGameDetail.mods.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.patchFormat.toUpperCase()})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Host a Link Room */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                2. Host a Link Cable Room
              </h2>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setVisibility('lobby')}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    visibility === 'lobby'
                      ? 'border-indigo-500 bg-indigo-950/50 text-white'
                      : 'border-slate-800 bg-slate-950/50 text-slate-400'
                  }`}
                >
                  <Wifi className="h-3.5 w-3.5" /> Local / Lobby
                </button>
                <button
                  type="button"
                  onClick={() => setVisibility('private')}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    visibility === 'private'
                      ? 'border-indigo-500 bg-indigo-950/50 text-white'
                      : 'border-slate-800 bg-slate-950/50 text-slate-400'
                  }`}
                >
                  <Lock className="h-3.5 w-3.5" /> Room Code Only
                </button>
              </div>

              <button
                type="button"
                disabled={!wsConnected || !selectedGame}
                onClick={handleHostRoom}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-lg transition hover:bg-indigo-500 disabled:opacity-50"
              >
                <Radio className="h-4 w-4" /> Look for Link Cable Partner
              </button>
            </div>
          </section>

          {/* Right Column: Live Partner List + Room Code Join */}
          <section className="space-y-4 lg:col-span-7">
            {/* Live Local / Server Devices Looking for a Partner */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-emerald-400" />
                  <h2 className="text-sm font-bold text-white">
                    Devices Looking for a Partner
                  </h2>
                  <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    {lobbyRooms.length} online
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => clientRef.current?.refreshLobby()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:bg-slate-700"
                >
                  <RefreshCw className="h-3 w-3" /> Refresh
                </button>
              </div>

              <div className="mt-3 space-y-2.5">
                {lobbyRooms.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-8 text-center">
                    <Cable className="mx-auto h-7 w-7 text-slate-600" />
                    <p className="mt-2 text-xs font-semibold text-slate-300">
                      No other devices are currently looking for a Link Cable partner
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Click &ldquo;Look for Link Cable Partner&rdquo; on one device, and it will
                      appear here automatically for everyone on your network or server.
                    </p>
                  </div>
                ) : (
                  lobbyRooms.map((room) => {
                    const compatible = selectedGame
                      ? systemsCompatible(selectedGame.systemId, room.systemId)
                      : false;
                    return (
                      <div
                        key={room.roomCode}
                        className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <ProfileAvatar
                            avatarKey={room.host.avatarKey}
                            accentColor="#6366f1"
                            size="sm"
                            className="!h-10 !w-10 shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="truncate text-sm font-bold text-white">
                                {room.host.displayName}
                              </p>
                              <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-indigo-300">
                                {room.systemId}
                              </span>
                            </div>
                            <p className="truncate text-xs text-slate-400">
                              {room.host.gameTitle}
                              {room.host.modName ? ` · ${room.host.modName}` : ''}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={!compatible}
                          onClick={() => handleJoinRoom(room.roomCode)}
                          className="shrink-0 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow transition hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500"
                          title={
                            compatible
                              ? `Link up with ${room.host.displayName}`
                              : `Select a ${room.systemId.toUpperCase()} game to link`
                          }
                        >
                          {compatible ? 'Link Up' : `Need ${room.systemId.toUpperCase()}`}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Join Over the Internet / Private Room Code */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-indigo-400" />
                <h2 className="text-sm font-bold text-white">Join by Room Code (LAN or Internet)</h2>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Have a friend at another house? Enter their 6-character Link Code to connect over
                WebRTC.
              </p>

              <div className="mt-3 flex gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  placeholder="E.g. A7K3P9"
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-sm font-bold tracking-widest text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!wsConnected || joinCodeInput.trim().length < 4 || !selectedGame}
                  onClick={() => handleJoinRoom(joinCodeInput)}
                  className="rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  Join Room
                </button>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* PHASE: WAITING FOR PARTNER */}
      {phase === 'waiting' && activeRoom && (
        <main className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-indigo-500/40 bg-slate-900/90 p-6 text-center shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/40">
              <Radio className="h-7 w-7 animate-pulse" />
            </div>
            <h2 className="mt-4 text-lg font-extrabold text-white">
              Looking for Link Cable Partner...
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {activeRoom.visibility === 'lobby'
                ? 'Your device is visible in the Link Cable lobby list, or share this code:'
                : 'Share this private room code with your Link Cable partner:'}
            </p>

            <div className="mt-5 flex items-center justify-center gap-2">
              <div className="rounded-xl border border-slate-700 bg-slate-950 px-6 py-3 font-mono text-2xl font-black tracking-[0.25em] text-indigo-300">
                {activeRoom.roomCode}
              </div>
              <button
                type="button"
                onClick={handleCopyCode}
                className="rounded-xl border border-slate-700 bg-slate-800 p-3.5 text-slate-200 hover:bg-slate-700"
                title="Copy Room Code"
              >
                {copiedCode ? (
                  <Check className="h-5 w-5 text-emerald-400" />
                ) : (
                  <Copy className="h-5 w-5" />
                )}
              </button>
            </div>

            <p className="mt-4 text-xs text-slate-400">
              Cartridge: <span className="font-semibold text-white">{activeRoom.host.gameTitle}</span>
            </p>

            <button
              type="button"
              onClick={() => {
                clientRef.current?.leaveRoom();
                setPhase('lobby');
                setRole(null);
                setActiveRoom(null);
              }}
              className="mt-6 rounded-xl border border-slate-700 bg-slate-800 px-5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
            >
              Cancel
            </button>
          </div>
        </main>
      )}

      {/* PHASE: LINKING / HANDSHAKING */}
      {phase === 'linking' && (
        <main className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-sm rounded-2xl border border-indigo-500/40 bg-slate-900/90 p-6 text-center shadow-2xl">
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-indigo-400" />
            <h2 className="mt-4 text-base font-bold text-white">Connecting Link Cable...</h2>
            <p className="mt-1.5 text-xs text-slate-400">{statusText || 'Synchronizing consoles...'}</p>
          </div>
        </main>
      )}

      {/* PHASE: ACTIVE LINKED PLAY */}
      <div
        className={`relative flex flex-1 items-center justify-center p-3 ${
          phase === 'active' ? '' : 'hidden'
        }`}
      >
        <div className="relative aspect-[3/2] max-h-[78dvh] w-full max-w-[min(95vw,900px)] overflow-hidden rounded-xl border border-indigo-500/40 bg-black shadow-[0_0_50px_rgba(0,0,0,0.85)]">
          {/* Host renders P1 Canvas; Partner renders P2 WebRTC Video */}
          <canvas
            ref={hostCanvasRef}
            width={240}
            height={160}
            className={`pv-canvas-pixelated h-full w-full object-contain ${
              role === 'host' ? 'block' : 'hidden'
            }`}
          />
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted
            className={`pv-canvas-pixelated h-full w-full object-contain ${
              role === 'partner' ? 'block' : 'hidden'
            }`}
          />
        </div>
      </div>

      {/* Touch Controls for Active Link Play */}
      {showTouchControls && activeSystem && (
        <TouchControls
          system={activeSystem}
          orientation={orientation}
          layout={layout}
          editMode={editLayout}
          fastForwardActive={false}
          rewindEnabled={false}
          onButtonChange={(btn, down) => sendLocalButton(btn, down)}
          onQuickSave={() => {
            if (role === 'host') void syncBothSavesFromHost();
            else clientRef.current?.requestSaveSync();
          }}
          onToggleFastForward={() => {}}
          onRewindHold={() => {}}
          onLayoutChange={(next) => {
            setLayout(next);
            void api.savePreferences(profile.id, { deviceClass, layoutJson: next }).catch(() => {});
          }}
          onDoneEdit={() => setEditLayout(false)}
        />
      )}

      {/* Gamepad Remapper Modal */}
      {showGamepad && activeSystem && (
        <GamepadRemapperModal
          system={activeSystem}
          gamepadName={connectedGamepad}
          manager={gamepadRef.current}
          config={gamepadMap}
          onSave={(next) => {
            setGamepadMap(next);
            gamepadRef.current?.updateMap(next);
            void api
              .savePreferences(profile.id, { deviceClass, gamepadMapJson: next })
              .catch(() => {});
            addToast({ type: 'success', title: 'Controller mapping saved' });
          }}
          onClose={() => setShowGamepad(false)}
        />
      )}
    </div>
  );
}
