export type TouchLayoutPreset = 'handheld-gb' | 'handheld-gba' | 'controller-snes';

export type VirtualButton =
  | 'UP'
  | 'DOWN'
  | 'LEFT'
  | 'RIGHT'
  | 'A'
  | 'B'
  | 'L'
  | 'R'
  | 'START'
  | 'SELECT';

export type HotkeyAction =
  | 'FAST_FORWARD'
  | 'QUICK_SAVE'
  | 'QUICK_LOAD'
  | 'REWIND'
  | 'OPEN_MENU';

export interface SystemDefinition {
  id: 'gb' | 'gbc' | 'gba' | string;
  name: string;
  shortName: string;
  enabled: boolean; // Only true systems appear anywhere in the UI
  extensions: string[]; // e.g. ['.gba']
  coreName: string; // e.g. 'mgba'
  coreWasmPath: string; // e.g. '/cores/mgba_libretro.wasm'
  coreJsPath: string; // e.g. '/cores/mgba_libretro.js'
  aspectRatio: [number, number]; // e.g. [3, 2] for GBA, [10, 9] for GB/GBC
  nativeResolution: [number, number];
  buttons: VirtualButton[]; // e.g. ['UP','DOWN','LEFT','RIGHT','A','B','L','R','START','SELECT']
  cheatFormats: string[]; // e.g. ['GameShark', 'ActionReplay', 'CodeBreaker']
  defaultTouchLayout: TouchLayoutPreset;
  libretroThumbnailSystem: string;
  libretroCheatSystem: string;
  accentColor: string;
  secondaryColor: string;
  badgeClass: string;
}

/**
 * Multi-System Plugin Registry.
 * Future consoles (SNES, NES, DS, etc.) can be added by registering a new
 * SystemDefinition with `enabled: true` and dropping its WASM core into `client/public/cores/`.
 * Disabled entries are never rendered in the UI or scanned.
 */
export const SYSTEMS: SystemDefinition[] = [
  {
    id: 'gb',
    name: 'Game Boy',
    shortName: 'GB',
    enabled: true,
    extensions: ['.gb'],
    coreName: 'mgba',
    coreWasmPath: '/cores/mgba_libretro.wasm',
    coreJsPath: '/cores/mgba_libretro.js',
    aspectRatio: [10, 9],
    nativeResolution: [160, 144],
    buttons: ['UP', 'DOWN', 'LEFT', 'RIGHT', 'A', 'B', 'START', 'SELECT'],
    cheatFormats: ['GameGenie', 'GameShark'],
    defaultTouchLayout: 'handheld-gb',
    libretroThumbnailSystem: 'Nintendo - Game Boy',
    libretroCheatSystem: 'Nintendo - Game Boy',
    accentColor: '#8b9b56',
    secondaryColor: '#5c6b3c',
    badgeClass: 'bg-lime-900/60 text-lime-200 border-lime-700/60',
  },
  {
    id: 'gbc',
    name: 'Game Boy Color',
    shortName: 'GBC',
    enabled: true,
    extensions: ['.gbc'],
    coreName: 'mgba',
    coreWasmPath: '/cores/mgba_libretro.wasm',
    coreJsPath: '/cores/mgba_libretro.js',
    aspectRatio: [10, 9],
    nativeResolution: [160, 144],
    buttons: ['UP', 'DOWN', 'LEFT', 'RIGHT', 'A', 'B', 'START', 'SELECT'],
    cheatFormats: ['GameGenie', 'GameShark'],
    defaultTouchLayout: 'handheld-gb',
    libretroThumbnailSystem: 'Nintendo - Game Boy Color',
    libretroCheatSystem: 'Nintendo - Game Boy Color',
    accentColor: '#14b8a6',
    secondaryColor: '#d946ef',
    badgeClass: 'bg-teal-900/60 text-teal-200 border-teal-700/60',
  },
  {
    id: 'gba',
    name: 'Game Boy Advance',
    shortName: 'GBA',
    enabled: true,
    extensions: ['.gba'],
    coreName: 'mgba',
    coreWasmPath: '/cores/mgba_libretro.wasm',
    coreJsPath: '/cores/mgba_libretro.js',
    aspectRatio: [3, 2],
    nativeResolution: [240, 160],
    buttons: ['UP', 'DOWN', 'LEFT', 'RIGHT', 'A', 'B', 'L', 'R', 'START', 'SELECT'],
    cheatFormats: ['GameShark', 'ActionReplay', 'CodeBreaker'],
    defaultTouchLayout: 'handheld-gba',
    libretroThumbnailSystem: 'Nintendo - Game Boy Advance',
    libretroCheatSystem: 'Nintendo - Game Boy Advance',
    accentColor: '#6366f1',
    secondaryColor: '#8b5cf6',
    badgeClass: 'bg-indigo-900/60 text-indigo-200 border-indigo-700/60',
  },
];

/**
 * Only enabled systems are exposed to the scanner, REST API, and UI.
 */
export const ENABLED_SYSTEMS: SystemDefinition[] = SYSTEMS.filter((sys) => sys.enabled);

export function getSystemById(id: string): SystemDefinition | undefined {
  return ENABLED_SYSTEMS.find((sys) => sys.id === id);
}

export function getSystemByExtension(ext: string): SystemDefinition | undefined {
  const lower = ext.toLowerCase();
  return ENABLED_SYSTEMS.find((sys) => sys.extensions.includes(lower));
}

export const ALL_ENABLED_EXTENSIONS: string[] = ENABLED_SYSTEMS.flatMap((sys) => sys.extensions);

export const SUPPORTED_PATCH_EXTENSIONS = ['.ips', '.bps', '.ups', '.xdelta', '.vcdiff'] as const;
export type PatchFormat = 'ips' | 'bps' | 'ups' | 'xdelta';
