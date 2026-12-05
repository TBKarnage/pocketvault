import { Nostalgist } from 'nostalgist';
import type { VirtualButton } from '@shared/systems.config';
import type {
  ActiveCheatInput,
  EmulatorBridge,
  EmulatorLaunchOptions,
  SaveStateResult,
} from './EmulatorBridge';

const BUTTON_TO_RETROARCH: Record<VirtualButton, string> = {
  UP: 'up',
  DOWN: 'down',
  LEFT: 'left',
  RIGHT: 'right',
  A: 'a',
  B: 'b',
  L: 'l',
  R: 'r',
  START: 'start',
  SELECT: 'select',
};

function formatCheatCodeForRetroArch(code: string): string {
  return code
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('+');
}

/**
 * Libretro WASM implementation powered by Nostalgist.js loading strictly
 * same-origin cores from `/cores/<core>_libretro.{js,wasm}`.
 */
export class NostalgistBridge implements EmulatorBridge {
  private instance: Nostalgist | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private running = false;
  private paused = false;
  private fastForwardActive = false;
  private muted = false;
  private volume = 0.85;
  private pressedButtons = new Set<VirtualButton>();

  // Lightweight JS ring buffer for smooth 10-15s rewind on all devices
  private rewindEnabled = true;
  private rewindRing: Uint8Array[] = [];
  private rewindTimer: number | null = null;
  private rewindCapturing = false;
  private readonly maxRewindFrames = 20; // ~13 seconds at 650ms interval

  private getAudioContext(): AudioContext | null {
    if (!this.instance) return null;
    try {
      const mod = this.instance.getEmscriptenModule() as unknown as Record<string, unknown>;
      const sdl2 = mod?.SDL2 as { audioContext?: AudioContext } | undefined;
      if (sdl2?.audioContext) return sdl2.audioContext;
      const ra = mod?.RA as { context?: AudioContext } | undefined;
      if (ra?.context) return ra.context;
    } catch {
      // ignore
    }
    return null;
  }

  async launch(options: EmulatorLaunchOptions): Promise<void> {
    await this.exit();

    this.canvas = options.canvas;
    this.rewindEnabled = options.rewindEnabled ?? true;
    this.volume = options.volume ?? 0.85;
    this.muted = options.muted ?? false;
    this.fastForwardActive = false;
    this.paused = false;

    const romBuffer = options.romBytes.slice().buffer;
    const romFile = new File([romBuffer], options.romFileName, {
      type: 'application/octet-stream',
    });

    const sramFile =
      options.initialSram && options.initialSram.byteLength > 0
        ? new Blob([options.initialSram.slice().buffer])
        : undefined;

    const stateFile =
      options.initialState && options.initialState.byteLength > 0
        ? new Blob([options.initialState.slice().buffer])
        : undefined;

    const initialCheats = (options.initialCheats || [])
      .filter((c) => c.enabled)
      .map((c) => ({
        code: formatCheatCodeForRetroArch(c.code),
        description: c.name,
        enable: true,
      }));

    // Load strictly same-origin WASM core so COEP: require-corp works offline/LAN
    const core = {
      name: options.system.coreName,
      js: options.system.coreJsPath,
      wasm: options.system.coreWasmPath,
    };

    const ffRatio = options.fastForwardRatio ?? 2;

    this.instance = await Nostalgist.launch({
      element: options.canvas,
      core,
      rom: romFile,
      sram: sramFile,
      sramType: 'sav',
      state: stateFile,
      cheats: initialCheats.length > 0 ? initialCheats : undefined,
      size: 'auto',
      respondToGlobalEvents: true,
      retroarchConfig: {
        savestate_thumbnail_enable: true,
        fastforward_ratio: ffRatio,
        rewind_enable: false, // Handled cleanly via JS ring buffer to stay lightweight on iPad/mobile
        audio_mute_enable: this.muted,
        video_smooth: false,
        video_scale_integer: false,
        video_font_enable: false,
        input_player1_analog_dpad_mode: 1,
        // Prevent RetroArch from hijacking browser keys like F5/Space unexpectedly
        input_menu_toggle: 'nul',
        input_exit_emulator: 'nul',
        input_pause_toggle: 'nul',
        input_reset: 'nul',
        input_save_state: 'nul',
        input_load_state: 'nul',
        input_toggle_fast_forward: 'nul',
        input_hold_fast_forward: 'nul',
        input_rewind: 'nul',
        input_screenshot: 'nul',
      },
      retroarchCoreConfig: {
        mgba_skip_bios: 'ON',
        mgba_use_bios: 'OFF',
        mgba_gb_model:
          options.system.id === 'gb'
            ? 'Game Boy'
            : options.system.id === 'gbc'
              ? 'Game Boy Color'
              : 'Autodetect',
        mgba_color_correction: 'OFF',
      },
    });

    this.running = true;
    this.setVolume(this.volume);
    if (this.muted) {
      this.setMuted(true);
    }

    // Check iOS Safari audio suspension state shortly after boot
    setTimeout(() => {
      options.onAudioStateChange?.(this.isAudioSuspended());
    }, 350);

    this.startRewindSampler();
  }

