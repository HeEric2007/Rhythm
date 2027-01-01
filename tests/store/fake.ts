import { vi } from 'vitest';
import type { PlayResult } from '../../src/types.ts';

/** A localStorage of its own, and modules that have not read it yet. */
export function freshStorage(): Map<string, string> {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) });
  vi.resetModules();
  return saved;
}

export const result = (extra: Partial<PlayResult> = {}): PlayResult => ({
  trackId: 'yt:aqz-KE-bpKQ', difficulty: 'normal', score: 850_000, accuracy: 0.9, maxCombo: 80,
  counts: [90, 5, 0, 0, 5], errors: [], fullCombo: false, grade: 'A', playedAt: 1000, ...extra,
});
