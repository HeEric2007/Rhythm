/** A name as it may be shown to others, or null. The server has the last word. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const name = raw
    .normalize('NFKC')
    // Control characters, direction marks and everything else that takes no room.
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '')
    // More marks on one letter than any language needs spill over the lines around it.
    .replace(/(\p{M}{3})\p{M}+/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
  const length = [...name].length;
  return length >= 2 && length <= 20 && /[\p{L}\p{N}]/u.test(name) ? name : null;
}
