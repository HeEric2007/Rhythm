/** Pure link parsing, shared by the browser and the server. */

const ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);
const SHORT_HOSTS = new Set(['youtu.be', 'www.youtu.be']);

export function isVideoId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

/** The 11 character video id in a pasted link (or bare id), or null. */
export function parseVideoId(input: string): string | null {
  const text = input.trim();
  if (ID.test(text)) return text;
  if (!text || /\s/.test(text)) return null;

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text.replace(/^\/\//, '')}`);
  } catch {
    return null;
  }

  const path = url.pathname.split('/').filter(Boolean);
  let id: string | null | undefined;
  if (SHORT_HOSTS.has(url.hostname)) id = path[0];
  else if (HOSTS.has(url.hostname)) {
    if (path[0] === 'watch') id = url.searchParams.get('v') ?? path[1];
    else if (/^(shorts|live|embed|v|e)$/.test(path[0] ?? '')) id = path[1];
  }
  return isVideoId(id) ? id : null;
}
