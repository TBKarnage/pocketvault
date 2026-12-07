import { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  FastForward,
  Gamepad2,
  Grip,
  Rewind,
  RotateCcw,
  Save,
  Sliders,
} from 'lucide-react';
import type { SystemDefinition, VirtualButton } from '@shared/systems.config';
import {
  DEFAULT_LAYOUT_CONFIG,
  DEFAULT_TOUCH_VISIBILITY,
  type ClusterPosition,
  type DpadStyle,
  type LayoutConfig,
  type TouchButtonStyle,
  type TouchVisibilityConfig,
} from '../store/useAppStore';

type ClusterId = 'dpad' | 'ab' | 'lr' | 'menu' | 'quick';
type EditorTab = 'layout' | 'style' | 'visibility';

interface TouchControlsProps {
  system: SystemDefinition;
  orientation: 'portrait' | 'landscape';
  layout: LayoutConfig;
  editMode: boolean;
  fastForwardActive: boolean;
  rewindEnabled: boolean;
  onButtonChange: (button: VirtualButton, pressed: boolean) => void;
  onQuickSave: () => void;
  onToggleFastForward: (pressed: boolean) => void;
  onRewindHold: (pressed: boolean) => void;
  onLayoutChange: (next: LayoutConfig) => void;
  onDoneEdit: () => void;
}

const DPAD_STYLES: Array<{ id: DpadStyle; label: string }> = [
  { id: 'cross', label: 'Cross' },
  { id: 'joystick', label: 'Thumbstick' },
  { id: 'buttons', label: '4 Buttons' },
  { id: 'disc', label: 'Disc' },
];

const BUTTON_STYLES: Array<{ id: TouchButtonStyle; label: string }> = [
  { id: 'classic', label: 'Classic Glass' },
  { id: 'minimal', label: 'Minimal' },
  { id: 'retro', label: 'Retro' },
];

