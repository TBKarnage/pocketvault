import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ProfileDto } from '../api/client';
import type { HotkeyAction, VirtualButton } from '@shared/systems.config';
import { resolveTvMode, type TvModePreference } from '../input/tvDetection';

export type DeviceClass = 'desktop' | 'tablet' | 'mobile' | 'tv';
export type InputMode = 'pointer' | 'gamepad' | 'remote';
export type { TvModePreference };
export type ScalingMode = 'fit' | 'integer' | 'fill';
export type VideoFilter = 'crisp' | 'lcd' | 'gba-color' | 'dmg';
export type DpadStyle = 'cross' | 'joystick' | 'buttons' | 'disc';
export type TouchButtonStyle = 'classic' | 'minimal' | 'retro';

export interface ClusterPosition {
  x: number; // percentage 0-100
  y: number; // percentage 0-100
  scale: number; // 0.6 - 1.6
}

export interface TouchVisibilityConfig {
  dpad: boolean;
  ab: boolean;
  l: boolean;
  r: boolean;
  select: boolean;
  start: boolean;
  quickSave: boolean;
  fastForward: boolean;
  rewind: boolean;
}

export interface LayoutConfig {
  viewportScale: number; // 0.5 - 1.0
  viewportOffsetX: number; // px offset
  viewportOffsetY: number; // px offset
  touchOpacity: number; // 0.15 - 1.0
  hapticsEnabled: boolean;
  snapToGrid: boolean;
  forceTouchVisible: boolean;
  dpadStyle: DpadStyle;
  dpadEightWay: boolean;
  buttonStyle: TouchButtonStyle;
  abSpacing: number; // px gap between B and A (4 - 56)
  abTilt: number; // px vertical offset (-32 to +32)
  lrSpread: number; // % viewport width (35 - 98)
  menuSpacing: number; // px gap between SELECT and START (6 - 72)
  visibility: TouchVisibilityConfig;
  portrait: {
    dpad: ClusterPosition;
    ab: ClusterPosition;
    lr: ClusterPosition;
    menu: ClusterPosition;
    quick: ClusterPosition;
  };
  landscape: {
    dpad: ClusterPosition;
    ab: ClusterPosition;
    lr: ClusterPosition;
    menu: ClusterPosition;
    quick: ClusterPosition;
  };
}

export interface VideoConfig {
  scalingMode: ScalingMode;
  filter: VideoFilter;
  fastForwardSpeed: 2 | 3 | 4;
  fastForwardMode: 'toggle' | 'hold';
  rewindEnabled: boolean;
  volume: number; // 0 - 1
  muted: boolean;
}

export interface GamepadBinding {
  type: 'button' | 'axis';
  index: number;
  direction?: -1 | 1; // for axis bindings
}

export interface GamepadMapConfig {
  deadzone: number;
  analogToDpad: boolean;
  buttons: Partial<Record<VirtualButton | HotkeyAction, GamepadBinding>>;
}

export const DEFAULT_TOUCH_VISIBILITY: TouchVisibilityConfig = {
  dpad: true,
  ab: true,
  l: true,
  r: true,
  select: true,
  start: true,
  quickSave: true,
  fastForward: true,
  rewind: true,
};

export const DEFAULT_LAYOUT_CONFIG: LayoutConfig = {
  viewportScale: 1.0,
  viewportOffsetX: 0,
  viewportOffsetY: 0,
  touchOpacity: 0.72,
  hapticsEnabled: true,
  snapToGrid: true,
  forceTouchVisible: false,
  dpadStyle: 'cross',
  dpadEightWay: true,
  buttonStyle: 'classic',
  abSpacing: 14,
  abTilt: 14,
  lrSpread: 90,
  menuSpacing: 16,
  visibility: { ...DEFAULT_TOUCH_VISIBILITY },
  portrait: {
    dpad: { x: 20, y: 74, scale: 1.0 },
    ab: { x: 80, y: 73, scale: 1.0 },
    lr: { x: 50, y: 54, scale: 0.95 },
    menu: { x: 50, y: 90, scale: 0.95 },
    quick: { x: 50, y: 63, scale: 0.9 },
  },
  landscape: {
    dpad: { x: 11, y: 64, scale: 1.0 },
    ab: { x: 89, y: 64, scale: 1.0 },
    lr: { x: 50, y: 16, scale: 0.95 },
    menu: { x: 50, y: 91, scale: 0.9 },
    quick: { x: 11, y: 24, scale: 0.85 },
  },
};

