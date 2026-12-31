/** Turns upload titles and file names into a presentable title and artist. */

const NOISE =
  /\s*[([][^()[\]]*\b(official|lyrics?|visuali[sz]er|music video|audio|video|m\/?v|hd|hq|4k|remastered in)\b[^()[\]]*[)\]]/gi;

/** Drops "(Official Video)" style suffixes; keeps things like "(Live)" and "(Someone Remix)". */
export function cleanTitle(raw: string): string {
  const cleaned = raw.replace(NOISE, '').replace(/\s+/g, ' ').trim();
  return cleaned || raw.trim();
}

/** "03 - Artist - Title (Official Video).mp3" -> { artist: 'Artist', title: 'Title' } */
export function titleFromFilename(name: string): { title: string; artist: string } {
  const base = name
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/_/g, ' ')
    .replace(/^\s*\d{1,3}(\s*[.)]\s+|\s+-\s+)/, '');
  const text = cleanTitle(base);
  const split = /^(.+?)\s+[-–—]\s+(.+)$/.exec(text);
  if (split) return { artist: split[1].trim(), title: split[2].trim() };
  return { artist: '', title: text || 'Untitled' };
}