export function TouchControls({
  system,
  orientation,
  layout,
  editMode,
  fastForwardActive,
  rewindEnabled,
  onButtonChange,
  onQuickSave,
  onToggleFastForward,
  onRewindHold,
  onLayoutChange,
  onDoneEdit,
}: TouchControlsProps) {
  const [selectedCluster, setSelectedCluster] = useState<ClusterId>('dpad');
  const [editorTab, setEditorTab] = useState<EditorTab>('layout');
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [pressedSet, setPressedSet] = useState<Set<VirtualButton>>(new Set());
  const [stickOffset, setStickOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const dpadRef = useRef<HTMLDivElement | null>(null);
  const activeDpadDirs = useRef<Set<VirtualButton>>(new Set());
  const dragState = useRef<{
    cluster: ClusterId;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const hasLR = system.buttons.includes('L') && system.buttons.includes('R');
  const preset = orientation === 'portrait' ? layout.portrait : layout.landscape;
  const vis: TouchVisibilityConfig = {
    ...DEFAULT_TOUCH_VISIBILITY,
    ...(layout.visibility ?? {}),
  };
  const dpadStyle: DpadStyle = layout.dpadStyle ?? 'cross';
  const dpadEightWay = layout.dpadEightWay ?? true;
  const buttonStyle: TouchButtonStyle = layout.buttonStyle ?? 'classic';
  const abSpacing = layout.abSpacing ?? 14;
  const abTilt = layout.abTilt ?? 14;
  const lrSpread = layout.lrSpread ?? 90;
  const menuSpacing = layout.menuSpacing ?? 16;

  const vibrate = () => {
    if (layout.hapticsEnabled && typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(10);
    }
  };

  const setBtn = (btn: VirtualButton, down: boolean) => {
    if (editMode) return;
    onButtonChange(btn, down);
    setPressedSet((prev) => {
      const next = new Set(prev);
      if (down) next.add(btn);
      else next.delete(btn);
      return next;
    });
    if (down) vibrate();
  };

  // Multi-direction responsive D-pad / Thumbstick pointer tracking
  const updateDpadFromPointer = (clientX: number, clientY: number) => {
    if (editMode || !dpadRef.current) return;
    const rect = dpadRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const dead = rect.width * (dpadStyle === 'joystick' ? 0.14 : 0.12);

    if (dpadStyle === 'joystick') {
      const maxR = rect.width * 0.34;
      const clampedDist = Math.min(dist, maxR);
      const angleRad = Math.atan2(dy, dx);
      setStickOffset({
        x: Math.cos(angleRad) * clampedDist,
        y: Math.sin(angleRad) * clampedDist,
      });
    }

    const nextDirs = new Set<VirtualButton>();
    if (dist > dead) {
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (dpadEightWay) {
        if (angle > -157.5 && angle < -22.5) nextDirs.add('UP');
        if (angle > 22.5 && angle < 157.5) nextDirs.add('DOWN');
        if (angle > -67.5 && angle < 67.5) nextDirs.add('RIGHT');
        if (angle > 112.5 || angle < -112.5) nextDirs.add('LEFT');
      } else {
        // Strict 4-way mode (prevents accidental diagonals in RPGs / Pokemon)
        if (angle >= -135 && angle < -45) nextDirs.add('UP');
        else if (angle >= 45 && angle < 135) nextDirs.add('DOWN');
        else if (angle >= -45 && angle < 45) nextDirs.add('RIGHT');
        else nextDirs.add('LEFT');
      }
    }

    const dirs: VirtualButton[] = ['UP', 'DOWN', 'LEFT', 'RIGHT'];
    for (const d of dirs) {
      const was = activeDpadDirs.current.has(d);
      const now = nextDirs.has(d);
      if (was !== now) {
        onButtonChange(d, now);
        if (now) vibrate();
      }
    }
    activeDpadDirs.current = nextDirs;
    setPressedSet((prev) => {
      const copy = new Set(prev);
      for (const d of dirs) {
        if (nextDirs.has(d)) copy.add(d);
        else copy.delete(d);
      }
      return copy;
    });
  };

  const releaseDpad = () => {
    setStickOffset({ x: 0, y: 0 });
    for (const d of Array.from(activeDpadDirs.current)) {
      onButtonChange(d, false);
    }
    activeDpadDirs.current.clear();
    setPressedSet((prev) => {
      const copy = new Set(prev);
      copy.delete('UP');
      copy.delete('DOWN');
      copy.delete('LEFT');
      copy.delete('RIGHT');
      return copy;
    });
  };

  // Dragging in Layout Edit Mode
  const startClusterDrag = (cluster: ClusterId, e: React.PointerEvent) => {
    if (!editMode) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSelectedCluster(cluster);
    const cur = preset[cluster];
    dragState.current = {
      cluster,
      startX: e.clientX,
      startY: e.clientY,
      origX: cur.x,
      origY: cur.y,
    };
  };

  const moveClusterDrag = (e: React.PointerEvent) => {
    if (!editMode || !dragState.current) return;
    const { cluster, startX, startY, origX, origY } = dragState.current;
    const dxPct = ((e.clientX - startX) / window.innerWidth) * 100;
    const dyPct = ((e.clientY - startY) / window.innerHeight) * 100;
    let nextX = Math.max(4, Math.min(96, origX + dxPct));
    let nextY = Math.max(6, Math.min(96, origY + dyPct));
    if (layout.snapToGrid) {
      nextX = Math.round(nextX / 2) * 2;
      nextY = Math.round(nextY / 2) * 2;
    }
    const updatedOrientation = {
      ...preset,
      [cluster]: { ...preset[cluster], x: nextX, y: nextY },
    };
    onLayoutChange({
      ...layout,
      [orientation]: updatedOrientation,
    });
  };

  const endClusterDrag = () => {
    dragState.current = null;
  };

  const updateClusterScale = (cluster: ClusterId, scale: number) => {
    const updatedOrientation = {
      ...preset,
      [cluster]: { ...preset[cluster], scale },
    };
    onLayoutChange({
      ...layout,
      [orientation]: updatedOrientation,
    });
  };

  const toggleVisibility = (key: keyof TouchVisibilityConfig) => {
    onLayoutChange({
      ...layout,
      visibility: {
        ...vis,
        [key]: !vis[key],
      },
    });
  };

  const clusterStyle = (pos: ClusterPosition): React.CSSProperties => ({
    left: `${pos.x}%`,
    top: `${pos.y}%`,
    transform: `translate(-50%, -50%) scale(${pos.scale})`,
    opacity: editMode ? Math.max(0.85, layout.touchOpacity) : layout.touchOpacity,
  });

  const editHighlight = (id: ClusterId) =>
    editMode
      ? `cursor-grab active:cursor-grabbing rounded-2xl p-2 ring-2 ${
          selectedCluster === id
            ? 'ring-indigo-400 bg-indigo-500/15'
            : 'ring-dashed ring-slate-400/50 bg-slate-900/30'
        }`
      : '';

  // Visual theme helpers
  const bumperClass = (pressed: boolean) => {
    if (buttonStyle === 'minimal') {
      return pressed
        ? 'scale-95 border-white/80 bg-white/25 text-white'
        : 'border-white/35 bg-black/20 text-white/85';
    }
    if (buttonStyle === 'retro') {
      return pressed
        ? 'scale-95 border-amber-300 bg-amber-600/80 text-white'
        : 'border-stone-500/70 bg-stone-800/85 text-stone-200';
    }
    return pressed
      ? 'scale-95 border-indigo-400 bg-indigo-500/70 text-white'
      : 'border-slate-500/50 bg-slate-900/75 text-slate-200';
  };

  const faceButtonClass = (btn: 'A' | 'B', pressed: boolean) => {
    if (buttonStyle === 'minimal') {
      return pressed
        ? 'scale-90 border-white bg-white/30 text-white'
        : 'border-white/45 bg-black/20 text-white/90';
    }
    if (buttonStyle === 'retro') {
      return pressed
        ? 'scale-90 border-rose-300 bg-rose-700 text-white'
        : 'border-rose-900/90 bg-[#7c1d3e]/90 text-rose-100';
    }
    if (btn === 'B') {
      return pressed
        ? 'scale-90 border-fuchsia-300 bg-fuchsia-600/90 text-white'
        : 'border-fuchsia-500/60 bg-slate-900/80 text-fuchsia-200';
    }
    return pressed
      ? 'scale-90 border-indigo-300 bg-indigo-600/90 text-white'
      : 'border-indigo-500/60 bg-slate-900/80 text-indigo-200';
  };

  const menuButtonClass = (pressed: boolean) => {
    if (buttonStyle === 'minimal') {
      return pressed
        ? 'scale-95 border-white bg-white/25 text-white'
        : 'border-white/35 bg-black/20 text-white/80';
    }
    if (buttonStyle === 'retro') {
      return pressed
        ? 'scale-95 border-stone-300 bg-stone-600 text-white'
        : 'border-stone-500/70 bg-stone-800/85 text-stone-300';
    }
    return pressed
      ? 'scale-95 border-indigo-400 bg-indigo-600/80 text-white'
      : 'border-slate-600/60 bg-slate-900/75 text-slate-300';
  };

  const dpadAccent =
    buttonStyle === 'minimal'
      ? 'bg-white/40'
      : buttonStyle === 'retro'
        ? 'bg-amber-500/80'
        : 'bg-indigo-500/80';

  const dpadShellBg =
    buttonStyle === 'minimal'
      ? 'border-white/35 bg-black/15'
      : buttonStyle === 'retro'
        ? 'border-stone-500/50 bg-stone-900/70'
        : 'border-slate-600/35 bg-slate-900/45';

  const showLRCluster = hasLR && (vis.l || vis.r);
  const showMenuCluster = vis.select || vis.start;
  const showQuickCluster =
    vis.quickSave || vis.fastForward || (rewindEnabled && vis.rewind);

  const renderDpad = () => {
    if (dpadStyle === 'buttons') {
      const dirBtn = (dir: VirtualButton, posClass: string, icon: React.ReactNode) => (
        <button
          key={dir}
          type="button"
          onPointerDown={(e) => {
            if (editMode) return;
            e.stopPropagation();
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            setBtn(dir, true);
          }}
          onPointerUp={(e) => {
            if (editMode) return;
            e.stopPropagation();
            setBtn(dir, false);
          }}
          onPointerCancel={() => setBtn(dir, false)}
          aria-label={dir}
          className={`absolute flex h-12 w-12 items-center justify-center rounded-xl border shadow-lg backdrop-blur-md transition-transform ${posClass} ${
            pressedSet.has(dir)
              ? `scale-90 border-indigo-300 ${dpadAccent} text-white`
              : `${dpadShellBg} text-slate-200`
          }`}
        >
          {icon}
        </button>
      );

      return (
        <div className="relative h-36 w-36">
          {dirBtn('UP', 'left-1/2 top-0 -translate-x-1/2', <ChevronUp className="h-5 w-5" />)}
          {dirBtn('DOWN', 'bottom-0 left-1/2 -translate-x-1/2', <ChevronDown className="h-5 w-5" />)}
          {dirBtn('LEFT', 'left-0 top-1/2 -translate-y-1/2', <ChevronLeft className="h-5 w-5" />)}
          {dirBtn('RIGHT', 'right-0 top-1/2 -translate-y-1/2', <ChevronRight className="h-5 w-5" />)}
        </div>
      );
    }

    if (dpadStyle === 'joystick') {
      return (
        <div
          ref={dpadRef}
          onPointerDown={(e) => {
            if (editMode) return;
            e.stopPropagation();
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            updateDpadFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (editMode || e.buttons === 0) return;
            e.stopPropagation();
            updateDpadFromPointer(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            if (editMode) return;
            e.stopPropagation();
            releaseDpad();
          }}
          onPointerCancel={releaseDpad}
          className={`relative flex h-36 w-36 items-center justify-center rounded-full border-2 shadow-xl backdrop-blur-md ${dpadShellBg}`}
        >
          {/* Subtle inner guide ring */}
          <div className="pointer-events-none h-24 w-24 rounded-full border border-dashed border-slate-500/35" />
          {/* Draggable thumbstick nub */}
          <div
            style={{
              transform: `translate(${stickOffset.x}px, ${stickOffset.y}px)`,
            }}
            className={`pointer-events-none absolute flex h-14 w-14 items-center justify-center rounded-full border-2 shadow-2xl transition-colors ${
              pressedSet.has('UP') ||
              pressedSet.has('DOWN') ||
              pressedSet.has('LEFT') ||
              pressedSet.has('RIGHT')
                ? `border-indigo-300 ${dpadAccent}`
                : 'border-slate-400/60 bg-slate-800/90'
            }`}
          >
            <div className="h-5 w-5 rounded-full bg-white/15 ring-1 ring-white/25" />
          </div>
        </div>
      );
    }

    if (dpadStyle === 'disc') {
      return (
        <div
          ref={dpadRef}
          onPointerDown={(e) => {
            if (editMode) return;
            e.stopPropagation();
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            updateDpadFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (editMode || e.buttons === 0) return;
            e.stopPropagation();
            updateDpadFromPointer(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            if (editMode) return;
            e.stopPropagation();
            releaseDpad();
          }}
          onPointerCancel={releaseDpad}
          className={`relative h-36 w-36 rounded-full border-2 shadow-xl backdrop-blur-md ${dpadShellBg}`}
        >
          <div
            className={`pointer-events-none absolute left-1/2 top-2 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full transition ${
              pressedSet.has('UP') ? `${dpadAccent} text-white` : 'text-slate-400'
            }`}
          >
            <ChevronUp className="h-5 w-5" />
          </div>
          <div
            className={`pointer-events-none absolute bottom-2 left-1/2 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full transition ${
              pressedSet.has('DOWN') ? `${dpadAccent} text-white` : 'text-slate-400'
            }`}
          >
            <ChevronDown className="h-5 w-5" />
          </div>
          <div
            className={`pointer-events-none absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full transition ${
              pressedSet.has('LEFT') ? `${dpadAccent} text-white` : 'text-slate-400'
            }`}
          >
            <ChevronLeft className="h-5 w-5" />
          </div>
          <div
            className={`pointer-events-none absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full transition ${
              pressedSet.has('RIGHT') ? `${dpadAccent} text-white` : 'text-slate-400'
            }`}
          >
            <ChevronRight className="h-5 w-5" />
          </div>
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border border-slate-500/40 bg-slate-900/70" />
        </div>
      );
    }

    // Default: Classic Cross D-Pad
    return (
      <div
        ref={dpadRef}
        onPointerDown={(e) => {
          if (editMode) return;
          e.stopPropagation();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          updateDpadFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (editMode || e.buttons === 0) return;
          e.stopPropagation();
          updateDpadFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (editMode) return;
          e.stopPropagation();
          releaseDpad();
        }}
        onPointerCancel={releaseDpad}
        className={`relative h-36 w-36 rounded-full border shadow-xl backdrop-blur-md ${dpadShellBg}`}
      >
        {/* Crossbar vertical */}
        <div
          className={`pointer-events-none absolute left-1/2 top-2.5 h-[calc(100%-20px)] w-11 -translate-x-1/2 rounded-lg border ${
            buttonStyle === 'minimal'
              ? 'border-white/35 bg-black/25'
              : buttonStyle === 'retro'
                ? 'border-stone-500/50 bg-stone-800/95'
                : 'border-slate-500/40 bg-slate-800/90'
          }`}
        />
        {/* Crossbar horizontal */}
        <div
          className={`pointer-events-none absolute left-2.5 top-1/2 h-11 w-[calc(100%-20px)] -translate-y-1/2 rounded-lg border ${
            buttonStyle === 'minimal'
              ? 'border-white/35 bg-black/25'
              : buttonStyle === 'retro'
                ? 'border-stone-500/50 bg-stone-800/95'
                : 'border-slate-500/40 bg-slate-800/90'
          }`}
        />
        {/* Active directional highlights */}
        <div
          className={`pointer-events-none absolute left-1/2 top-3 h-10 w-9 -translate-x-1/2 rounded-t-md transition ${
            pressedSet.has('UP') ? dpadAccent : 'bg-transparent'
          }`}
        />
        <div
          className={`pointer-events-none absolute bottom-3 left-1/2 h-10 w-9 -translate-x-1/2 rounded-b-md transition ${
            pressedSet.has('DOWN') ? dpadAccent : 'bg-transparent'
          }`}
        />
        <div
          className={`pointer-events-none absolute left-3 top-1/2 h-9 w-10 -translate-y-1/2 rounded-l-md transition ${
            pressedSet.has('LEFT') ? dpadAccent : 'bg-transparent'
          }`}
        />
        <div
          className={`pointer-events-none absolute right-3 top-1/2 h-9 w-10 -translate-y-1/2 rounded-r-md transition ${
            pressedSet.has('RIGHT') ? dpadAccent : 'bg-transparent'
          }`}
        />
        {/* Center pivot dimple */}
        <div className="pointer-events-none absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-slate-900/80 ring-1 ring-slate-600/40" />
      </div>
    );
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden">
      {/* Snap-to-grid visual alignment guides in Edit Mode */}
      {editMode && layout.snapToGrid && (
        <div
          className="pointer-events-none absolute inset-0 opacity-25"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(99,102,241,0.45) 1px, transparent 1px), linear-gradient(to bottom, rgba(99,102,241,0.45) 1px, transparent 1px)',
            backgroundSize: '32px 32px',
          }}
        />
      )}

      {/* L / R Bumpers */}
      {showLRCluster && (
        <div
          style={{
            ...clusterStyle(preset.lr),
            width: `min(${lrSpread}vw, 720px)`,
          }}
          onPointerDown={(e) => startClusterDrag('lr', e)}
          onPointerMove={moveClusterDrag}
          onPointerUp={endClusterDrag}
          className={`pv-touch-control pointer-events-auto absolute flex items-center justify-between ${editHighlight('lr')}`}
        >
          {vis.l ? (
            <button
              type="button"
              onPointerDown={(e) => {
                if (editMode) return;
                e.stopPropagation();
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                setBtn('L', true);
              }}
              onPointerUp={(e) => {
                if (editMode) return;
                e.stopPropagation();
                setBtn('L', false);
              }}
              onPointerCancel={() => setBtn('L', false)}
              className={`flex h-10 w-24 items-center justify-center rounded-xl border text-sm font-black tracking-wider shadow-lg backdrop-blur-md transition-transform ${bumperClass(pressedSet.has('L'))}`}
            >
              L
            </button>
          ) : (
            <div />
          )}

          {vis.r ? (
            <button
              type="button"
              onPointerDown={(e) => {
                if (editMode) return;
                e.stopPropagation();
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                setBtn('R', true);
              }}
              onPointerUp={(e) => {
                if (editMode) return;
                e.stopPropagation();
                setBtn('R', false);
              }}
              onPointerCancel={() => setBtn('R', false)}
              className={`flex h-10 w-24 items-center justify-center rounded-xl border text-sm font-black tracking-wider shadow-lg backdrop-blur-md transition-transform ${bumperClass(pressedSet.has('R'))}`}
            >
              R
            </button>
          ) : (
            <div />
          )}
        </div>
      )}

      {/* D-Pad Cluster */}
      {vis.dpad && (
        <div
          style={clusterStyle(preset.dpad)}
          onPointerDown={(e) => startClusterDrag('dpad', e)}
          onPointerMove={moveClusterDrag}
          onPointerUp={endClusterDrag}
          className={`pv-touch-control pointer-events-auto absolute ${editHighlight('dpad')}`}
        >
          {renderDpad()}
        </div>
      )}

      {/* A / B Cluster */}
      {vis.ab && (
        <div
          style={{
            ...clusterStyle(preset.ab),
            gap: `${abSpacing}px`,
          }}
          onPointerDown={(e) => startClusterDrag('ab', e)}
          onPointerMove={moveClusterDrag}
          onPointerUp={endClusterDrag}
          className={`pv-touch-control pointer-events-auto absolute flex items-center ${editHighlight('ab')}`}
        >
          <button
            type="button"
            style={{ transform: `translateY(${abTilt}px)` }}
            onPointerDown={(e) => {
              if (editMode) return;
              e.stopPropagation();
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              setBtn('B', true);
            }}
            onPointerUp={(e) => {
              if (editMode) return;
              e.stopPropagation();
              setBtn('B', false);
            }}
            onPointerCancel={() => setBtn('B', false)}
            className={`flex h-16 w-16 items-center justify-center rounded-full border-2 text-lg font-black shadow-xl backdrop-blur-md transition-transform ${faceButtonClass('B', pressedSet.has('B'))}`}
          >
            B
          </button>

          <button
            type="button"
            style={{ transform: `translateY(${-abTilt}px)` }}
            onPointerDown={(e) => {
              if (editMode) return;
              e.stopPropagation();
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              setBtn('A', true);
            }}
            onPointerUp={(e) => {
              if (editMode) return;
              e.stopPropagation();
              setBtn('A', false);
            }}
            onPointerCancel={() => setBtn('A', false)}
            className={`flex h-16 w-16 items-center justify-center rounded-full border-2 text-lg font-black shadow-xl backdrop-blur-md transition-transform ${faceButtonClass('A', pressedSet.has('A'))}`}
          >
            A
          </button>
        </div>
      )}

      {/* SELECT / START Cluster */}
      {showMenuCluster && (
        <div
          style={{
            ...clusterStyle(preset.menu),
            gap: `${menuSpacing}px`,
          }}
          onPointerDown={(e) => startClusterDrag('menu', e)}
          onPointerMove={moveClusterDrag}
          onPointerUp={endClusterDrag}
          className={`pv-touch-control pointer-events-auto absolute flex items-center ${editHighlight('menu')}`}
        >
          {(['SELECT', 'START'] as VirtualButton[]).map((btn) => {
            if (btn === 'SELECT' && !vis.select) return null;
            if (btn === 'START' && !vis.start) return null;
            return (
              <button
                key={btn}
                type="button"
                onPointerDown={(e) => {
                  if (editMode) return;
                  e.stopPropagation();
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  setBtn(btn, true);
                }}
                onPointerUp={(e) => {
                  if (editMode) return;
                  e.stopPropagation();
                  setBtn(btn, false);
                }}
                onPointerCancel={() => setBtn(btn, false)}
                className={`rounded-full border px-4 py-1.5 text-[10px] font-extrabold tracking-widest shadow backdrop-blur-md transition-transform ${menuButtonClass(pressedSet.has(btn))}`}
              >
                {btn}
              </button>
            );
          })}
        </div>
      )}

      {/* Quick Action Pill (Quick Save / Fast-Forward / Rewind) */}
      {showQuickCluster && (
        <div
          style={clusterStyle(preset.quick)}
          onPointerDown={(e) => startClusterDrag('quick', e)}
          onPointerMove={moveClusterDrag}
          onPointerUp={endClusterDrag}
          className={`pv-touch-control pointer-events-auto absolute flex items-center gap-1.5 rounded-full border border-slate-700/60 bg-slate-900/75 p-1 shadow-lg backdrop-blur-md ${editHighlight('quick')}`}
        >
          {vis.quickSave && (
            <button
              type="button"
              onClick={() => !editMode && onQuickSave()}
              className="flex h-8 w-8 items-center justify-center rounded-full text-slate-200 hover:bg-slate-800 active:scale-90"
              title="Quick Save (Slot 1)"
              aria-label="Quick Save"
            >
              <Save className="h-3.5 w-3.5" />
            </button>
          )}

          {vis.fastForward && (
            <button
              type="button"
              onPointerDown={(e) => {
                if (editMode) return;
                e.stopPropagation();
                onToggleFastForward(true);
              }}
              onPointerUp={(e) => {
                if (editMode) return;
                e.stopPropagation();
                onToggleFastForward(false);
              }}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition active:scale-90 ${
                fastForwardActive
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-200 hover:bg-slate-800'
              }`}
              title="Fast-Forward"
              aria-label="Fast-Forward"
            >
              <FastForward className="h-3.5 w-3.5" />
            </button>
          )}

          {rewindEnabled && vis.rewind && (
            <button
              type="button"
              onPointerDown={(e) => {
                if (editMode) return;
                e.stopPropagation();
                onRewindHold(true);
              }}
              onPointerUp={(e) => {
                if (editMode) return;
                e.stopPropagation();
                onRewindHold(false);
              }}
              onPointerCancel={() => onRewindHold(false)}
              className="flex h-8 w-8 items-center justify-center rounded-full text-slate-200 hover:bg-slate-800 active:scale-90 active:bg-amber-600/80"
              title="Hold to Rewind"
              aria-label="Rewind"
            >
              <Rewind className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Interactive Layout Editor Floating Inspector */}
      {editMode && (
        <div className="pointer-events-auto fixed bottom-3 left-1/2 z-50 w-[min(95vw,480px)] -translate-x-1/2 rounded-2xl border border-indigo-500/50 bg-slate-900/95 p-3.5 shadow-2xl backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-indigo-400" />
              <span className="text-sm font-bold text-white">
                Customize UI ({orientation === 'portrait' ? 'Portrait' : 'Landscape'})
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setInspectorCollapsed((v) => !v)}
                className="rounded-lg border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                title={inspectorCollapsed ? 'Expand Editor' : 'Collapse Editor'}
              >
                {inspectorCollapsed ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onLayoutChange(DEFAULT_LAYOUT_CONFIG)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                <RotateCcw className="h-3 w-3" /> Reset
              </button>
              <button
                type="button"
                onClick={onDoneEdit}
                className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Done
              </button>
            </div>
          </div>

          {!inspectorCollapsed && (
            <>
              {/* Editor Tabs */}
              <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl bg-slate-950/70 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setEditorTab('layout')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                    editorTab === 'layout'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Grip className="h-3.5 w-3.5" /> Layout
                </button>
                <button
                  type="button"
                  onClick={() => setEditorTab('style')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                    editorTab === 'style'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Gamepad2 className="h-3.5 w-3.5" /> D-Pad &amp; Gap
                </button>
                <button
                  type="button"
                  onClick={() => setEditorTab('visibility')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                    editorTab === 'visibility'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" /> Buttons
                </button>
              </div>

              {/* Tab 1: Position & Size */}
              {editorTab === 'layout' && (
                <div className="mt-3 space-y-2.5 text-xs">
                  <p className="text-[11px] text-slate-400">
                    Drag any control cluster directly on screen, or fine-tune scale &amp; opacity:
                  </p>

                  <div className="flex items-center gap-3">
                    <span className="w-28 text-slate-300">Screen Size</span>
                    <input
                      type="range"
                      min={50}
                      max={100}
                      value={Math.round(layout.viewportScale * 100)}
                      onChange={(e) =>
                        onLayoutChange({ ...layout, viewportScale: Number(e.target.value) / 100 })
                      }
                      className="flex-1 accent-indigo-500"
                    />
                    <span className="w-10 text-right font-mono text-slate-300">
                      {Math.round(layout.viewportScale * 100)}%
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="w-28 text-slate-300">
                      Cluster ({selectedCluster.toUpperCase()})
                    </span>
                    <input
                      type="range"
                      min={60}
                      max={160}
                      value={Math.round(preset[selectedCluster].scale * 100)}
                      onChange={(e) =>
                        updateClusterScale(selectedCluster, Number(e.target.value) / 100)
                      }
                      className="flex-1 accent-indigo-500"
                    />
                    <span className="w-10 text-right font-mono text-slate-300">
                      {Math.round(preset[selectedCluster].scale * 100)}%
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="w-28 text-slate-300">Touch Opacity</span>
                    <input
                      type="range"
                      min={15}
                      max={100}
                      value={Math.round(layout.touchOpacity * 100)}
                      onChange={(e) =>
                        onLayoutChange({ ...layout, touchOpacity: Number(e.target.value) / 100 })
                      }
                      className="flex-1 accent-indigo-500"
                    />
                    <span className="w-10 text-right font-mono text-slate-300">
                      {Math.round(layout.touchOpacity * 100)}%
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <label className="flex items-center gap-2 text-slate-300">
                      <input
                        type="checkbox"
                        checked={layout.snapToGrid}
                        onChange={(e) =>
                          onLayoutChange({ ...layout, snapToGrid: e.target.checked })
                        }
                        className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                      />
                      Snap to Grid
                    </label>

                    <label className="flex items-center gap-2 text-slate-300">
                      <input
                        type="checkbox"
                        checked={layout.hapticsEnabled}
                        onChange={(e) =>
                          onLayoutChange({ ...layout, hapticsEnabled: e.target.checked })
                        }
                        className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                      />
                      Haptic Feedback
                    </label>
                  </div>
                </div>
              )}

              {/* Tab 2: D-Pad Style, Button Theme & Spacing */}
              {editorTab === 'style' && (
                <div className="mt-3 max-h-[38dvh] space-y-3 overflow-y-auto pr-1 text-xs">
                  {/* D-Pad Choice */}
                  <div>
                    <p className="mb-1.5 text-[11px] font-semibold text-slate-300">D-Pad Style</p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {DPAD_STYLES.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onLayoutChange({ ...layout, dpadStyle: opt.id })}
                          className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition ${
                            dpadStyle === opt.id
                              ? 'border-indigo-400 bg-indigo-600 text-white'
                              : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {dpadStyle !== 'buttons' && (
                    <label className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-slate-200">
                      <span>Allow 8-Way Diagonals</span>
                      <input
                        type="checkbox"
                        checked={dpadEightWay}
                        onChange={(e) =>
                          onLayoutChange({ ...layout, dpadEightWay: e.target.checked })
                        }
                        className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                      />
                    </label>
                  )}

                  {/* Button Visual Style */}
                  <div>
                    <p className="mb-1.5 text-[11px] font-semibold text-slate-300">Button Theme</p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {BUTTON_STYLES.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onLayoutChange({ ...layout, buttonStyle: opt.id })}
                          className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition ${
                            buttonStyle === opt.id
                              ? 'border-indigo-400 bg-indigo-600 text-white'
                              : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Spacing Sliders */}
                  <div className="space-y-2 border-t border-slate-800 pt-2.5">
                    <div className="flex items-center gap-3">
                      <span className="w-28 text-slate-300">A / B Distance</span>
                      <input
                        type="range"
                        min={4}
                        max={56}
                        value={abSpacing}
                        onChange={(e) =>
                          onLayoutChange({ ...layout, abSpacing: Number(e.target.value) })
                        }
                        className="flex-1 accent-indigo-500"
                      />
                      <span className="w-10 text-right font-mono text-slate-300">
                        {abSpacing}px
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="w-28 text-slate-300">A / B Angle</span>
                      <input
                        type="range"
                        min={-28}
                        max={28}
                        value={abTilt}
                        onChange={(e) =>
                          onLayoutChange({ ...layout, abTilt: Number(e.target.value) })
                        }
                        className="flex-1 accent-indigo-500"
                      />
                      <span className="w-10 text-right font-mono text-slate-300">{abTilt}px</span>
                    </div>

                    {hasLR && (
                      <div className="flex items-center gap-3">
                        <span className="w-28 text-slate-300">L / R Spread</span>
                        <input
                          type="range"
                          min={35}
                          max={98}
                          value={lrSpread}
                          onChange={(e) =>
                            onLayoutChange({ ...layout, lrSpread: Number(e.target.value) })
                          }
                          className="flex-1 accent-indigo-500"
                        />
                        <span className="w-10 text-right font-mono text-slate-300">
                          {lrSpread}%
                        </span>
                      </div>
                    )}

                    <div className="flex items-center gap-3">
                      <span className="w-28 text-slate-300">Select / Start Gap</span>
                      <input
                        type="range"
                        min={6}
                        max={72}
                        value={menuSpacing}
                        onChange={(e) =>
                          onLayoutChange({ ...layout, menuSpacing: Number(e.target.value) })
                        }
                        className="flex-1 accent-indigo-500"
                      />
                      <span className="w-10 text-right font-mono text-slate-300">
                        {menuSpacing}px
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 3: Toggle Individual Buttons On / Off */}
              {editorTab === 'visibility' && (
                <div className="mt-3 max-h-[38dvh] space-y-2 overflow-y-auto pr-1 text-xs">
                  <p className="text-[11px] text-slate-400">
                    Turn individual on-screen buttons and toolbars on or off:
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { key: 'dpad', label: 'D-Pad' },
                        { key: 'ab', label: 'A & B Buttons' },
                        ...(hasLR
                          ? [
                              { key: 'l', label: 'L Bumper' },
                              { key: 'r', label: 'R Bumper' },
                            ]
                          : []),
                        { key: 'select', label: 'SELECT' },
                        { key: 'start', label: 'START' },
                        { key: 'quickSave', label: 'Quick Save' },
                        { key: 'fastForward', label: 'Fast-Forward' },
                        ...(rewindEnabled ? [{ key: 'rewind', label: 'Rewind' }] : []),
                      ] as Array<{ key: keyof TouchVisibilityConfig; label: string }>
                    ).map((item) => {
                      const active = vis[item.key];
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => toggleVisibility(item.key)}
                          className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left font-medium transition ${
                            active
                              ? 'border-indigo-500/70 bg-indigo-950/40 text-white'
                              : 'border-slate-800 bg-slate-950/60 text-slate-500'
                          }`}
                        >
                          <span>{item.label}</span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              active
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {active ? 'On' : 'Off'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
