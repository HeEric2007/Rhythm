export interface LaneInputHandlers {
  /** `perfMs` is when the key went down, on the performance.now() timeline. */
  press(lane: number, perfMs: number): void;
  release(lane: number, perfMs: number): void;
}

export interface LaneInputOptions extends LaneInputHandlers {
  keys: readonly string[];
  touchTarget: HTMLElement;
  /** Defaults to window. */
  keyTarget?: EventTarget;
}

const MAX_POINTERS = 12;
/** Touches above this share of the target are left to the UI. */
const TOUCH_TOP = 0.25;
const CONTROLS = 'button, a, input, select, textarea, [role="button"]';

/** Turns keys and fingers into lane presses. A lane is down while anything holds it. */
export class LaneInput {
  /** While false every event is left alone, so that menus can use the same keys. */
  enabled = true;
  private keys: string[] = [];
  private readonly options: LaneInputOptions;
  private readonly keyTarget: EventTarget;
  private readonly keyDown = new Uint8Array(4);
  private readonly holders = new Int32Array(4);
  private readonly pointerId = new Int32Array(MAX_POINTERS).fill(-1);
  private readonly pointerLane = new Int32Array(MAX_POINTERS);
  // Cached so that a touch never forces a layout.
  private left = 0;
  private top = 0;
  private width = 1;
  private height = 1;
  private stageLeft = 0;
  private laneWidth = 1;
  private readonly previousTouchAction: string;

  constructor(options: LaneInputOptions) {
    this.options = options;
    this.keyTarget = options.keyTarget ?? window;
    this.setKeys(options.keys);
    const { touchTarget } = options;
    this.previousTouchAction = touchTarget.style.touchAction;
    touchTarget.style.touchAction = 'none';
    this.keyTarget.addEventListener('keydown', this.onKeyDown as EventListener);
    this.keyTarget.addEventListener('keyup', this.onKeyUp as EventListener);
    this.keyTarget.addEventListener('blur', this.releaseAll);
    this.keyTarget.addEventListener('pointerup', this.onPointerEnd as EventListener);
    this.keyTarget.addEventListener('pointercancel', this.onPointerEnd as EventListener);
    touchTarget.addEventListener('pointerdown', this.onPointerDown as EventListener);
    touchTarget.addEventListener('touchstart', this.onTouchStart as EventListener, { passive: false });
    touchTarget.addEventListener('contextmenu', this.onContextMenu);
  }

  destroy(): void {
    const { touchTarget } = this.options;
    touchTarget.style.touchAction = this.previousTouchAction;
    this.keyTarget.removeEventListener('keydown', this.onKeyDown as EventListener);
    this.keyTarget.removeEventListener('keyup', this.onKeyUp as EventListener);
    this.keyTarget.removeEventListener('blur', this.releaseAll);
    this.keyTarget.removeEventListener('pointerup', this.onPointerEnd as EventListener);
    this.keyTarget.removeEventListener('pointercancel', this.onPointerEnd as EventListener);
    touchTarget.removeEventListener('pointerdown', this.onPointerDown as EventListener);
    touchTarget.removeEventListener('touchstart', this.onTouchStart as EventListener);
    touchTarget.removeEventListener('contextmenu', this.onContextMenu);
  }

  setKeys(keys: readonly string[]): void {
    this.releaseAll();
    this.keys = [...keys];
  }

  isDown(lane: number): boolean {
    return this.holders[lane] > 0;
  }

  /** CSS px: the touch target in client coordinates and the drawn highway. */
  setBounds(left: number, top: number, width: number, height: number, stageLeft: number, laneWidth: number): void {
    this.left = left;
    this.top = top;
    this.width = width;
    this.height = height;
    this.stageLeft = stageLeft;
    this.laneWidth = laneWidth;
  }

  readonly releaseAll = (): void => {
    this.keyDown.fill(0);
    this.pointerId.fill(-1);
    for (let lane = 0; lane < 4; lane++) {
      if (this.holders[lane] === 0) continue;
      this.holders[lane] = 0;
      this.options.release(lane, performance.now());
    }
  };

  private down(lane: number, e: Event): void {
    this.holders[lane]++;
    this.options.press(lane, eventTime(e));
  }

  private up(lane: number, e: Event): void {
    if (this.holders[lane] > 0 && --this.holders[lane] === 0) this.options.release(lane, eventTime(e));
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const lane = this.keys.indexOf(e.code);
    if (!this.enabled || lane < 0 || this.hasModifier(e)) return;
    e.preventDefault();
    if (e.repeat || this.keyDown[lane]) return;
    this.keyDown[lane] = 1;
    this.down(lane, e);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    const lane = this.keys.indexOf(e.code);
    if (lane >= 0 && this.keyDown[lane]) {
      e.preventDefault();
      this.keyDown[lane] = 0;
      this.up(lane, e);
    }
    // macOS sends no keyup for letters released while Command is down.
    if (e.key === 'Meta') {
      for (let l = 0; l < 4; l++) {
        if (!this.keyDown[l]) continue;
        this.keyDown[l] = 0;
        this.up(l, e);
      }
    }
  };

  private hasModifier(e: KeyboardEvent): boolean {
    return (
      (e.ctrlKey && !this.mapped('Control')) ||
      (e.metaKey && !this.mapped('Meta')) ||
      (e.altKey && !this.mapped('Alt'))
    );
  }

  private mapped(prefix: string): boolean {
    for (let l = 0; l < 4; l++) if (this.keys[l].startsWith(prefix)) return true;
    return false;
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled || isControl(e) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    let lane: number;
    if (e.pointerType === 'mouse') {
      lane = Math.floor((e.clientX - this.stageLeft) / this.laneWidth);
      if (lane < 0 || lane > 3) return;
    } else {
      if (e.clientY - this.top < this.height * TOUCH_TOP) return;
      // A wide highway is its own guide; a narrow one leaves the thumbs too little room.
      const drawn = this.laneWidth * 4 > this.width * 0.55;
      const at = drawn ? (e.clientX - this.stageLeft) / this.laneWidth : ((e.clientX - this.left) / this.width) * 4;
      lane = Math.min(3, Math.max(0, Math.floor(at)));
    }
    const slot = this.pointerId.indexOf(-1);
    if (slot < 0) return;
    this.pointerId[slot] = e.pointerId;
    this.pointerLane[slot] = lane;
    this.down(lane, e);
  };

  private readonly onPointerEnd = (e: PointerEvent): void => {
    const slot = this.pointerId.indexOf(e.pointerId);
    if (slot < 0) return;
    this.pointerId[slot] = -1;
    this.up(this.pointerLane[slot], e);
  };

  /** Stops iOS from zooming, selecting or synthesising clicks. */
  private readonly onTouchStart = (e: TouchEvent): void => {
    if (!isControl(e) && e.cancelable) e.preventDefault();
  };

  private readonly onContextMenu = (e: Event): void => {
    if (!isControl(e)) e.preventDefault();
  };
}

function isControl(e: Event): boolean {
  const el = e.target as Element | null;
  return typeof el?.closest === 'function' && el.closest(CONTROLS) !== null;
}

/** Some browsers have used other time bases; fall back to now when implausible. */
export function eventTime(e: Event): number {
  const now = performance.now();
  const ts = e.timeStamp;
  return ts > now + 1 || ts < now - 1000 ? now : ts;
}
