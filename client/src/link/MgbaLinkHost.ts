import type { VirtualButton } from '@shared/systems.config';

interface MgbaModuleLike {
  FSInit(): Promise<void>;
  FSSync(): Promise<void>;
  FS: {
    mkdir(path: string): void;
    writeFile(path: string, data: Uint8Array): void;
    readFile(path: string): Uint8Array;
    analyzePath(path: string): { exists: boolean };
  };
  linkLocalStartSession(options: {
    player1: { romPath: string; savePath?: string };
    player2: { romPath: string; savePath?: string };
  }): boolean;
  linkLocalStopSession(): void;
  linkLocalSetActivePlayer(player: 1 | 2): void;
  buttonPress(name: string): void;
  buttonUnpress(name: string): void;
  toggleInput(enabled: boolean): void;
  setVolume(percent: number): void;
  pauseAudio(): void;
  resumeAudio(): void;
  quitMgba(): void;
  addCoreCallbacks(callbacks: {
    videoFrameEndedCallback?: (() => void) | null;
    coreCrashedCallback?: (() => void) | null;
  }): void;
  SDL2?: {
    audioContext?: AudioContext;
  };
}

export interface MgbaLinkStartOptions {
  emuCanvas: HTMLCanvasElement;
  hostCanvas: HTMLCanvasElement;
  partnerCanvas: HTMLCanvasElement;
  p1RomBytes: Uint8Array;
  p1FileName: string;
  p1Sram?: Uint8Array | null;
  p2RomBytes: Uint8Array;
  p2FileName: string;
  p2Sram?: Uint8Array | null;
  volume?: number;
  muted?: boolean;
  onCrash?: () => void;
}

const VIRTUAL_TO_MGBA: Record<VirtualButton, string> = {
  A: 'a',
  B: 'b',
  SELECT: 'select',
  START: 'start',
  RIGHT: 'right',
  LEFT: 'left',
  UP: 'up',
  DOWN: 'down',
  R: 'r',
  L: 'l',
};

const ALL_BUTTONS: VirtualButton[] = [
  'UP',
  'DOWN',
  'LEFT',
  'RIGHT',
  'A',
  'B',
  'L',
  'R',
  'START',
  'SELECT',
];

function getExt(fileName: string): string {
  const m = fileName.toLowerCase().match(/\.(gba|gbc|gb)$/);
  return m ? m[0] : '.gba';
}

function ensureDir(fs: MgbaModuleLike['FS'], dir: string): void {
  try {
    if (!fs.analyzePath(dir).exists) {
      fs.mkdir(dir);
    }
  } catch {
    // directory may already exist
  }
}

/**
 * Self-hosted dual-console mGBA Link Cable host engine backed by
 * `/cores/mgba-link/mgba.{js,wasm,data}`.
 *
 * Runs Player 1 and Player 2 inside mGBA's cycle-accurate internal Link Cable
 * and alternates the active output view each rendered frame to feed both the
 * Host's visible canvas (P1) and the WebRTC-streamed Partner canvas (P2) at 30fps each.
 */
export class MgbaLinkHost {
  private mod: MgbaModuleLike | null = null;
  private emuCanvas: HTMLCanvasElement | null = null;
  private hostCtx: CanvasRenderingContext2D | null = null;
  private partnerCtx: CanvasRenderingContext2D | null = null;
  private hostCanvas: HTMLCanvasElement | null = null;
  private partnerCanvas: HTMLCanvasElement | null = null;

  private p1SavePath = '/data/saves/link_p1.sav';
  private p2SavePath = '/data/saves/link_p2.sav';

  private currentPlayer: 1 | 2 = 1;
  private desiredButtons: Record<1 | 2, Set<VirtualButton>> = {
    1: new Set(),
    2: new Set(),
  };
  private appliedButtons: Record<1 | 2, Set<VirtualButton>> = {
    1: new Set(),
    2: new Set(),
  };
  private running = false;
  private volume = 0.85;
  private muted = false;

  async start(opts: MgbaLinkStartOptions): Promise<void> {
    await this.stop();

    this.emuCanvas = opts.emuCanvas;
    this.hostCanvas = opts.hostCanvas;
    this.partnerCanvas = opts.partnerCanvas;
    this.hostCtx = opts.hostCanvas.getContext('2d', { alpha: false });
    this.partnerCtx = opts.partnerCanvas.getContext('2d', { alpha: false });
    this.volume = opts.volume ?? 0.85;
    this.muted = opts.muted ?? false;

    const moduleUrl = '/cores/mgba-link/mgba.js';
    const imported = (await import(/* @vite-ignore */ moduleUrl)) as {
      default: (cfg: Record<string, unknown>) => Promise<MgbaModuleLike>;
    };

    const mod = await imported.default({
      canvas: opts.emuCanvas,
      locateFile: (file: string) => {
        if (file === 'mgba.wasm') return '/cores/mgba-link/mgba.wasm';
        if (file === 'mgba.data') return '/cores/mgba-link/mgba.data';
        return `/cores/mgba-link/${file}`;
      },
    });

    await mod.FSInit();
    ensureDir(mod.FS, '/data');
    ensureDir(mod.FS, '/data/games');
    ensureDir(mod.FS, '/data/saves');

    const p1RomPath = `/data/games/link_p1${getExt(opts.p1FileName)}`;
    const p2RomPath = `/data/games/link_p2${getExt(opts.p2FileName)}`;
    this.p1SavePath = '/data/saves/link_p1.sav';
    this.p2SavePath = '/data/saves/link_p2.sav';

    mod.FS.writeFile(p1RomPath, opts.p1RomBytes);
    mod.FS.writeFile(p2RomPath, opts.p2RomBytes);

    if (opts.p1Sram && opts.p1Sram.byteLength > 0) {
      mod.FS.writeFile(this.p1SavePath, opts.p1Sram);
    }
    if (opts.p2Sram && opts.p2Sram.byteLength > 0) {
      mod.FS.writeFile(this.p2SavePath, opts.p2Sram);
    }

    mod.toggleInput(false);
    mod.setVolume(this.muted ? 0 : this.volume);

    const started = mod.linkLocalStartSession({
      player1: { romPath: p1RomPath, savePath: this.p1SavePath },
      player2: { romPath: p2RomPath, savePath: this.p2SavePath },
    });

    if (!started) {
      try {
        mod.quitMgba();
      } catch {
        // ignore
      }
      throw new Error('mGBA failed to start dual-console Link Cable session.');
    }

    this.mod = mod;
    this.currentPlayer = 1;
    this.running = true;

    mod.addCoreCallbacks({
      videoFrameEndedCallback: () => this.onVideoFrameEnded(),
      coreCrashedCallback: () => {
        opts.onCrash?.();
      },
    });
  }

