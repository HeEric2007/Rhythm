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

export const MAX_ABOUT = 160;

/** The line about a player: plain text on one line, empty when there is nothing to show. */
export function cleanAbout(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const text = raw
    .slice(0, 4 * MAX_ABOUT)
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    // The joiner (U+200D) stays: emoji need it.
    .replace(/(?!\u200d)[\p{C}\p{Zl}\p{Zp}]/gu, '')
    .replace(/(\p{M}{3})\p{M}+/gu, '$1')
    .trim();
  return [...text].slice(0, MAX_ABOUT).join('').trim();
}

/** Written backwards, so that nobody has to read them. The first ones hide in no innocent word; the others count only on their own. */
const SLURS = ['reggin', 'aggin', 'toggaf', 'kcabtew', 'reltih'].map(backwards);
const SLUR_WORDS = ['gaf', 'sgaf', 'ekik', 'sekik', 'cips', 'scips', 'knihc', 'sknihc', 'koog', 'nooc', 'snooc', 'ikap', 'sikap', 'ynnart', 'drater', 'sdrater', 'izan', 'sizan'].map(backwards);
const LOOKS_LIKE: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

function backwards(word: string): string {
  return [...word].reverse().join('');
}

/** Whether a text has a slur in it. Only the plainest ones: for everything else there are reports. */
export function hasSlur(text: string): boolean {
  const plain = [...text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')].map((c) => LOOKS_LIKE[c] ?? c).join('');
  const joined = plain.replace(/[^a-z]/g, '').replace(/(.)\1{2,}/g, '$1$1');
  return SLURS.some((slur) => joined.includes(slur)) || plain.split(/[^a-z]+/).some((word) => SLUR_WORDS.includes(word));
}
