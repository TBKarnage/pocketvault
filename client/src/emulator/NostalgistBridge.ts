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

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Libretro WASM implementation powered by Nostalgist.js loading strictly
 * same-origin cores from `/cores/<core>_libretro.{js,wasm}`.
 */
export class NostalgistBridge implements EmulatorBridge {
  private instance: Nostalgist | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private audioContext: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private audioContexts = new Set<AudioContext>();
  private gainNodes = new Map<AudioContext, GainNode>();
  private restoreAudioHooks: (() => void) | null = null;
  private running = false;
  private paused = false;
  private fastForwardActive = false;
  private muted = false;
  private volume = 0.85;
  private pressedButtons = new Set<VirtualButton>();

  // Lightweight JS ring buffer for smooth ~15s rewind on all devices
  private rewindEnabled = true;
  private rewindRing: Uint8Array[] = [];
  private rewindTimer: number | null = null;
  private stateOpChain: Promise<unknown> = Promise.resolve();
  private pendingStateOps = 0;
  private readonly maxRewindFrames = 15; // ~15 seconds at 1000ms interval

  /**
   * Serializes all RetroArch state file operations (manual saveState, loadState,
   * and background rewind snapshots) so concurrent calls never clear or overwrite
   * each other's shared `.state` file in the Emscripten FS.
   */
  private enqueueStateOp<T>(fn: () => Promise<T>): Promise<T> {
    this.pendingStateOps += 1;
    const run = this.stateOpChain.then(fn, fn);
    this.stateOpChain = run.catch(() => {});
    return run.finally(() => {
      this.pendingStateOps = Math.max(0, this.pendingStateOps - 1);
    });
  }

