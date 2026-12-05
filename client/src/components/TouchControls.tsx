import { useRef, useState } from 'react';
import { FastForward, Grip, Rewind, RotateCcw, Save, Sliders } from 'lucide-react';
import type { SystemDefinition, VirtualButton } from '@shared/systems.config';
import {
  DEFAULT_LAYOUT_CONFIG,
  type ClusterPosition,
  type LayoutConfig,
} from '../store/useAppStore';

type ClusterId = 'dpad' | 'ab' | 'lr' | 'menu' | 'quick';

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
  const [pressedSet, setPressedSet] = useState<Set<VirtualButton>>(new Set());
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

  // Multi-direction responsive D-pad pointer tracking (supports diagonals & thumb sliding)
  const updateDpadFromPointer = (clientX: number, clientY: number) => {
    if (editMode || !dpadRef.current) return;
    const rect = dpadRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const dead = rect.width * 0.12;

    const nextDirs = new Set<VirtualButton>();
    if (dist > dead) {
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (angle > -157.5 && angle < -22.5) nextDirs.add('UP');
      if (angle > 22.5 && angle < 157.5) nextDirs.add('DOWN');
      if (angle > -67.5 && angle < 67.5) nextDirs.add('RIGHT');
      if (angle > 112.5 || angle < -112.5) nextDirs.add('LEFT');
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
    let nextX = Math.max(6, Math.min(94, origX + dxPct));
    let nextY = Math.max(10, Math.min(94, origY + dyPct));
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

      {/* L / R Bumpers (GBA and any future console with L/R) */}
      {hasLR && (
        <div
          style={clusterStyle(preset.lr)}
          onPointerDown={(e) => startClusterDrag('lr', e)}
          onPointerMove={moveClusterDrag}
          onPointerUp={endClusterDrag}
          className={`pv-touch-control pointer-events-auto absolute flex w-[min(92vw,520px)] items-center justify-between ${editHighlight('lr')}`}
        >
          {(['L', 'R'] as VirtualButton[]).map((btn) => (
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
              className={`flex h-10 w-24 items-center justify-center rounded-xl border text-sm font-black tracking-wider shadow-lg backdrop-blur-md transition-transform ${
                pressedSet.has(btn)
                  ? 'scale-95 border-indigo-400 bg-indigo-500/70 text-white'
                  : 'border-slate-500/50 bg-slate-900/75 text-slate-200'
              }`}
            >
              {btn}
            </button>
          ))}
        </div>
      )}

      {/* D-Pad Cluster */}
      <div
        style={clusterStyle(preset.dpad)}
        onPointerDown={(e) => startClusterDrag('dpad', e)}
        onPointerMove={moveClusterDrag}
        onPointerUp={endClusterDrag}
        className={`pv-touch-control pointer-events-auto absolute ${editHighlight('dpad')}`}
      >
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
          className="relative h-36 w-36 rounded-full border border-slate-600/35 bg-slate-900/45 shadow-xl backdrop-blur-md"
        >
          {/* Crossbar vertical */}
          <div className="pointer-events-none absolute left-1/2 top-2.5 h-[calc(100%-20px)] w-11 -translate-x-1/2 rounded-lg border border-slate-500/40 bg-slate-800/90" />
          {/* Crossbar horizontal */}
          <div className="pointer-events-none absolute left-2.5 top-1/2 h-11 w-[calc(100%-20px)] -translate-y-1/2 rounded-lg border border-slate-500/40 bg-slate-800/90" />
          {/* Active directional highlights */}
          <div
            className={`pointer-events-none absolute left-1/2 top-3 h-10 w-9 -translate-x-1/2 rounded-t-md transition ${
              pressedSet.has('UP') ? 'bg-indigo-500/80' : 'bg-transparent'
            }`}
          />
          <div
            className={`pointer-events-none absolute bottom-3 left-1/2 h-10 w-9 -translate-x-1/2 rounded-b-md transition ${
              pressedSet.has('DOWN') ? 'bg-indigo-500/80' : 'bg-transparent'
            }`}
          />
          <div
            className={`pointer-events-none absolute left-3 top-1/2 h-9 w-10 -translate-y-1/2 rounded-l-md transition ${
              pressedSet.has('LEFT') ? 'bg-indigo-500/80' : 'bg-transparent'
            }`}
          />
          <div
            className={`pointer-events-none absolute right-3 top-1/2 h-9 w-10 -translate-y-1/2 rounded-r-md transition ${
              pressedSet.has('RIGHT') ? 'bg-indigo-500/80' : 'bg-transparent'
            }`}
          />
          {/* Center pivot dimple */}
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-slate-900/80 ring-1 ring-slate-600/40" />
        </div>
      </div>

      {/* A / B Cluster */}
      <div
        style={clusterStyle(preset.ab)}
        onPointerDown={(e) => startClusterDrag('ab', e)}
        onPointerMove={moveClusterDrag}
        onPointerUp={endClusterDrag}
        className={`pv-touch-control pointer-events-auto absolute flex items-center gap-3.5 ${editHighlight('ab')}`}
      >
        <button
          type="button"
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
          className={`mt-7 flex h-16 w-16 items-center justify-center rounded-full border-2 text-lg font-black shadow-xl backdrop-blur-md transition-transform ${
            pressedSet.has('B')
              ? 'scale-90 border-fuchsia-300 bg-fuchsia-600/90 text-white'
              : 'border-fuchsia-500/60 bg-slate-900/80 text-fuchsia-200'
          }`}
        >
          B
        </button>

        <button
          type="button"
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
          className={`-mt-7 flex h-16 w-16 items-center justify-center rounded-full border-2 text-lg font-black shadow-xl backdrop-blur-md transition-transform ${
            pressedSet.has('A')
              ? 'scale-90 border-indigo-300 bg-indigo-600/90 text-white'
              : 'border-indigo-500/60 bg-slate-900/80 text-indigo-200'
          }`}
        >
          A
        </button>
      </div>

      {/* SELECT / START Cluster */}
      <div
        style={clusterStyle(preset.menu)}
        onPointerDown={(e) => startClusterDrag('menu', e)}
        onPointerMove={moveClusterDrag}
        onPointerUp={endClusterDrag}
        className={`pv-touch-control pointer-events-auto absolute flex items-center gap-4 ${editHighlight('menu')}`}
      >
        {(['SELECT', 'START'] as VirtualButton[]).map((btn) => (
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
            className={`rounded-full border px-4 py-1.5 text-[10px] font-extrabold tracking-widest shadow backdrop-blur-md transition-transform ${
              pressedSet.has(btn)
                ? 'scale-95 border-indigo-400 bg-indigo-600/80 text-white'
                : 'border-slate-600/60 bg-slate-900/75 text-slate-300'
            }`}
          >
            {btn}
          </button>
        ))}
      </div>

      {/* Quick Action Pill (Quick Save / Fast-Forward / Rewind) */}
      <div
        style={clusterStyle(preset.quick)}
        onPointerDown={(e) => startClusterDrag('quick', e)}
        onPointerMove={moveClusterDrag}
        onPointerUp={endClusterDrag}
        className={`pv-touch-control pointer-events-auto absolute flex items-center gap-1.5 rounded-full border border-slate-700/60 bg-slate-900/75 p-1 shadow-lg backdrop-blur-md ${editHighlight('quick')}`}
      >
        <button
          type="button"
          onClick={() => !editMode && onQuickSave()}
          className="flex h-8 w-8 items-center justify-center rounded-full text-slate-200 hover:bg-slate-800 active:scale-90"
          title="Quick Save (Slot 1)"
          aria-label="Quick Save"
        >
          <Save className="h-3.5 w-3.5" />
        </button>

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

        {rewindEnabled && (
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

      {/* Interactive Layout Editor Floating Inspector */}
      {editMode && (
        <div className="pointer-events-auto fixed bottom-4 left-1/2 z-50 w-[min(94vw,460px)] -translate-x-1/2 rounded-2xl border border-indigo-500/50 bg-slate-900/95 p-4 shadow-2xl backdrop-blur-md">
          <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-indigo-400" />
              <span className="text-sm font-bold text-white">
                Edit Layout ({orientation === 'portrait' ? 'Portrait' : 'Landscape'})
              </span>
            </div>
            <div className="flex items-center gap-1.5">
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

          <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400">
            <Grip className="h-3.5 w-3.5 text-indigo-400" /> Drag any control cluster directly on
            screen, or resize below:
          </p>

          <div className="mt-3 space-y-2.5 text-xs">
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
                min={70}
                max={150}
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
                  onChange={(e) => onLayoutChange({ ...layout, snapToGrid: e.target.checked })}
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
        </div>
      )}
    </div>
  );
}
