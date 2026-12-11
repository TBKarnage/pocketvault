import { Gamepad2, Tv } from 'lucide-react';
import { useSpatialNav } from '../input/SpatialNavProvider';

export interface NavHintItem {
  gamepadKey: string;
  remoteKey?: string;
  label: string;
  tone?: 'primary' | 'danger' | 'accent' | 'neutral';
}

interface NavHintBarProps {
  hints: NavHintItem[];
  className?: string;
}

function getKeyBadgeClass(tone: NavHintItem['tone'], isGamepad: boolean): string {
  if (!isGamepad) {
    return 'border-slate-600/80 bg-slate-800/95 text-slate-100';
  }
  switch (tone) {
    case 'primary':
      return 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200';
    case 'danger':
      return 'border-rose-500/60 bg-rose-500/20 text-rose-200';
    case 'accent':
      return 'border-amber-500/60 bg-amber-500/20 text-amber-200';
    default:
      return 'border-slate-600/80 bg-slate-800/95 text-slate-100';
  }
}

function shortenGamepadName(name: string): string {
  const cleaned = name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 26 ? `${cleaned.slice(0, 25)}…` : cleaned;
}

/**
 * Context-sensitive bottom controller / Google TV remote legend bar.
 * Automatically stays hidden for pure touch/mouse sessions with no controller or TV mode.
 */
export function NavHintBar({ hints, className = '' }: NavHintBarProps) {
  const { isTvMode, inputMode, connectedGamepadName } = useSpatialNav();

  const shouldShow = isTvMode || connectedGamepadName !== null || inputMode !== 'pointer';
  if (!shouldShow || hints.length === 0) return null;

  const isGamepad = inputMode === 'gamepad' || (connectedGamepadName !== null && inputMode !== 'remote');
  const visibleHints = hints.filter((h) => (isGamepad ? Boolean(h.gamepadKey) : Boolean(h.remoteKey)));

  if (visibleHints.length === 0) return null;

  return (
    <div
      data-nav-skip="true"
      aria-hidden="true"
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-3 ${className}`}
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
    >
      <div className="flex max-w-full flex-wrap items-center justify-center gap-x-4 gap-y-1.5 rounded-2xl border border-slate-700/75 bg-slate-950/90 px-4 py-2 text-xs text-slate-200 shadow-2xl backdrop-blur-md">
        {connectedGamepadName ? (
          <span className="inline-flex items-center gap-1.5 border-r border-slate-700/80 pr-3 font-semibold text-emerald-300">
            <Gamepad2 className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">{shortenGamepadName(connectedGamepadName)}</span>
          </span>
        ) : isTvMode ? (
          <span className="inline-flex items-center gap-1.5 border-r border-slate-700/80 pr-3 font-semibold text-indigo-300">
            <Tv className="h-3.5 w-3.5 shrink-0" />
            <span>TV Mode</span>
          </span>
        ) : null}

        {visibleHints.map((hint) => {
          const keyText = isGamepad ? hint.gamepadKey : hint.remoteKey!;
          return (
            <span key={`${keyText}-${hint.label}`} className="inline-flex items-center gap-1.5">
              <kbd
                className={`inline-flex min-w-[1.45rem] items-center justify-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none ${getKeyBadgeClass(
                  hint.tone,
                  isGamepad,
                )}`}
              >
                {keyText}
              </kbd>
              <span className="text-[11px] font-medium text-slate-300">{hint.label}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
