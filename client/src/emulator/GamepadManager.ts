import type { HotkeyAction, VirtualButton } from '@shared/systems.config';
import type { GamepadBinding, GamepadMapConfig } from '../store/useAppStore';

export interface GamepadCallbacks {
  onConnect: (gamepadName: string, isInitial: boolean) => void;
  onDisconnect: (gamepadName: string) => void;
  onButtonChange: (button: VirtualButton, pressed: boolean) => void;
  onHotkeyPress: (action: HotkeyAction, pressed: boolean) => void;
  onAnyInput?: () => void;
}

const VIRTUAL_BUTTONS: VirtualButton[] = [
  'UP',
  'DOWN',
  'LEFT',
  'RIGHT',
  'A',
  'B',
  'L',
  'R',
  'START',
  'SELECT',
];

const HOTKEY_ACTIONS: HotkeyAction[] = [
  'FAST_FORWARD',
  'QUICK_SAVE',
  'QUICK_LOAD',
  'REWIND',
  'OPEN_MENU',
];

/**
 * Web Gamepad API manager with `requestAnimationFrame` polling, hotplug detection,
 * analog stick -> D-Pad translation with deadzone, safe TV/controller menu combos
 * (L3+R3 or hold Select+Start), and live button capture for remapping.
 */
export class GamepadManager {
  private map: GamepadMapConfig;
  private callbacks: GamepadCallbacks;
  private rafId: number | null = null;
  private connectedIndices = new Map<number, string>();
  private prevVirtualState = new Map<VirtualButton, boolean>();
  private prevHotkeyState = new Map<HotkeyAction, boolean>();
  private suppressed = false;
  private prevStickCombo = false;
  private startSelectHoldStart: number | null = null;
  private startSelectComboFired = false;

  // Capture mode for interactive button remapping
  private captureResolve: ((binding: GamepadBinding) => void) | null = null;
  private captureBaselineButtons: boolean[] = [];

  private handleConnected = (e: GamepadEvent) => {
    const alreadyKnown = this.connectedIndices.has(e.gamepad.index);
    this.connectedIndices.set(e.gamepad.index, e.gamepad.id);
    if (!alreadyKnown) {
      this.callbacks.onConnect(e.gamepad.id, false);
    }
  };

  private handleDisconnected = (e: GamepadEvent) => {
    const name = this.connectedIndices.get(e.gamepad.index) || e.gamepad.id;
    this.connectedIndices.delete(e.gamepad.index);
    this.releaseAllHeldButtons();
    this.callbacks.onDisconnect(name);
  };

  constructor(map: GamepadMapConfig, callbacks: GamepadCallbacks) {
    this.map = map;
    this.callbacks = callbacks;
  }

  updateMap(map: GamepadMapConfig): void {
    this.map = map;
  }

  /**
   * Suppresses forwarding gameplay inputs/hotkeys while in-game UI menus or drawers are open,
   * releasing any held virtual buttons so gameplay never sticks.
   */
  setSuppressed(suppressed: boolean): void {
    if (this.suppressed === suppressed) return;
    this.suppressed = suppressed;
    if (suppressed) {
      this.releaseAllHeldButtons();
    } else {
      // Snapshot currently pressed combo/menu buttons so releasing them won't re-trigger immediately
      const gp = this.getActiveGamepad();
      if (gp) {
        this.prevStickCombo = Boolean(gp.buttons[10]?.pressed && gp.buttons[11]?.pressed);
        for (const hk of HOTKEY_ACTIONS) {
          this.prevHotkeyState.set(hk, this.isBindingPressed(gp, this.map.buttons[hk]));
        }
      }
      this.startSelectHoldStart = null;
      this.startSelectComboFired = false;
    }
  }

  private releaseAllHeldButtons(): void {
    for (const btn of VIRTUAL_BUTTONS) {
      if (this.prevVirtualState.get(btn)) {
        this.prevVirtualState.set(btn, false);
        this.callbacks.onButtonChange(btn, false);
      }
    }
    for (const hk of HOTKEY_ACTIONS) {
      if (this.prevHotkeyState.get(hk)) {
        this.prevHotkeyState.set(hk, false);
        if (hk === 'FAST_FORWARD' || hk === 'REWIND') {
          this.callbacks.onHotkeyPress(hk, false);
        }
      }
    }
  }

  getConnectedName(): string | null {
    const first = this.connectedIndices.values().next();
    return first.done ? null : first.value;
  }