  private onVideoFrameEnded(): void {
    if (!this.running || !this.mod || !this.emuCanvas) return;

    const src = this.emuCanvas;
    if (src.width > 0 && src.height > 0) {
      if (this.currentPlayer === 1 && this.hostCanvas && this.hostCtx) {
        if (this.hostCanvas.width !== src.width || this.hostCanvas.height !== src.height) {
          this.hostCanvas.width = src.width;
          this.hostCanvas.height = src.height;
        }
        this.hostCtx.drawImage(src, 0, 0);
      } else if (this.currentPlayer === 2 && this.partnerCanvas && this.partnerCtx) {
        if (this.partnerCanvas.width !== src.width || this.partnerCanvas.height !== src.height) {
          this.partnerCanvas.width = src.width;
          this.partnerCanvas.height = src.height;
        }
        this.partnerCtx.drawImage(src, 0, 0);
      }
    }

    // Alternate active view for the next rendered frame so both players get smooth 30fps
    const nextPlayer: 1 | 2 = this.currentPlayer === 1 ? 2 : 1;
    this.currentPlayer = nextPlayer;
    try {
      this.mod.linkLocalSetActivePlayer(nextPlayer);
      this.syncActivePlayerButtons(nextPlayer);
    } catch {
      // ignore during teardown
    }
  }

  private syncActivePlayerButtons(player: 1 | 2): void {
    if (!this.mod) return;
    const desired = this.desiredButtons[player];
    const applied = this.appliedButtons[player];
    for (const btn of ALL_BUTTONS) {
      const want = desired.has(btn);
      const had = applied.has(btn);
      if (want !== had) {
        const keyName = VIRTUAL_TO_MGBA[btn];
        if (want) {
          this.mod.buttonPress(keyName);
          applied.add(btn);
        } else {
          this.mod.buttonUnpress(keyName);
          applied.delete(btn);
        }
      }
    }
  }

  setPlayerButton(player: 1 | 2, btn: VirtualButton, pressed: boolean): void {
    if (!this.running) return;
    if (pressed) {
      this.desiredButtons[player].add(btn);
    } else {
      this.desiredButtons[player].delete(btn);
    }
    if (this.mod && this.currentPlayer === player) {
      this.syncActivePlayerButtons(player);
    }
  }

  releaseAllButtons(player?: 1 | 2): void {
    const targets: Array<1 | 2> = player ? [player] : [1, 2];
    for (const p of targets) {
      this.desiredButtons[p].clear();
      if (this.mod && this.currentPlayer === p) {
        this.syncActivePlayerButtons(p);
      }
    }
  }

  getPlayerSaves(): { p1Save: Uint8Array | null; p2Save: Uint8Array | null } {
    if (!this.mod) return { p1Save: null, p2Save: null };
    const readSafe = (path: string): Uint8Array | null => {
      try {
        if (!this.mod?.FS.analyzePath(path).exists) return null;
        const raw = this.mod.FS.readFile(path);
        return raw && raw.byteLength > 0 ? new Uint8Array(raw) : null;
      } catch {
        return null;
      }
    };
    return {
      p1Save: readSafe(this.p1SavePath),
      p2Save: readSafe(this.p2SavePath),
    };
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.mod && !this.muted) {
      try {
        this.mod.setVolume(this.volume);
      } catch {
        // ignore
      }
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.mod) {
      try {
        this.mod.setVolume(muted ? 0 : this.volume);
      } catch {
        // ignore
      }
    }
  }

  async unlockAudio(): Promise<void> {
    const ctx = this.mod?.SDL2?.audioContext;
    if (ctx && ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // ignore
      }
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  async stop(): Promise<void> {
    this.running = false;
    this.desiredButtons[1].clear();
    this.desiredButtons[2].clear();
    this.appliedButtons[1].clear();
    this.appliedButtons[2].clear();

    if (this.mod) {
      try {
        this.mod.addCoreCallbacks({
          videoFrameEndedCallback: null,
          coreCrashedCallback: null,
        });
      } catch {
        // ignore
      }
      try {
        this.mod.linkLocalStopSession();
      } catch {
        // ignore
      }
      try {
        this.mod.quitMgba();
      } catch {
        // ignore
      }
      this.mod = null;
    }
  }
}
