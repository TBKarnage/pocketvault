import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import { useAppStore, type InputMode } from '../store/useAppStore';
import { resolveTvMode } from './tvDetection';
import {
  activateFocusedElement,
  focusInitialElement,
  getActiveNavScope,
  isTextEditableElement,
  moveSpatialFocus,
  scrollActiveContainer,
  type NavDirection,
} from './spatialNav';

export type NavShortcutAction = 'X' | 'Y' | 'LB' | 'RB' | 'START';

interface HandlerEntry {
  id: number;
  fn: () => void;
}

interface SpatialNavContextValue {
  isTvMode: boolean;
  inputMode: InputMode;
  connectedGamepadName: string | null;
  setEmulatorGameplayActive: (active: boolean) => void;
  setGamepadCaptureActive: (active: boolean) => void;
  registerBackHandler: (fn: () => void) => () => void;
  registerActionHandler: (action: NavShortcutAction, fn: () => void) => () => void;
  focusCurrentScope: () => void;
}

const SpatialNavContext = createContext<SpatialNavContextValue | null>(null);

const STICK_DEADZONE = 0.48;
const RIGHT_STICK_DEADZONE = 0.28;
const REPEAT_INITIAL_MS = 340;
const REPEAT_INTERVAL_MS = 105;

function getFirstConnectedGamepad(): Gamepad | null {
  const pads = navigator.getGamepads?.() ?? [];
  for (const gp of pads) {
    if (gp && gp.connected) return gp;
  }
  return null;
}

function isBtnDown(gp: Gamepad, idx: number): boolean {
  const b = gp.buttons[idx];
  return Boolean(b && (b.pressed || b.value > 0.55));
}