  private getAudioContext(): AudioContext | null {
    if (this.audioContext && this.audioContext.state !== 'closed') {
      return this.audioContext;
    }
    for (const ctx of this.audioContexts) {
      if (ctx.state !== 'closed') return ctx;
    }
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

  private applyGain(): void {
    const targetGain = this.muted ? 0 : this.volume;
    for (const [ctx, gain] of this.gainNodes.entries()) {
      if (ctx.state === 'closed') {
        this.gainNodes.delete(ctx);
        this.audioContexts.delete(ctx);
        continue;
      }
      try {
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        if (ctx.state === 'running') {
          gain.gain.setTargetAtTime(targetGain, now, 0.01);
        } else {
          gain.gain.value = targetGain;
        }
      } catch {
        gain.gain.value = targetGain;
      }
    }
  }

  private ensureGainForContext(
    ctx: AudioContext,
    origConnect: typeof AudioNode.prototype.connect,
    masterGainNodes: WeakSet<AudioNode>,
  ): GainNode {
    const existing = this.gainNodes.get(ctx);
    if (existing) return existing;

    const gain = ctx.createGain();
    gain.gain.value = this.muted ? 0 : this.volume;
    masterGainNodes.add(gain);
    (origConnect as (this: AudioNode, dest: AudioNode) => AudioNode).call(gain, ctx.destination);

    this.audioContext = ctx;
    this.gainNode = gain;
    this.audioContexts.add(ctx);
    this.gainNodes.set(ctx, gain);
    return gain;
  }

  private installAudioInterceptor(): void {
    this.uninstallAudioInterceptor();

    const win = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const OrigAudioContext = win.AudioContext;
    const OrigWebkitAudioContext = win.webkitAudioContext;
    const origConnect = AudioNode.prototype.connect;
    const masterGainNodes = new WeakSet<AudioNode>();
    const bridge = this;

    // Redirect every AudioNode -> ctx.destination connection through our master GainNode.
    // Works reliably across Chrome, Firefox, and Safari/iOS WebKit even if RetroArch
    // creates its AudioContext asynchronously after launch() or on restart().
    AudioNode.prototype.connect = function patchedConnect(
      this: AudioNode,
      destination: AudioNode | AudioParam,
      ...rest: unknown[]
    ) {
      const ctx = this.context as AudioContext | undefined;
      if (
        ctx &&
        destination === ctx.destination &&
        !masterGainNodes.has(this) &&
        ctx.state !== 'closed'
      ) {
        try {
          const gain = bridge.ensureGainForContext(ctx, origConnect, masterGainNodes);
          return (origConnect as (...args: unknown[]) => unknown).call(this, gain, ...rest);
        } catch {
          // Fall through to native connect if anything unexpected occurs
        }
      }
      return (origConnect as (...args: unknown[]) => unknown).call(this, destination, ...rest);
    } as typeof AudioNode.prototype.connect;

    // Non-subclassing AudioContext constructor wrapper (safe on Safari/iOS WebKit)
    // so we immediately capture the context for unlockAudio() and isAudioSuspended().
    const wrapCtor = (Base: typeof AudioContext): typeof AudioContext => {
      const Wrapped = function PocketVaultAudioContext(options?: AudioContextOptions) {
        const ctx = options !== undefined ? new Base(options) : new Base();
        try {
          bridge.ensureGainForContext(ctx, origConnect, masterGainNodes);
        } catch {
          // ignore
        }
        return ctx;
      } as unknown as typeof AudioContext;
      Wrapped.prototype = Base.prototype;
      return Wrapped;
    };

    if (OrigAudioContext) {
      win.AudioContext = wrapCtor(OrigAudioContext);
    }
    if (OrigWebkitAudioContext) {
      win.webkitAudioContext = wrapCtor(OrigWebkitAudioContext);
    }

    this.restoreAudioHooks = () => {
      AudioNode.prototype.connect = origConnect;
      if (OrigAudioContext) win.AudioContext = OrigAudioContext;
      if (OrigWebkitAudioContext) win.webkitAudioContext = OrigWebkitAudioContext;
    };
  }

  private uninstallAudioInterceptor(): void {
    if (this.restoreAudioHooks) {
      try {
        this.restoreAudioHooks();
      } catch {
        // ignore
      }
      this.restoreAudioHooks = null;
    }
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
    this.installAudioInterceptor();

    try {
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
          // Thumbnails are captured cleanly via canvas/screenshot fallback so saveState never hangs waiting on .state.png
          savestate_thumbnail_enable: false,
          fastforward_ratio: ffRatio,
          rewind_enable: false, // Handled cleanly via JS ring buffer to stay lightweight on iPad/mobile
          audio_mute_enable: false, // Controlled smoothly via Web Audio master GainNode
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
    } catch (err) {
      this.uninstallAudioInterceptor();
      throw err;
    }

    this.running = true;
    this.applyGain();

    // Check iOS Safari audio suspension state shortly after boot
    setTimeout(() => {
      options.onAudioStateChange?.(this.isAudioSuspended());
    }, 350);

    this.startRewindSampler();
  }

  private startRewindSampler(): void {
    this.stopRewindSampler();
    if (!this.rewindEnabled || !this.running) return;

    const scheduleNext = () => {
      if (!this.running || !this.rewindEnabled) return;
      this.rewindTimer = window.setTimeout(async () => {
        this.rewindTimer = null;
        if (!this.running || !this.rewindEnabled) return;

        if (!this.paused && this.pendingStateOps === 0 && this.instance) {
          try {
            await this.enqueueStateOp(async () => {
              if (!this.instance || !this.running || this.paused) return;
              const res = await withTimeout(
                this.instance.saveState(),
                3000,
                'rewind snapshot',
              );
              if (res?.state) {
                const bytes = new Uint8Array(await res.state.arrayBuffer());
                this.rewindRing.push(bytes);
                if (this.rewindRing.length > this.maxRewindFrames) {
                  this.rewindRing.shift();
                }
              }
            });
          } catch {
            // ignore transient frame capture failures
          }
        }

        scheduleNext();
      }, 1000);
    };

    scheduleNext();
  }

  private stopRewindSampler(): void {
    if (this.rewindTimer !== null) {
      window.clearTimeout(this.rewindTimer);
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
    this.pendingStateOps = 0;
    this.stateOpChain = Promise.resolve();
    if (this.instance) {
      try {
        this.instance.exit({ removeCanvas: false });
      } catch {
        // ignore cleanup errors
      }
      this.instance = null;
    }
    this.uninstallAudioInterceptor();
    this.gainNode = null;
    this.gainNodes.clear();
    for (const ctx of Array.from(this.audioContexts)) {
      try {
        if (ctx.state !== 'closed') {
          void ctx.close();
        }
      } catch {
        // ignore
      }
    }
    this.audioContexts.clear();
    if (this.audioContext) {
      try {
        if (this.audioContext.state !== 'closed') {
          void this.audioContext.close();
        }
      } catch {
        // ignore
      }
      this.audioContext = null;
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
    return this.enqueueStateOp(async () => {
      if (!this.instance || !this.running) {
        throw new Error('Emulator is not running');
      }
      const { state, thumbnail } = await withTimeout(
        this.instance.saveState(),
        8000,
        'saveState',
      );
      const stateBytes = new Uint8Array(await state.arrayBuffer());
      let thumbBlob = thumbnail ?? null;
      if (!thumbBlob) {
        thumbBlob = await this.captureScreenshot();
      }
      return { state: stateBytes, thumbnail: thumbBlob };
    });
  }

  async loadState(state: Uint8Array): Promise<void> {
    if (!this.instance || !this.running) {
      throw new Error('Emulator is not running');
    }
    await this.enqueueStateOp(async () => {
      if (!this.instance || !this.running) {
        throw new Error('Emulator is not running');
      }
      await withTimeout(
        this.instance.loadState(new Blob([state.slice().buffer])),
        8000,
        'loadState',
      );
    });
  }

  async getSram(): Promise<Uint8Array | null> {
    if (!this.instance || !this.running) return null;
    try {
      const blob = await withTimeout(this.instance.saveSRAM(), 2000, 'saveSRAM');
      if (!blob || blob.size === 0) return null;
      return new Uint8Array(await blob.arrayBuffer());
    } catch {
      return null;
    }
  }

  async captureScreenshot(): Promise<Blob | null> {
    if (this.instance && this.running) {
      try {
        const blob = await withTimeout(this.instance.screenshot(), 1200, 'screenshot');
        if (blob && blob.size > 0) return blob;
      } catch {
        // fallback to canvas capture
      }
    }
    if (this.canvas) {
      try {
        return await withTimeout(
          new Promise<Blob | null>((resolve) => {
            this.canvas?.toBlob((blob) => resolve(blob), 'image/png');
          }),
          600,
          'canvas.toBlob',
        );
      } catch {
        return null;
      }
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
    if (enabled === this.rewindEnabled) return;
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
    this.applyGain();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyGain();
  }

  async unlockAudio(): Promise<boolean> {
    const contexts = new Set<AudioContext>(this.audioContexts);
    const primary = this.getAudioContext();
    if (primary) contexts.add(primary);
    if (contexts.size === 0) return true;

    let allRunning = true;
    for (const ctx of contexts) {
      if (ctx.state === 'closed') continue;
      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          allRunning = false;
        }
      }
      if (ctx.state !== 'running') {
        allRunning = false;
      }
    }
    this.applyGain();
    return allRunning;
  }

  isAudioSuspended(): boolean {
    for (const ctx of this.audioContexts) {
      if (ctx.state === 'suspended') return true;
    }
    const ctx = this.getAudioContext();
    return Boolean(ctx && ctx.state === 'suspended');
  }
}