  private startRewindSampler(): void {
    this.stopRewindSampler();
    if (!this.rewindEnabled) return;
    this.rewindTimer = window.setInterval(async () => {
      if (!this.running || this.paused || !this.rewindEnabled || this.rewindCapturing) return;
      this.rewindCapturing = true;
      try {
        const res = await this.instance?.saveState();
        if (res?.state) {
          const bytes = new Uint8Array(await res.state.arrayBuffer());
          this.rewindRing.push(bytes);
          if (this.rewindRing.length > this.maxRewindFrames) {
            this.rewindRing.shift();
          }
        }
      } catch {
        // ignore transient frame capture failures
      } finally {
        this.rewindCapturing = false;
      }
    }, 650);
  }

  private stopRewindSampler(): void {
    if (this.rewindTimer !== null) {
      window.clearInterval(this.rewindTimer);
      this.rewindTimer = null;
    }
  }

  pause(): void {
    if (!this.instance || !this.running || this.paused) return;
    this.releaseAllButtons();
    this.instance.pause();
    this.paused = true;
  }

  resume(): void {
    if (!this.instance || !this.running || !this.paused) return;
    this.instance.resume();
    this.paused = false;
  }

  restart(): void {
    if (!this.instance || !this.running) return;
    this.rewindRing = [];
    this.instance.restart();
    this.paused = false;
  }

