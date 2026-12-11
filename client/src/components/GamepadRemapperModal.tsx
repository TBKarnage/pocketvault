import { useEffect, useState } from 'react';
import { Gamepad2, RotateCcw, X } from 'lucide-react';
import type { HotkeyAction, SystemDefinition, VirtualButton } from '@shared/systems.config';
import {
  DEFAULT_GAMEPAD_MAP,
  type GamepadMapConfig,
} from '../store/useAppStore';
import { formatGamepadBinding, type GamepadManager } from '../emulator/GamepadManager';
import { useNavBackHandler, useSpatialNav } from '../input/SpatialNavProvider';

interface GamepadRemapperModalProps {
  system: SystemDefinition;
  gamepadName: string | null;
  manager: GamepadManager | null;
  config: GamepadMapConfig;
  onSave: (next: GamepadMapConfig) => void;
  onClose: () => void;
}

type BindTarget = VirtualButton | HotkeyAction;

const HOTKEY_LABELS: Array<{ id: HotkeyAction; label: string }> = [
  { id: 'FAST_FORWARD', label: 'Fast-Forward' },
  { id: 'REWIND', label: 'Rewind' },
  { id: 'QUICK_SAVE', label: 'Quick Save (Slot 1)' },
  { id: 'QUICK_LOAD', label: 'Quick Load (Slot 1)' },
  { id: 'OPEN_MENU', label: 'Open Pause Menu' },
];

