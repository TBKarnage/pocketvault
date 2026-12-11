import { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useNavBackHandler } from '../input/SpatialNavProvider';

export interface FilterSelectOption {
  value: string;
  label: string;
}

interface FilterSelectProps {
  value: string;
  options: FilterSelectOption[];
  ariaLabel: string;
  onChange: (value: string) => void;
  className?: string;
}

/**
 * Custom accessible picker that works identically with Touch, Mouse, Keyboard,
 * Gamepad (D-Pad + A/B), and Google TV Remote — avoiding native <select> traps on TV WebViews.
 */
export function FilterSelect({
  value,
  options,
  ariaLabel,
  onChange,
  className = '',
}: FilterSelectProps) {
  const [open, setOpen] = useState(false);

  useNavBackHandler(() => setOpen(false), open);

  const selected = options.find((opt) => opt.value === value) ?? options[0];

  return (
    <div className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center justify-between gap-2 rounded-xl border border-slate-700/80 bg-slate-950/70 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:text-white"
      >
        <span className="truncate">{selected?.label ?? value}</span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel}
            data-nav-scope="modal"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[75dvh] w-full max-w-xs flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl"
          >
            <div className="border-b border-slate-800 px-4 py-3">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">{ariaLabel}</p>
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto p-2" role="listbox">
              {options.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-nav-autofocus={isSelected ? 'true' : undefined}
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm font-semibold transition ${
                      isSelected
                        ? 'bg-indigo-600/25 text-white ring-1 ring-indigo-500/60'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && <Check className="h-4 w-4 shrink-0 text-indigo-400" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
