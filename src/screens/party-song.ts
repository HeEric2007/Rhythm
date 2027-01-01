import { SITE_URL } from '../app/links.ts';
import type { PartySession } from '../app/party.ts';
import { ON_SITE } from '../app/platform.ts';
import { DEMO_META } from '../app/song.ts';
import type { PartySong } from '../online/party-protocol.ts';
import { listTracks } from '../store/library.ts';
import { isShared } from '../store/track-id.ts';
import { parseVideoId } from '../store/youtube.ts';
import { button, openDialog } from '../ui/controls.ts';
import { h, time } from '../ui/dom.ts';

/** With fewer songs there is nothing to search. */
const ENOUGH = 8;

/** Where the host picks the next song, out of those that everyone can get. */
export async function choosePartySong(session: PartySession, picked?: () => void): Promise<void> {
  let dialog: { close(): void };
  const pick = (song: PartySong): void => {
    session.send({ t: 'song', song });
    dialog.close();
    picked?.();
  };
  const demo = button(`The demo song, ${DEMO_META.title}`, () => pick({ kind: 'demo' }), { kind: ON_SITE ? 'note' : 'receptor' });
  const onSite = session.party.seats.filter((s) => s.site && s.id !== session.me).map((s) => s.name);

  if (ON_SITE) {
    dialog = openDialog('Choose a song', [
      h('p', null, 'On the website you can play the demo song together. With the app it can be any song from YouTube. ', h('a', { href: SITE_URL, target: '_blank', rel: 'noopener' }, 'Get the app')),
      h('div', { class: 'row' }, demo),
    ], { class: 'dialog-small' });
    return;
  }

  const tracks = (await listTracks()).map((t) => t.meta).filter((m) => m.id.startsWith('yt:') && !isShared(m.id));
  const problem = h('p', { class: 'form-error', id: 'party-link-error', role: 'alert' });
  const input = h('input', { id: 'party-link', type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: 'youtube.com/watch?v=…', 'aria-describedby': 'party-link-error' });
  const form = h(
    'form',
    {
      class: 'link-form stack-12',
      novalidate: true,
      onSubmit: (e: Event) => {
        e.preventDefault();
        const id = parseVideoId(input.value);
        if (id) pick({ kind: 'youtube', id });
        else problem.textContent = input.value.trim() ? "That doesn't look like a YouTube link. Copy the address of a video and paste it here." : 'Paste a YouTube link first.';
      },
    },
    h('label', { for: 'party-link' }, 'YouTube link'),
    h('div', { class: 'link-row' }, input, button('Choose', () => {}, { kind: 'note', type: 'submit' })),
    problem,
  );
  const list = h('ul', { class: 'library party-songs' });
  const show = (query: string): void =>
    list.replaceChildren(
      ...tracks.filter((m) => `${m.title} ${m.artist}`.toLowerCase().includes(query)).map((m) =>
        h('li', null, h('button', { type: 'button', class: 'track', onClick: () => pick({ kind: 'youtube', id: m.id.slice(3) }) },
          m.art ? h('img', { src: m.art, alt: '', loading: 'lazy', width: '80', height: '45' }) : h('i', { class: 'track-blank' }),
          h('span', { class: 'track-name' }, h('b', null, m.title), h('span', { class: 'num' }, `${m.artist} · ${time(m.durationMs)}`)))),
      ),
    );
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Search', 'aria-label': 'Search your songs', autocomplete: 'off' });
  search.addEventListener('input', () => show(search.value.trim().toLowerCase()));
  show('');
  dialog = openDialog('Choose a song', [
    form,
    onSite.length ? h('p', { class: 'notice' }, `${onSite.join(' and ')} ${onSite.length === 1 ? 'plays' : 'play'} on the website, where only the demo song works.`) : null,
    h('div', { class: 'stack-12' }, h('h3', null, 'Or one you have'), h('div', { class: 'row' }, demo), tracks.length >= ENOUGH ? search : null, list),
    h('p', { class: 'hint' }, 'Everyone gets the song on their own device. That is why your own audio files and charts from friends are not here: the others do not have them.'),
  ]);
  input.focus();
}