export function GamepadRemapperModal({
  system,
  gamepadName,
  manager,
  config,
  onSave,
  onClose,
}: GamepadRemapperModalProps) {
  const { setGamepadCaptureActive } = useSpatialNav();
  const [draft, setDraft] = useState<GamepadMapConfig>(config);
  const [listeningFor, setListeningFor] = useState<BindTarget | null>(null);

  // Pause UI spatial nav while waiting for a raw physical button press
  useEffect(() => {
    setGamepadCaptureActive(listeningFor !== null);
    return () => setGamepadCaptureActive(false);
  }, [listeningFor, setGamepadCaptureActive]);

  useEffect(() => {
    return () => {
      manager?.cancelCapture();
    };
  }, [manager]);

  // Allow Escape to cancel active capture without closing the whole modal
  useEffect(() => {
    if (!listeningFor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'GoBack') {
        e.preventDefault();
        manager?.cancelCapture();
        setListeningFor(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [listeningFor, manager]);

  useNavBackHandler(onClose, listeningFor === null);

  const startCapture = async (target: BindTarget) => {
    if (!manager) return;
    if (listeningFor === target) {
      manager.cancelCapture();
      setListeningFor(null);
      return;
    }
    manager.cancelCapture();
    setListeningFor(target);
    try {
      const binding = await manager.captureNextInput();
      setDraft((prev) => ({
        ...prev,
        buttons: {
          ...prev.buttons,
          [target]: binding,
        },
      }));
    } finally {
      setListeningFor(null);
    }
  };

  const clearBinding = (target: BindTarget) => {
    if (listeningFor === target) {
      manager?.cancelCapture();
      setListeningFor(null);
    }
    setDraft((prev) => {
      const nextButtons = { ...prev.buttons };
      delete nextButtons[target];
      return {
        ...prev,
        buttons: nextButtons,
      };
    });
  };

  const handleSave = () => {
    onSave(draft);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Controller Mapping"
        data-nav-scope="modal"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Gamepad2 className="h-5 w-5 text-indigo-400" />
            <div>
              <h2 className="text-base font-bold text-white">Controller Mapping</h2>
              <p className="text-xs text-slate-400">
                {gamepadName
                  ? `Connected: ${gamepadName}`
                  : 'Connect any Xbox, PlayStation, Switch, 8BitDo, or Backbone controller and press a button'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close controller mapping"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Analog Stick -> D-Pad & Deadzone */}
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-white">Analog Stick → D-Pad</p>
                <p className="text-xs text-slate-400">Use left analog stick for directional input</p>
              </div>
              <button
                type="button"
                role="switch"
                data-nav-autofocus="true"
                aria-checked={draft.analogToDpad}
                onClick={() => setDraft((p) => ({ ...p, analogToDpad: !p.analogToDpad }))}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  draft.analogToDpad ? 'bg-indigo-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    draft.analogToDpad ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-xs font-medium text-slate-300">Stick Deadzone</span>
              <input
                type="range"
                min={5}
                max={60}
                step={5}
                aria-label="Stick Deadzone"
                value={Math.round(draft.deadzone * 100)}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, deadzone: Number(e.target.value) / 100 }))
                }
                className="flex-1 accent-indigo-500"
              />
              <span className="w-10 text-right font-mono text-xs text-slate-300">
                {draft.deadzone.toFixed(2)}
              </span>
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-slate-400">
            Select any control to assign a button, or <span className="font-semibold text-slate-200">×</span> to unbind it.
            On Google TV / Android TV, <span className="font-mono text-indigo-300">L3 + R3</span> or holding{' '}
            <span className="font-mono text-indigo-300">Select + Start</span> always opens the Pause Menu safely.
          </p>

          {/* System Buttons */}
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              {system.name} Controls
            </p>
            <div className="grid grid-cols-2 gap-2">
              {system.buttons.map((btn) => {
                const isListening = listeningFor === btn;
                const currentBinding = draft.buttons[btn];
                return (
                  <div
                    key={btn}
                    className={`flex items-center rounded-xl border transition ${
                      isListening
                        ? 'border-amber-400 bg-amber-950/40 text-amber-200 animate-pulse'
                        : 'border-slate-800 bg-slate-950/50 text-slate-200 hover:border-indigo-500/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void startCapture(btn)}
                      className="flex min-w-0 flex-1 items-center justify-between px-3 py-2 text-left"
                    >
                      <span className="text-xs font-bold">{btn}</span>
                      <span
                        className={`truncate pl-2 font-mono text-[11px] ${
                          currentBinding ? 'text-slate-400' : 'italic text-slate-500'
                        }`}
                      >
                        {isListening
                          ? 'Press button...'
                          : formatGamepadBinding(currentBinding)}
                      </span>
                    </button>
                    {currentBinding && (
                      <button
                        type="button"
                        onClick={() => clearBinding(btn)}
                        className="mr-1.5 rounded-lg p-1 text-slate-500 transition hover:bg-rose-500/20 hover:text-rose-300"
                        title={`Unbind ${btn}`}
                        aria-label={`Unbind ${btn}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Hotkeys */}
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              Emulator Hotkeys
            </p>
            <div className="space-y-2">
              {HOTKEY_LABELS.map((hk) => {
                const isListening = listeningFor === hk.id;
                const currentBinding = draft.buttons[hk.id];
                return (
                  <div
                    key={hk.id}
                    className={`flex w-full items-center rounded-xl border transition ${
                      isListening
                        ? 'border-amber-400 bg-amber-950/40 text-amber-200 animate-pulse'
                        : 'border-slate-800 bg-slate-950/50 text-slate-200 hover:border-indigo-500/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void startCapture(hk.id)}
                      className="flex min-w-0 flex-1 items-center justify-between px-3.5 py-2 text-left"
                    >
                      <span className="text-xs font-semibold">{hk.label}</span>
                      <span
                        className={`pl-2 font-mono text-[11px] ${
                          currentBinding ? 'text-slate-400' : 'italic text-slate-500'
                        }`}
                      >
                        {isListening
                          ? 'Press button...'
                          : formatGamepadBinding(currentBinding)}
                      </span>
                    </button>
                    {currentBinding && (
                      <button
                        type="button"
                        onClick={() => clearBinding(hk.id)}
                        className="mr-2 rounded-lg px-1.5 py-1 text-[11px] font-medium text-slate-400 transition hover:bg-rose-500/20 hover:text-rose-300"
                        title={`Unbind ${hk.label}`}
                        aria-label={`Unbind ${hk.label}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 px-5 py-3.5">
          <button
            type="button"
            onClick={() => setDraft(DEFAULT_GAMEPAD_MAP)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Defaults
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3.5 py-1.5 text-xs font-medium text-slate-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              Save Mapping
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