  start(): void {
    if (this.rafId !== null) return;
    window.addEventListener('gamepadconnected', this.handleConnected);
    window.addEventListener('gamepaddisconnected', this.handleDisconnected);

    // Check already-connected gamepads
    const pads = navigator.getGamepads?.() ?? [];
    for (const gp of pads) {
      if (gp && gp.connected && !this.connectedIndices.has(gp.index)) {
        this.connectedIndices.set(gp.index, gp.id);
        this.callbacks.onConnect(gp.id, true);
      }
    }

    const tick = () => {
      this.poll();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('gamepadconnected', this.handleConnected);
    window.removeEventListener('gamepaddisconnected', this.handleDisconnected);
    this.captureResolve = null;
  }

  /**
   * Waits for the user to press any physical gamepad button or tilt an analog axis,
   * returning the detected GamepadBinding for the remapper modal.
   */
  captureNextInput(): Promise<GamepadBinding> {
    const gp = this.getActiveGamepad();
    this.captureBaselineButtons = gp ? gp.buttons.map((b) => b.pressed) : [];
    return new Promise((resolve) => {
      this.captureResolve = resolve;
    });
  }

  cancelCapture(): void {
    this.captureResolve = null;
  }

  private getActiveGamepad(): Gamepad | null {
    const pads = navigator.getGamepads?.() ?? [];
    for (const gp of pads) {
      if (gp && gp.connected) return gp;
    }
    return null;
  }

  private isBindingPressed(gp: Gamepad, binding: GamepadBinding | undefined): boolean {
    if (!binding) return false;
    if (binding.type === 'button') {
      const btn = gp.buttons[binding.index];
      return Boolean(btn && (btn.pressed || btn.value > 0.5));
    }
    if (binding.type === 'axis') {
      const val = gp.axes[binding.index] ?? 0;
      const dir = binding.direction ?? 1;
      return dir > 0 ? val > this.map.deadzone : val < -this.map.deadzone;
    }
    return false;
  }

  private poll(): void {
    const gp = this.getActiveGamepad();
    if (!gp) return;

    // If remapper is listening for an input binding
    if (this.captureResolve) {
      for (let i = 0; i < gp.buttons.length; i++) {
        const pressed = gp.buttons[i]?.pressed || (gp.buttons[i]?.value ?? 0) > 0.6;
        if (pressed && !this.captureBaselineButtons[i]) {
          const resolve = this.captureResolve;
          this.captureResolve = null;
          resolve({ type: 'button', index: i });
          return;
        }
      }
      for (let i = 0; i < gp.axes.length; i++) {
        const v = gp.axes[i] ?? 0;
        if (Math.abs(v) > Math.max(0.55, this.map.deadzone)) {
          const resolve = this.captureResolve;
          this.captureResolve = null;
          resolve({ type: 'axis', index: i, direction: v > 0 ? 1 : -1 });
          return;
        }
      }
      return;
    }

    // While in-game menus/drawers are open, let SpatialNavProvider handle UI navigation
    if (this.suppressed) {
      return;
    }

    const deadzone = this.map.deadzone ?? 0.25;
    const ax0 = gp.axes[0] ?? 0;
    const ax1 = gp.axes[1] ?? 0;
    let anyPressed = false;

    for (const btn of VIRTUAL_BUTTONS) {
      let pressed = this.isBindingPressed(gp, this.map.buttons[btn]);

      // Optional Analog Stick -> D-Pad mapping
      if (!pressed && this.map.analogToDpad) {
        if (btn === 'LEFT' && ax0 < -deadzone) pressed = true;
        if (btn === 'RIGHT' && ax0 > deadzone) pressed = true;
        if (btn === 'UP' && ax1 < -deadzone) pressed = true;
        if (btn === 'DOWN' && ax1 > deadzone) pressed = true;
      }

      if (pressed) anyPressed = true;

      const prev = this.prevVirtualState.get(btn) ?? false;
      if (pressed !== prev) {
        this.prevVirtualState.set(btn, pressed);
        this.callbacks.onButtonChange(btn, pressed);
      }
    }

    for (const hk of HOTKEY_ACTIONS) {
      const pressed = this.isBindingPressed(gp, this.map.buttons[hk]);
      if (pressed) anyPressed = true;
      const prev = this.prevHotkeyState.get(hk) ?? false;
      if (pressed !== prev) {
        this.prevHotkeyState.set(hk, pressed);
        this.callbacks.onHotkeyPress(hk, pressed);
      }
    }

    // Safe TV/Controller Menu Combo 1: L3 + R3 pressed together (avoids Android TV Home exit)
    const stickCombo = Boolean(
      (gp.buttons[10]?.pressed || (gp.buttons[10]?.value ?? 0) > 0.5) &&
        (gp.buttons[11]?.pressed || (gp.buttons[11]?.value ?? 0) > 0.5),
    );
    if (stickCombo && !this.prevStickCombo) {
      anyPressed = true;
      this.callbacks.onHotkeyPress('OPEN_MENU', true);
    }
    this.prevStickCombo = stickCombo;

    // Safe TV/Controller Menu Combo 2: Hold Select + Start together for 550ms (works on retro pads without L3/R3)
    const selectDown = this.isBindingPressed(gp, this.map.buttons.SELECT) || Boolean(gp.buttons[8]?.pressed);
    const startDown = this.isBindingPressed(gp, this.map.buttons.START) || Boolean(gp.buttons[9]?.pressed);
    if (selectDown && startDown) {
      const now = performance.now();
      if (this.startSelectHoldStart === null) {
        this.startSelectHoldStart = now;
      } else if (!this.startSelectComboFired && now - this.startSelectHoldStart >= 550) {
        this.startSelectComboFired = true;
        this.callbacks.onHotkeyPress('OPEN_MENU', true);
      }
    } else {
      this.startSelectHoldStart = null;
      this.startSelectComboFired = false;
    }

    if (anyPressed) {
      this.callbacks.onAnyInput?.();
    }
  }
}

export function formatGamepadBinding(binding?: GamepadBinding): string {
  if (!binding) return 'Unbound';
  if (binding.type === 'axis') {
    return `Axis ${binding.index} ${binding.direction === -1 ? '-' : '+'}`;
  }
  const standardLabels: Record<number, string> = {
    0: 'A / Cross (B0)',
    1: 'B / Circle (B1)',
    2: 'X / Square (B2)',
    3: 'Y / Triangle (B3)',
    4: 'LB / L1 (B4)',
    5: 'RB / R1 (B5)',
    6: 'LT / L2 (B6)',
    7: 'RT / R2 (B7)',
    8: 'Back / Share (B8)',
    9: 'Start / Options (B9)',
    10: 'L3 (B10)',
    11: 'R3 (B11)',
    12: 'D-Pad Up (B12)',
    13: 'D-Pad Down (B13)',
    14: 'D-Pad Left (B14)',
    15: 'D-Pad Right (B15)',
    16: 'Home / Guide (B16)',
  };
  return standardLabels[binding.index] || `Button ${binding.index}`;
}