export function SpatialNavProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const tvModePreference = useAppStore((s) => s.tvModePreference);
  const inputMode = useAppStore((s) => s.inputMode);
  const setInputMode = useAppStore((s) => s.setInputMode);
  const connectedGamepadName = useAppStore((s) => s.connectedGamepadName);
  const setConnectedGamepadName = useAppStore((s) => s.setConnectedGamepadName);
  const addToast = useAppStore((s) => s.addToast);

  const isTvMode = useMemo(() => resolveTvMode(tvModePreference), [tvModePreference]);

  const isTvModeRef = useRef(isTvMode);
  isTvModeRef.current = isTvMode;
  const inputModeRef = useRef(inputMode);
  inputModeRef.current = inputMode;

  const emulatorGameplayActiveRef = useRef(false);
  const gamepadCaptureActiveRef = useRef(false);
  const nextHandlerIdRef = useRef(1);
  const backStackRef = useRef<HandlerEntry[]>([]);
  const actionStacksRef = useRef<Record<NavShortcutAction, HandlerEntry[]>>({
    X: [],
    Y: [],
    LB: [],
    RB: [],
    START: [],
  });

  // Track recent gamepad UI actions so Android TV synthetic key mirrors do not double-fire
  const lastGamepadEventRef = useRef<{ time: number; kind: 'dir' | 'confirm' | 'back' }>({
    time: 0,
    kind: 'dir',
  });
  const gamepadConnectedRef = useRef(false);
  const knownPadIdsRef = useRef<Set<number>>(new Set());

  const setEmulatorGameplayActive = useCallback((active: boolean) => {
    emulatorGameplayActiveRef.current = active;
  }, []);

  const setGamepadCaptureActive = useCallback((active: boolean) => {
    gamepadCaptureActiveRef.current = active;
  }, []);

  const registerBackHandler = useCallback((fn: () => void) => {
    const id = nextHandlerIdRef.current++;
    backStackRef.current.push({ id, fn });
    return () => {
      backStackRef.current = backStackRef.current.filter((entry) => entry.id !== id);
    };
  }, []);

  const registerActionHandler = useCallback((action: NavShortcutAction, fn: () => void) => {
    const id = nextHandlerIdRef.current++;
    actionStacksRef.current[action].push({ id, fn });
    return () => {
      actionStacksRef.current[action] = actionStacksRef.current[action].filter(
        (entry) => entry.id !== id,
      );
    };
  }, []);

  const focusCurrentScope = useCallback(() => {
    window.requestAnimationFrame(() => {
      focusInitialElement(getActiveNavScope(), isTvModeRef.current);
    });
  }, []);

  const invokeBack = useCallback(() => {
    const active = document.activeElement;
    if (isTextEditableElement(active)) {
      active.blur();
      return;
    }
    const stack = backStackRef.current;
    if (stack.length > 0) {
      stack[stack.length - 1].fn();
    }
  }, []);

  const invokeAction = useCallback((action: NavShortcutAction) => {
    const stack = actionStacksRef.current[action];
    if (stack.length > 0) {
      stack[stack.length - 1].fn();
    }
  }, []);

  // Sync HTML dataset attributes for CSS focus rings & TV overscan styling
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.tvMode = isTvMode ? 'true' : 'false';
    root.dataset.navMode = inputMode;
  }, [inputMode, isTvMode]);

  // If TV mode turns on while in pointer mode, switch to remote focus highlights immediately
  useEffect(() => {
    if (isTvMode && inputModeRef.current === 'pointer') {
      setInputMode('remote');
      window.requestAnimationFrame(() => {
        focusInitialElement(getActiveNavScope(), true);
      });
    }
  }, [isTvMode, setInputMode]);

  // Auto-focus first item on route transitions when browsing with controller/remote/TV
  useEffect(() => {
    if (location.pathname.startsWith('/play/')) return;
    if (isTvModeRef.current || inputModeRef.current !== 'pointer') {
      const timer = window.setTimeout(() => {
        if (!emulatorGameplayActiveRef.current) {
          focusInitialElement(getActiveNavScope(), isTvModeRef.current);
        }
      }, 90);
      return () => window.clearTimeout(timer);
    }
  }, [location.pathname]);

  // Modal/Drawer scope observer: auto-focus on open and restore previous focus on close
  useEffect(() => {
    const focusRestoreStack: Array<{ scope: HTMLElement; prev: HTMLElement | null }> = [];
    let lastTopScope: HTMLElement = getActiveNavScope();

    const syncScopes = () => {
      const top = getActiveNavScope();
      if (top === lastTopScope) return;

      const isModal = top !== document.body;
      if (isModal) {
        const existingIdx = focusRestoreStack.findIndex((item) => item.scope === top);
        if (existingIdx === -1) {
          const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          focusRestoreStack.push({ scope: top, prev });
        }
        lastTopScope = top;
        if (isTvModeRef.current || inputModeRef.current !== 'pointer') {
          window.requestAnimationFrame(() => {
            if (getActiveNavScope() === top && !top.contains(document.activeElement)) {
              focusInitialElement(top, isTvModeRef.current);
            }
          });
        }
      } else {
        lastTopScope = top;
        while (focusRestoreStack.length > 0) {
          const popped = focusRestoreStack.pop()!;
          if (popped.prev && document.body.contains(popped.prev)) {
            if (isTvModeRef.current || inputModeRef.current !== 'pointer') {
              window.requestAnimationFrame(() => {
                popped.prev?.focus({ preventScroll: true });
              });
            }
            break;
          }
        }
      }
    };

    const observer = new MutationObserver(syncScopes);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  // Global pointer listener to switch back to pointer mode cleanly on real mouse/touch use
  useEffect(() => {
    let lastX = -1;
    let lastY = -1;

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || e.pointerType === 'touch' || e.pointerType === 'pen') {
        if (!isTvModeRef.current && inputModeRef.current !== 'pointer') {
          setInputMode('pointer');
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      if (lastX >= 0 && Math.hypot(e.clientX - lastX, e.clientY - lastY) > 16) {
        if (!isTvModeRef.current && inputModeRef.current !== 'pointer') {
          setInputMode('pointer');
        }
      }
      lastX = e.clientX;
      lastY = e.clientY;
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [setInputMode]);

  // Global Gamepad hotplug + UI spatial navigation polling loop
  useEffect(() => {
    let rafId: number | null = null;
    let heldDir: NavDirection | null = null;
    let dirNextRepeatAt = 0;

    const prevButtons: Record<string, boolean> = {
      A: false,
      B: false,
      X: false,
      Y: false,
      LB: false,
      RB: false,
      START: false,
    };

    const syncConnectedState = (announceNew: boolean) => {
      const pads = navigator.getGamepads?.() ?? [];
      let activeName: string | null = null;
      const liveIndices = new Set<number>();

      for (const gp of pads) {
        if (gp && gp.connected) {
          liveIndices.add(gp.index);
          if (!activeName) activeName = gp.id;
          if (!knownPadIdsRef.current.has(gp.index)) {
            knownPadIdsRef.current.add(gp.index);
            if (announceNew && !emulatorGameplayActiveRef.current) {
              addToast({
                type: 'info',
                title: 'Controller Ready for Browsing',
                detail: `${gp.id} · D-Pad/Stick to move, A to select, B to go back`,
              });
            }
          }
        }
      }

      for (const idx of Array.from(knownPadIdsRef.current)) {
        if (!liveIndices.has(idx)) {
          knownPadIdsRef.current.delete(idx);
        }
      }

      gamepadConnectedRef.current = activeName !== null;
      if (useAppStore.getState().connectedGamepadName !== activeName) {
        setConnectedGamepadName(activeName);
        if (activeName && !emulatorGameplayActiveRef.current) {
          setInputMode('gamepad');
        }
      }
    };

    const onGamepadConnected = () => syncConnectedState(true);
    const onGamepadDisconnected = () => syncConnectedState(false);

    window.addEventListener('gamepadconnected', onGamepadConnected);
    window.addEventListener('gamepaddisconnected', onGamepadDisconnected);
    syncConnectedState(false);

    const tick = (now: number) => {
      const gp = getFirstConnectedGamepad();

      if (gp) {
        if (!gamepadConnectedRef.current || !knownPadIdsRef.current.has(gp.index)) {
          syncConnectedState(false);
        }

        // Only process UI spatial navigation when NOT in active emulator gameplay and NOT capturing a remap binding
        if (!emulatorGameplayActiveRef.current && !gamepadCaptureActiveRef.current) {
          const axX = gp.axes[0] ?? 0;
          const axY = gp.axes[1] ?? 0;
          const rStickY = gp.axes[3] ?? 0;

          let dir: NavDirection | null = null;
          if (isBtnDown(gp, 12) || axY < -STICK_DEADZONE) dir = 'UP';
          else if (isBtnDown(gp, 13) || axY > STICK_DEADZONE) dir = 'DOWN';
          else if (isBtnDown(gp, 14) || axX < -STICK_DEADZONE) dir = 'LEFT';
          else if (isBtnDown(gp, 15) || axX > STICK_DEADZONE) dir = 'RIGHT';

          if (dir !== heldDir) {
            heldDir = dir;
            if (dir) {
              if (inputModeRef.current !== 'gamepad') setInputMode('gamepad');
              lastGamepadEventRef.current = { time: now, kind: 'dir' };
              moveSpatialFocus(dir, isTvModeRef.current);
              dirNextRepeatAt = now + REPEAT_INITIAL_MS;
            }
          } else if (dir && now >= dirNextRepeatAt) {
            lastGamepadEventRef.current = { time: now, kind: 'dir' };
            moveSpatialFocus(dir, isTvModeRef.current);
            dirNextRepeatAt = now + REPEAT_INTERVAL_MS;
          }

          // Smooth Right-Stick scrolling
          if (Math.abs(rStickY) > RIGHT_STICK_DEADZONE) {
            scrollActiveContainer(rStickY * 22);
          }

          const aDown = isBtnDown(gp, 0);
          const bDown = isBtnDown(gp, 1);
          const xDown = isBtnDown(gp, 2);
          const yDown = isBtnDown(gp, 3);
          const lbDown = isBtnDown(gp, 4);
          const rbDown = isBtnDown(gp, 5);
          const startDown = isBtnDown(gp, 9);

          if (aDown && !prevButtons.A) {
            if (inputModeRef.current !== 'gamepad') setInputMode('gamepad');
            lastGamepadEventRef.current = { time: now, kind: 'confirm' };
            activateFocusedElement(isTvModeRef.current);
          }
          if (bDown && !prevButtons.B) {
            if (inputModeRef.current !== 'gamepad') setInputMode('gamepad');
            lastGamepadEventRef.current = { time: now, kind: 'back' };
            invokeBack();
          }
          if (xDown && !prevButtons.X) {
            if (inputModeRef.current !== 'gamepad') setInputMode('gamepad');
            invokeAction('X');
          }
          if (yDown && !prevButtons.Y) {
            if (inputModeRef.current !== 'gamepad') setInputMode('gamepad');
            invokeAction('Y');
          }
          if (lbDown && !prevButtons.LB) {
            if (inputModeRef.current !== 'gamepad') setInputMode('gamepad');
            invokeAction('LB');
          }
          if (rbDown && !prevButtons.RB) {
            if (inputModeRef.current !== 'gamepad') setInputMode('gamepad');
            invokeAction('RB');
          }
          if (startDown && !prevButtons.START) {
            if (inputModeRef.current !== 'gamepad') setInputMode('gamepad');
            invokeAction('START');
          }

          prevButtons.A = aDown;
          prevButtons.B = bDown;
          prevButtons.X = xDown;
          prevButtons.Y = yDown;
          prevButtons.LB = lbDown;
          prevButtons.RB = rbDown;
          prevButtons.START = startDown;
        } else {
          // While in gameplay or capture mode, mirror current button state so releasing into menu won't ghost-trigger
          heldDir = null;
          prevButtons.A = isBtnDown(gp, 0);
          prevButtons.B = isBtnDown(gp, 1);
          prevButtons.X = isBtnDown(gp, 2);
          prevButtons.Y = isBtnDown(gp, 3);
          prevButtons.LB = isBtnDown(gp, 4);
          prevButtons.RB = isBtnDown(gp, 5);
          prevButtons.START = isBtnDown(gp, 9);
        }
      } else {
        if (gamepadConnectedRef.current) {
          syncConnectedState(false);
        }
        heldDir = null;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('gamepadconnected', onGamepadConnected);
      window.removeEventListener('gamepaddisconnected', onGamepadDisconnected);
    };
  }, [addToast, invokeAction, invokeBack, setConnectedGamepadName, setInputMode]);

  // Global Keyboard & Google TV / Onn 4K Pro Remote spatial navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (emulatorGameplayActiveRef.current || gamepadCaptureActiveRef.current) {
        return;
      }

      const now = performance.now();
      const recentGamepad =
        gamepadConnectedRef.current && now - lastGamepadEventRef.current.time < 220;
      const liveGp = gamepadConnectedRef.current ? getFirstConnectedGamepad() : null;

      const key = e.key;
      const code = e.keyCode;
      const activeEl = document.activeElement;
      const inTextInput = isTextEditableElement(activeEl);

      // Map Android TV remote & standard arrow keys
      let dir: NavDirection | null = null;
      if (key === 'ArrowUp' || code === 19) dir = 'UP';
      else if (key === 'ArrowDown' || code === 20) dir = 'DOWN';
      else if (key === 'ArrowLeft' || code === 21) dir = 'LEFT';
      else if (key === 'ArrowRight' || code === 22) dir = 'RIGHT';

      if (dir) {
        const gpDirActive =
          liveGp !== null &&
          ((dir === 'UP' && (isBtnDown(liveGp, 12) || (liveGp.axes[1] ?? 0) < -STICK_DEADZONE)) ||
            (dir === 'DOWN' && (isBtnDown(liveGp, 13) || (liveGp.axes[1] ?? 0) > STICK_DEADZONE)) ||
            (dir === 'LEFT' && (isBtnDown(liveGp, 14) || (liveGp.axes[0] ?? 0) < -STICK_DEADZONE)) ||
            (dir === 'RIGHT' && (isBtnDown(liveGp, 15) || (liveGp.axes[0] ?? 0) > STICK_DEADZONE)));
        if (gpDirActive || (recentGamepad && lastGamepadEventRef.current.kind === 'dir')) {
          e.preventDefault();
          return;
        }
        // Allow left/right cursor movement inside text inputs, but let up/down escape cleanly
        if (inTextInput && (dir === 'LEFT' || dir === 'RIGHT')) {
          return;
        }
        // Native select element should handle its own up/down when open unless in TV mode
        if (activeEl instanceof HTMLSelectElement) {
          return;
        }
        e.preventDefault();
        if (inTextInput && (dir === 'UP' || dir === 'DOWN')) {
          activeEl.blur();
        }
        if (inputModeRef.current === 'pointer') {
          setInputMode('remote');
        }
        moveSpatialFocus(dir, isTvModeRef.current);
        return;
      }

      // Android TV D-Pad Center / Select key (keyCode 23)
      const isAndroidSelect = key === 'Select' || key === 'DPadCenter' || code === 23;
      if (isAndroidSelect || key === 'Enter' || key === 'NumpadEnter') {
        const gpConfirmActive = liveGp !== null && isBtnDown(liveGp, 0);
        if (gpConfirmActive || (recentGamepad && lastGamepadEventRef.current.kind === 'confirm')) {
          e.preventDefault();
          return;
        }
        if (isAndroidSelect) {
          e.preventDefault();
          if (inputModeRef.current === 'pointer') setInputMode('remote');
          activateFocusedElement(isTvModeRef.current);
          return;
        }
        // For Enter on non-button/non-link/non-input elements (or when nothing is focused)
        if (
          !inTextInput &&
          !(activeEl instanceof HTMLButtonElement) &&
          !(activeEl instanceof HTMLAnchorElement) &&
          !(activeEl instanceof HTMLSelectElement)
        ) {
          e.preventDefault();
          if (inputModeRef.current === 'pointer') setInputMode('remote');
          activateFocusedElement(isTvModeRef.current);
        }
        return;
      }

      // Back / Escape / Google TV Remote Back button
      const isBackKey =
        key === 'Escape' ||
        key === 'GoBack' ||
        key === 'BrowserBack' ||
        code === 4 ||
        code === 10009 ||
        (key === 'Backspace' && !inTextInput);

      if (isBackKey) {
        const gpBackActive = liveGp !== null && isBtnDown(liveGp, 1);
        if (gpBackActive || (recentGamepad && lastGamepadEventRef.current.kind === 'back')) {
          e.preventDefault();
          return;
        }
        if (inTextInput && key === 'Escape') {
          e.preventDefault();
          activeEl.blur();
          return;
        }
        if (backStackRef.current.length > 0 || key === 'GoBack' || key === 'BrowserBack' || code === 4) {
          e.preventDefault();
          invokeBack();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [invokeBack, setInputMode]);

  const value = useMemo<SpatialNavContextValue>(
    () => ({
      isTvMode,
      inputMode,
      connectedGamepadName,
      setEmulatorGameplayActive,
      setGamepadCaptureActive,
      registerBackHandler,
      registerActionHandler,
      focusCurrentScope,
    }),
    [
      connectedGamepadName,
      focusCurrentScope,
      inputMode,
      isTvMode,
      registerActionHandler,
      registerBackHandler,
      setEmulatorGameplayActive,
      setGamepadCaptureActive,
    ],
  );

  return <SpatialNavContext.Provider value={value}>{children}</SpatialNavContext.Provider>;
}

export function useSpatialNav(): SpatialNavContextValue {
  const ctx = useContext(SpatialNavContext);
  if (!ctx) {
    throw new Error('useSpatialNav must be used within SpatialNavProvider');
  }
  return ctx;
}

export function useNavBackHandler(handler: () => void, enabled = true): void {
  const { registerBackHandler } = useSpatialNav();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return registerBackHandler(() => handlerRef.current());
  }, [enabled, registerBackHandler]);
}

export function useNavAction(
  action: NavShortcutAction,
  handler: () => void,
  enabled = true,
): void {
  const { registerActionHandler } = useSpatialNav();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return registerActionHandler(action, () => handlerRef.current());
  }, [action, enabled, registerActionHandler]);
}