export function mergeLayoutConfig(raw?: Partial<LayoutConfig> | null): LayoutConfig {
  if (!raw) return DEFAULT_LAYOUT_CONFIG;
  return {
    ...DEFAULT_LAYOUT_CONFIG,
    ...raw,
    visibility: {
      ...DEFAULT_TOUCH_VISIBILITY,
      ...(raw.visibility ?? {}),
    },
    portrait: {
      ...DEFAULT_LAYOUT_CONFIG.portrait,
      ...(raw.portrait ?? {}),
    },
    landscape: {
      ...DEFAULT_LAYOUT_CONFIG.landscape,
      ...(raw.landscape ?? {}),
    },
  };
}

export const DEFAULT_VIDEO_CONFIG: VideoConfig = {
  scalingMode: 'fit',
  filter: 'crisp',
  fastForwardSpeed: 2,
  fastForwardMode: 'toggle',
  rewindEnabled: true,
  volume: 0.85,
  muted: false,
};

export const DEFAULT_GAMEPAD_MAP: GamepadMapConfig = {
  deadzone: 0.25,
  analogToDpad: true,
  buttons: {
    A: { type: 'button', index: 1 }, // B/Circle or right face -> GBA A
    B: { type: 'button', index: 0 }, // A/Cross or bottom face -> GBA B
    L: { type: 'button', index: 4 },
    R: { type: 'button', index: 5 },
    SELECT: { type: 'button', index: 8 },
    START: { type: 'button', index: 9 },
    UP: { type: 'button', index: 12 },
    DOWN: { type: 'button', index: 13 },
    LEFT: { type: 'button', index: 14 },
    RIGHT: { type: 'button', index: 15 },
    FAST_FORWARD: { type: 'button', index: 7 }, // RT / R2
    REWIND: { type: 'button', index: 6 }, // LT / L2
    QUICK_SAVE: { type: 'button', index: 3 }, // Y / Triangle
    QUICK_LOAD: { type: 'button', index: 2 }, // X / Square
    OPEN_MENU: { type: 'button', index: 16 }, // Home / Guide
  },
};

export interface ToastItem {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
}

interface AppState {
  activeProfileId: string | null;
  activeProfile: ProfileDto | null;
  galleryView: 'grid' | 'list';
  artType: 'box' | 'cart';
  selectedSystem: string;
  tvModePreference: TvModePreference;
  inputMode: InputMode;
  connectedGamepadName: string | null;
  toasts: ToastItem[];
  setActiveProfile: (profile: ProfileDto | null) => void;
  setGalleryView: (view: 'grid' | 'list') => void;
  setArtType: (art: 'box' | 'cart') => void;
  setSelectedSystem: (systemId: string) => void;
  setTvModePreference: (pref: TvModePreference) => void;
  setInputMode: (mode: InputMode) => void;
  setConnectedGamepadName: (name: string | null) => void;
  addToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
}

export function detectDeviceClass(tvModePref: TvModePreference = 'auto'): DeviceClass {
  if (typeof window === 'undefined') return 'desktop';
  if (resolveTvMode(tvModePref)) return 'tv';
  const hasCoarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const maxDim = Math.max(window.innerWidth, window.innerHeight);
  const minDim = Math.min(window.innerWidth, window.innerHeight);
  if (!hasCoarse && window.innerWidth >= 1024) return 'desktop';
  if (minDim >= 600 || maxDim >= 1024) return 'tablet';
  return 'mobile';
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      activeProfileId: null,
      activeProfile: null,
      galleryView: 'grid',
      artType: 'box',
      selectedSystem: 'all',
      tvModePreference: 'auto',
      inputMode: resolveTvMode('auto') ? 'remote' : 'pointer',
      connectedGamepadName: null,
      toasts: [],
      setActiveProfile: (profile) =>
        set({
          activeProfile: profile,
          activeProfileId: profile?.id ?? null,
        }),
      setGalleryView: (galleryView) => set({ galleryView }),
      setArtType: (artType) => set({ artType }),
      setSelectedSystem: (selectedSystem) => set({ selectedSystem }),
      setTvModePreference: (tvModePreference) => set({ tvModePreference }),
      setInputMode: (inputMode) => set({ inputMode }),
      setConnectedGamepadName: (connectedGamepadName) => set({ connectedGamepadName }),
      addToast: (toast) => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        set((state) => ({ toasts: [...state.toasts.slice(-3), { ...toast, id }] }));
        setTimeout(() => {
          set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
        }, 4200);
      },
      dismissToast: (id) =>
        set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
    }),
    {
      name: 'pocketvault-ui-prefs',
      partialize: (state) => ({
        activeProfileId: state.activeProfileId,
        galleryView: state.galleryView,
        artType: state.artType,
        selectedSystem: state.selectedSystem,
        tvModePreference: state.tvModePreference,
      }),
    },
  ),
);
