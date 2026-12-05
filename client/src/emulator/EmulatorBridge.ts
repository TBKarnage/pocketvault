import type { SystemDefinition, VirtualButton } from '@shared/systems.config';

export interface ActiveCheatInput {
  id: string;
  name: string;
  code: string;
  format: string;
  enabled: boolean;
}

export interface EmulatorLaunchOptions {
  system: SystemDefinition;
  canvas: HTMLCanvasElement;
  romBytes: Uint8Array;
  romFileName: string;
  initialSram?: Uint8Array | null;
  initialState?: Uint8Array | null;
  initialCheats?: ActiveCheatInput[];
  fastForwardRatio?: number;
  rewindEnabled?: boolean;
  volume?: number;
  muted?: boolean;
  onAudioStateChange?: (suspended: boolean) => void;
}

export interface SaveStateResult {
  state: Uint8Array;
  thumbnail: Blob | null;
}

/**
 * System-agnostic EmulatorBridge contract.
 * Keeps all core-specific WASM/RetroArch communication isolated from
 * Gallery, Profile, Layout, Cheats, and Save Sync UI code.
 */
export interface EmulatorBridge {
  launch(options: EmulatorLaunchOptions): Promise<void>;
  pause(): void;
  resume(): void;
  restart(): void;
  exit(): Promise<void>;
  isRunning(): boolean;
  isPaused(): boolean;

  setButtonState(button: VirtualButton, pressed: boolean): void;
  releaseAllButtons(): void;

  saveState(): Promise<SaveStateResult>;
  loadState(state: Uint8Array): Promise<void>;
  getSram(): Promise<Uint8Array | null>;
  captureScreenshot(): Promise<Blob | null>;

  applyCheats(cheats: ActiveCheatInput[]): boolean;

  setFastForward(active: boolean, ratio?: number): void;
  setRewindEnabled(enabled: boolean): void;
  stepRewindBack(): Promise<boolean>;
  getRewindDepth(): number;

  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  unlockAudio(): Promise<boolean>;
  isAudioSuspended(): boolean;
}
