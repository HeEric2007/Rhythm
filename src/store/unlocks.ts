/** Looks that are earned by playing. Everything not listed by `lockReason` is free. */
export type UnlockKind = 'theme' | 'skin' | 'effect';

/** What the player has to do to get it, or null when it can be used. */
export function lockReason(_kind: UnlockKind, _id: string): string | null {
  return null;
}
