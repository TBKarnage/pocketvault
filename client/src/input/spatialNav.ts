export type NavDirection = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  'a[href]',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
  '[data-nav-item="true"]',
].join(', ');

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  if (el.closest('[data-nav-skip="true"], [aria-hidden="true"], [inert]')) {
    return false;
  }
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return false;
  }
  if (style.pointerEvents === 'none' && el.getAttribute('data-nav-item') !== 'true') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width >= 2 && rect.height >= 2;
}

/**
 * Returns the topmost active modal/drawer/popover navigation scope, or document.body.
 */
export function getActiveNavScope(): HTMLElement {
  const scopes = Array.from(
    document.querySelectorAll<HTMLElement>('[data-nav-scope="modal"], [role="dialog"][aria-modal="true"]'),
  ).filter((el) => {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 2 && rect.height >= 2;
  });

  if (scopes.length > 0) {
    return scopes[scopes.length - 1];
  }
  return document.body;
}

export function getFocusableElements(scope: HTMLElement = getActiveNavScope()): HTMLElement[] {
  const nodes = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter(isElementVisible);
}

export function isTextEditableElement(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) {
    const t = el.type.toLowerCase();
    return ['text', 'search', 'email', 'password', 'url', 'tel', 'number'].includes(t);
  }
  return false;
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  if (descriptor?.set) {
    descriptor.set.call(input, value);
  } else {
    input.value = value;
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export function adjustRangeInput(input: HTMLInputElement, direction: 'LEFT' | 'RIGHT'): void {
  const min = input.min !== '' ? Number(input.min) : 0;
  const max = input.max !== '' ? Number(input.max) : 100;
  const current = Number(input.value || min);
  const rawStep = input.step && input.step !== 'any' ? Number(input.step) : NaN;
  const range = Math.max(1, max - min);
  const step = Number.isFinite(rawStep) && rawStep > 0 ? Math.max(rawStep, Math.round(range / 20)) : Math.max(1, Math.round(range / 20));
  const delta = direction === 'RIGHT' ? step : -step;
  const next = Math.min(max, Math.max(min, current + delta));
  if (next !== current) {
    setNativeInputValue(input, String(next));
  }
}

export function scrollElementIntoView(el: HTMLElement, isTvMode: boolean): void {
  try {
    el.scrollIntoView({
      behavior: 'smooth',
      block: isTvMode ? 'center' : 'nearest',
      inline: 'nearest',
    });
  } catch {
    el.scrollIntoView();
  }
}

export function focusInitialElement(
  scope: HTMLElement = getActiveNavScope(),
  isTvMode = false,
): HTMLElement | null {
  const candidates = getFocusableElements(scope);
  if (candidates.length === 0) return null;

  const auto = candidates.find((el) => el.getAttribute('data-nav-autofocus') === 'true');
  const primary =
    auto ??
    candidates.find((el) => Boolean(el.closest('[data-nav-primary="true"]'))) ??
    candidates[0];

  primary.focus({ preventScroll: true });
  scrollElementIntoView(primary, isTvMode);
  return primary;
}

export function moveSpatialFocus(
  direction: NavDirection,
  isTvMode: boolean,
): HTMLElement | null {
  const scope = getActiveNavScope();
  const candidates = getFocusableElements(scope);
  if (candidates.length === 0) return null;

  const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!current || !scope.contains(current) || !candidates.includes(current)) {
    return focusInitialElement(scope, isTvMode);
  }

  // Range slider: Left / Right adjusts slider value cleanly
  if (
    current instanceof HTMLInputElement &&
    current.type === 'range' &&
    (direction === 'LEFT' || direction === 'RIGHT')
  ) {
    adjustRangeInput(current, direction);
    return current;
  }

  const curRect = current.getBoundingClientRect();
  const cx = curRect.left + curRect.width / 2;
  const cy = curRect.top + curRect.height / 2;
  const curGroup = current.closest<HTMLElement>('[data-nav-group]');
  const curGroupAxis = curGroup?.getAttribute('data-nav-group-axis');

  let bestEl: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestSameRowEl: HTMLElement | null = null;
  let bestSameRowScore = Number.POSITIVE_INFINITY;

  for (const el of candidates) {
    if (el === current) continue;
    const r = el.getBoundingClientRect();
    const tx = r.left + r.width / 2;
    const ty = r.top + r.height / 2;

    let inDirection = false;
    let dPrimary = 0;
    let dCross = 0;
    let centerCross = 0;

    if (direction === 'UP') {
      inDirection = r.bottom <= curRect.top + 8 || (ty < cy - 4 && r.top < curRect.top - 2);
      if (!inDirection) continue;
      dPrimary = Math.max(0, curRect.top - r.bottom);
      if (dPrimary === 0) dPrimary = Math.max(1, cy - ty) * 0.5;
      const overlap = Math.min(curRect.right, r.right) - Math.max(curRect.left, r.left);
      dCross =
        overlap > 0
          ? 0
          : Math.min(Math.abs(r.left - curRect.right), Math.abs(curRect.left - r.right));
      centerCross = Math.abs(tx - cx) * 0.18;
    } else if (direction === 'DOWN') {
      inDirection = r.top >= curRect.bottom - 8 || (ty > cy + 4 && r.bottom > curRect.bottom + 2);
      if (!inDirection) continue;
      dPrimary = Math.max(0, r.top - curRect.bottom);
      if (dPrimary === 0) dPrimary = Math.max(1, ty - cy) * 0.5;
      const overlap = Math.min(curRect.right, r.right) - Math.max(curRect.left, r.left);
      dCross =
        overlap > 0
          ? 0
          : Math.min(Math.abs(r.left - curRect.right), Math.abs(curRect.left - r.right));
      centerCross = Math.abs(tx - cx) * 0.18;
    } else if (direction === 'LEFT') {
      inDirection = r.right <= curRect.left + 8 || (tx < cx - 4 && r.left < curRect.left - 2);
      if (!inDirection) continue;
      dPrimary = Math.max(0, curRect.left - r.right);
      if (dPrimary === 0) dPrimary = Math.max(1, cx - tx) * 0.5;
      const overlap = Math.min(curRect.bottom, r.bottom) - Math.max(curRect.top, r.top);
      dCross =
        overlap > 0
          ? 0
          : Math.min(Math.abs(r.top - curRect.bottom), Math.abs(curRect.top - r.bottom));
      centerCross = Math.abs(ty - cy) * 0.18;
    } else {
      inDirection = r.left >= curRect.right - 8 || (tx > cx + 4 && r.right > curRect.right + 2);
      if (!inDirection) continue;
      dPrimary = Math.max(0, r.left - curRect.right);
      if (dPrimary === 0) dPrimary = Math.max(1, tx - cx) * 0.5;
      const overlap = Math.min(curRect.bottom, r.bottom) - Math.max(curRect.top, r.top);
      dCross =
        overlap > 0
          ? 0
          : Math.min(Math.abs(r.top - curRect.bottom), Math.abs(curRect.top - r.bottom));
      centerCross = Math.abs(ty - cy) * 0.18;
    }

    let score = dPrimary + dCross * 2.6 + centerCross;

    const sameGroup = Boolean(curGroup && el.closest('[data-nav-group]') === curGroup);
    if (sameGroup && dCross <= 28) {
      score *= 0.72;
    }

    // For horizontal navigation inside a horizontal strip/row, keep movement strictly on-row when possible
    if (
      (direction === 'LEFT' || direction === 'RIGHT') &&
      sameGroup &&
      (curGroupAxis === 'x' || dCross === 0)
    ) {
      if (score < bestSameRowScore) {
        bestSameRowScore = score;
        bestSameRowEl = el;
      }
    }

    // Penalize huge vertical jump on LEFT/RIGHT so moving horizontally stays predictable
    if ((direction === 'LEFT' || direction === 'RIGHT') && dCross > Math.max(40, curRect.height * 0.75)) {
      score += 1200 + dCross * 4;
    }

    if (score < bestScore) {
      bestScore = score;
      bestEl = el;
    }
  }

  const chosen = bestSameRowEl ?? bestEl;
  if (chosen) {
    chosen.focus({ preventScroll: true });
    scrollElementIntoView(chosen, isTvMode);
    return chosen;
  }

  // Edge fallback: gently scroll container if user pushes past visible top/bottom
  if (direction === 'UP' || direction === 'DOWN') {
    scrollActiveContainer(direction === 'DOWN' ? 180 : -180);
  }
  return null;
}