  async exit(): Promise<void> {
    this.stopRewindSampler();
    this.releaseAllButtons();
    this.rewindRing = [];
    this.running = false;
    this.paused = false;
    this.fastForwardActive = false;
    if (this.instance) {
      try {
        this.instance.exit({ removeCanvas: false });
      } catch {
        // ignore cleanup errors
      }
      this.instance = null;
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  isPaused(): boolean {
    return this.paused;
  }

  setButtonState(button: VirtualButton, pressed: boolean): void {
    if (!this.instance || !this.running) return;
    const retroBtn = BUTTON_TO_RETROARCH[button];
    if (!retroBtn) return;

    const alreadyPressed = this.pressedButtons.has(button);
    if (pressed && !alreadyPressed) {
      this.pressedButtons.add(button);
      this.instance.pressDown(retroBtn);
    } else if (!pressed && alreadyPressed) {
      this.pressedButtons.delete(button);
      this.instance.pressUp(retroBtn);
    }
  }

  releaseAllButtons(): void {
    if (!this.instance) {
      this.pressedButtons.clear();
      return;
    }
    for (const btn of Array.from(this.pressedButtons)) {
      const retroBtn = BUTTON_TO_RETROARCH[btn];
      if (retroBtn) {
        try {
          this.instance.pressUp(retroBtn);
        } catch {
          // ignore
        }
      }
    }
    this.pressedButtons.clear();
  }

  async saveState(): Promise<SaveStateResult> {
    if (!this.instance || !this.running) {
      throw new Error('Emulator is not running');
    }
    const { state, thumbnail } = await this.instance.saveState();
    const stateBytes = new Uint8Array(await state.arrayBuffer());
    let thumbBlob = thumbnail ?? null;
    if (!thumbBlob) {
      thumbBlob = await this.captureScreenshot();
    }
    return { state: stateBytes, thumbnail: thumbBlob };
  }

  async loadState(state: Uint8Array): Promise<void> {
    if (!this.instance || !this.running) {
      throw new Error('Emulator is not running');
    }
    await this.instance.loadState(new Blob([state.slice().buffer]));
  }

  async getSram(): Promise<Uint8Array | null> {
    if (!this.instance || !this.running) return null;
    try {
      const blob = await this.instance.saveSRAM();
      if (!blob || blob.size === 0) return null;
      return new Uint8Array(await blob.arrayBuffer());
    } catch {
      return null;
    }
  }

  async captureScreenshot(): Promise<Blob | null> {
    if (this.instance && this.running) {
      try {
        const blob = await this.instance.screenshot();
        if (blob && blob.size > 0) return blob;
      } catch {
        // fallback to canvas capture
      }
    }
    if (this.canvas) {
      return new Promise((resolve) => {
        this.canvas?.toBlob((blob) => resolve(blob), 'image/png');
      });
    }
    return null;
  }

  applyCheats(cheats: ActiveCheatInput[]): boolean {
    if (!this.instance || !this.running) return false;
    const enabledList = cheats
      .filter((c) => c.enabled)
      .map((c) => ({
        code: formatCheatCodeForRetroArch(c.code),
        description: c.name,
        enable: true,
      }));
    try {
      return this.instance.setCheats(enabledList);
    } catch {
      return false;
    }
  }

  setFastForward(active: boolean, ratio?: number): void {
    if (!this.instance || !this.running) return;
    if (ratio !== undefined) {
      try {
        const fs = this.instance.getEmscriptenFS();
        const cfgPath = '/home/web_user/retroarch/userdata/retroarch.cfg';
        const raw = fs.readFile(cfgPath, { encoding: 'utf8' }) as string;
        const updated = raw.includes('fastforward_ratio')
          ? raw.replace(/fastforward_ratio\s*=\s*"?[^"\n]+"?/g, `fastforward_ratio = "${ratio}"`)
          : `${raw}\nfastforward_ratio = "${ratio}"\n`;
        fs.writeFile(cfgPath, updated);
      } catch {
        // ignore if config file inaccessible
      }
    }
    if (active !== this.fastForwardActive) {
      this.fastForwardActive = active;
      this.instance.sendCommand('FAST_FORWARD');
    }
  }

  setRewindEnabled(enabled: boolean): void {
    this.rewindEnabled = enabled;
    if (!enabled) {
      this.stopRewindSampler();
      this.rewindRing = [];
    } else if (this.running) {
      this.startRewindSampler();
    }
  }

  async stepRewindBack(): Promise<boolean> {
    if (!this.instance || !this.running || this.rewindRing.length === 0) return false;
    const snapshot = this.rewindRing.pop();
    if (!snapshot) return false;
    try {
      await this.loadState(snapshot);
      return true;
    } catch {
      return false;
    }
  }

  getRewindDepth(): number {
    return this.rewindRing.length;
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (!this.instance || !this.running) return;
    try {
      const mod = this.instance.getEmscriptenModule() as unknown as {
        _cmd_set_volume?: (v: number) => void;
      };
      if (typeof mod._cmd_set_volume === 'function') {
        mod._cmd_set_volume(this.muted ? 0 : this.volume);
      }
    } catch {
      // ignore
    }
  }

  setMuted(muted: boolean): void {
    if (!this.instance || !this.running) {
      this.muted = muted;
      return;
    }
    if (muted !== this.muted) {
      this.muted = muted;
      this.instance.sendCommand('MUTE');
    }
    this.setVolume(this.volume);
  }

  async unlockAudio(): Promise<boolean> {
    const ctx = this.getAudioContext();
    if (!ctx) return true;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    return ctx.state === 'running';
  }

  isAudioSuspended(): boolean {
    const ctx = this.getAudioContext();
    return Boolean(ctx && ctx.state === 'suspended');
  }
}
