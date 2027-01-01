import { cleanTitle } from '../../src/store/title.ts';
import type { Env } from './env.ts';
import { readBytes } from './http.ts';

const AGAIN_MS = 24 * 60 * 60 * 1000;
const MAX_TEXT = 120;

const line = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const text = raw.slice(0, 500).replace(/\s+/gu, ' ').replace(/(?!\u200d)[\p{C}\p{Zl}\p{Zp}]/gu, '').trim();
  return [...text].slice(0, MAX_TEXT).join('') || null;
};

/**
 * Looks up what a song is called, once, where it comes from. What players call it is never believed, because
 * everyone would see it. Without an answer it is asked again when someone plays it on another day.
 */
export async function learnTitle(song: string, env: Env): Promise<void> {
  const known = await env.DB.prepare('SELECT title, asked_at FROM songs WHERE id = ?').bind(song).first<{ title: string | null; asked_at: number }>();
  if (known && (known.title !== null || Date.now() - known.asked_at < AGAIN_MS)) return;
  let title: string | null = null;
  let artist: string | null = null;
  if (song === 'demo') [title, artist] = ['First Light', 'Rhythm'];
  else {
    try {
      const about = new URL(env.OEMBED_URL);
      about.searchParams.set('format', 'json');
      about.searchParams.set('url', `https://www.youtube.com/watch?v=${song.slice(3)}`);
      const reply = await fetch(about, { signal: AbortSignal.timeout(5000), redirect: 'manual' });
      if (reply.ok) {
        const { title: raw, author_name } = JSON.parse(new TextDecoder().decode(await readBytes(reply, 20_000))) as Record<string, unknown>;
        title = line(raw);
        if (title) title = cleanTitle(title);
        artist = line(author_name)?.replace(/ - Topic$/, '') ?? null;
      }
    } catch {
      // It stays without a name for now.
    }
  }
  await env.DB.prepare('INSERT INTO songs (id, title, artist, asked_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (id) DO UPDATE SET title = ?2, artist = ?3, asked_at = ?4')
    .bind(song, title, artist, Date.now())
    .run();
}
