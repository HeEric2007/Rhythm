export interface Screen {
  el: HTMLElement;
  /** Runs once the element is in the document. */
  enter?(): void;
  leave?(): void;
}

let root: HTMLElement;
let current: Screen | null = null;

export const mountNav = (el: HTMLElement): void => void (root = el);

export function go(next: Screen): void {
  const swap = (): void => {
    current?.leave?.();
    current = next;
    root.replaceChildren(next.el);
    window.scrollTo(0, 0);
    next.enter?.();
  };
  // The first paint has nothing to fade from.
  if (!current || !document.startViewTransition || reducedMotion()) swap();
  else {
    const fade = document.startViewTransition(swap);
    // Both reject when the next change comes before the fade has begun. The swap itself still happens.
    fade.ready.catch(() => {});
    fade.finished.catch(() => {});
  }
}

const osReduced = matchMedia('(prefers-reduced-motion: reduce)');
let override: boolean | null = null;

export const reducedMotion = (): boolean => override ?? osReduced.matches;

export function setMotionOverride(value: boolean | null): void {
  override = value;
  document.documentElement.dataset.motion = reducedMotion() ? 'reduced' : 'full';
}
osReduced.addEventListener('change', () => setMotionOverride(override));
