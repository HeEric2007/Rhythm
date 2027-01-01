import { BACKGROUNDS, EFFECTS, HIT_SOUNDS, SKINS, type Settings } from '../types.ts';
import { DEFAULT_COLORS, sanitizeColors } from './colors.ts';
import { DEFAULT_SHAPE, sanitizeShape } from './layout.ts';
import { readJson, writeJson } from './storage.ts';

const KEY = 'rhythm.settings';

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  keys: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'] as Settings['keys'],
  approachMs: 750,
  audioOffsetMs: 0,
  visualOffsetMs: 0,
  musicVolume: 0.8,
  hitVolume: 0.5,
  view: 'stage',
  scroll: 'down',
  stageLight: 0.7,
  colors: DEFAULT_COLORS,
  skin: 'circle',
  skinTint: true,
  hitSound: 'tick',
  layout: DEFAULT_SHAPE,
  effect: 'sparks',
  background: 'concert',
  backgroundDim: 0.5,
  reducedMotion: null,
  showFps: false,
  health: false,
  fever: true,
  ghost: true,
});

/** Players set a speed, where 1 is the default; the game works with the time a note is visible. */
export const speedOf = (approachMs: number): number => DEFAULT_SETTINGS.approachMs / approachMs;
export const approachFor = (speed: number): number => Math.round(DEFAULT_SETTINGS.approachMs / speed);

let current: Settings | null = null;
const listeners = new Set<(settings: Settings) => void>();

/** Fields of `raw` that are usable, clamped; everything else comes from `base`. */
export function sanitizeSettings(raw: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (key: keyof Settings, min: number, max: number): number => {
    const v = r[key];
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : (base[key] as number);
  };
  const one = <T extends string>(value: unknown, known: readonly T[], fallback: T): T => (known.includes(value as T) ? (value as T) : fallback);
  return {
    keys: validKeys(r.keys) ? ([...r.keys] as Settings['keys']) : ([...base.keys] as Settings['keys']),
    // The default of the first version, made for a steeper camera, is too slow for this one.
    approachMs: r.view === '3d' && r.approachMs === 900 ? base.approachMs : num('approachMs', 300, 2000),
    audioOffsetMs: num('audioOffsetMs', -500, 500),
    visualOffsetMs: num('visualOffsetMs', -500, 500),
    musicVolume: num('musicVolume', 0, 1),
    hitVolume: num('hitVolume', 0, 1),
    view: r.view === 'stage' || r.view === 'flat' ? r.view : base.view,
    scroll: r.scroll === 'down' || r.scroll === 'up' ? r.scroll : base.scroll,
    stageLight: num('stageLight', 0, 1),
    colors: sanitizeColors(r.colors, base.colors),
    skin: one(r.skin, SKINS, base.skin),
    skinTint: typeof r.skinTint === 'boolean' ? r.skinTint : base.skinTint,
    hitSound: one(r.hitSound, HIT_SOUNDS, base.hitSound),
    layout: sanitizeShape(r.layout, base.layout),
    effect: one(r.effect, EFFECTS, base.effect),
    background: one(r.background, BACKGROUNDS, base.background),
    backgroundDim: num('backgroundDim', 0, 1),
    reducedMotion:
      r.reducedMotion === null || typeof r.reducedMotion === 'boolean' ? r.reducedMotion : base.reducedMotion,
    showFps: typeof r.showFps === 'boolean' ? r.showFps : base.showFps,
    health: typeof r.health === 'boolean' ? r.health : base.health,
    fever: typeof r.fever === 'boolean' ? r.fever : base.fever,
    ghost: typeof r.ghost === 'boolean' ? r.ghost : base.ghost,
  };
}

function validKeys(value: unknown): value is Settings['keys'] {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((k) => typeof k === 'string' && k.length > 0 && k.length <= 32) &&
    new Set(value).size === 4
  );
}

/** Same object until something changes, so it is cheap to call often. Do not mutate it. */
export function getSettings(): Settings {
  return (current ??= sanitizeSettings(readJson(KEY)));
}

/** Invalid fields in the patch are ignored (they keep their present value). */
export function updateSettings(patch: Partial<Settings>): Settings {
  current = sanitizeSettings({ ...getSettings(), ...patch }, getSettings());
  writeJson(KEY, current);
  notify(current);
  return current;
}

/** Called on every change, including changes made in another tab. Returns the unsubscribe function. */
export function onSettings(cb: (settings: Settings) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function notify(settings: Settings): void {
  for (const cb of [...listeners]) cb(settings);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY && event.key !== null) return;
    current = sanitizeSettings(readJson(KEY));
    notify(current);
  });
}