export function activateFocusedElement(isTvMode: boolean): boolean {
  const scope = getActiveNavScope();
  const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  if (!current || !scope.contains(current)) {
    focusInitialElement(scope, isTvMode);
    return true;
  }

  if (current instanceof HTMLSelectElement) {
    const nextIdx = (current.selectedIndex + 1) % Math.max(1, current.options.length);
    current.selectedIndex = nextIdx;
    current.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  if (isTextEditableElement(current)) {
    current.focus();
    try {
      current.select?.();
    } catch {
      // ignore
    }
    return true;
  }

  current.setAttribute('data-nav-pressed', 'true');
  window.setTimeout(() => {
    current.removeAttribute('data-nav-pressed');
  }, 140);
  current.click();
  return true;
}

export function scrollActiveContainer(deltaY: number): void {
  const scope = getActiveNavScope();
  const findScrollable = (root: HTMLElement): HTMLElement | null => {
    if (root !== document.body && root.scrollHeight > root.clientHeight + 4) {
      const style = window.getComputedStyle(root);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') return root;
    }
    const candidates = root.querySelectorAll<HTMLElement>('[class*="overflow-y-auto"], [class*="overflow-auto"]');
    for (const el of candidates) {
      if (el.scrollHeight > el.clientHeight + 4) return el;
    }
    return null;
  };

  const target = findScrollable(scope);
  if (target) {
    target.scrollBy({ top: deltaY, behavior: 'smooth' });
  } else {
    window.scrollBy({ top: deltaY, behavior: 'smooth' });
  }
}
