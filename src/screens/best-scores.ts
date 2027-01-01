import { modeLabels } from '../game/mode.ts';
import { getProfile, SHOWN_BESTS, shownScores, updateProfile, type BestScore } from '../store/profile.ts';
import { isShared } from '../store/track-id.ts';
import { button, openDialog } from '../ui/controls.ts';
import { drawCover } from '../ui/cover.ts';
import { h, number } from '../ui/dom.ts';
import { DIFFICULTY_NAME, type ScoreTile } from '../ui/player.ts';

/** More than anyone scrolls through, and they are sorted. */
const MAX_LISTED = 200;

/** The artwork of a song, or the drawn cover when there is none or it is gone. */
export function coverOf(id: string, art: string | null, energy: readonly number[] = []): HTMLElement {
  if (!art) return drawCover(id, energy);
  const img: HTMLImageElement = h('img', { src: art, alt: '', loading: 'lazy', width: '640', height: '360', draggable: 'false', onError: () => img.replaceWith(drawCover(id, energy)) });
  return img;
}

export function tileOf({ result, song, stars }: BestScore, energy: readonly number[], open?: () => void): ScoreTile {
  const { trackId, difficulty, score, accuracy, grade, fullCombo, mode } = result;
  return {
    title: song.title, artist: song.artist, cover: coverOf(trackId, song.art, energy), difficulty, stars, score, accuracy, grade, fullCombo, open,
    labels: [...(isShared(trackId) ? ['Shared chart'] : []), ...(mode ? modeLabels(mode) : [])],
  };
}

const nameOf = ({ song, result }: BestScore): string => `${song.title}, ${DIFFICULTY_NAME[result.difficulty]}`;

/** Which scores are on top of the profile, and in which order. */
export function chooseScores(all: BestScore[], onClose: () => void): void {
  const shown = h('ol', { class: 'pick-list arrange' });
  const rest = h('ul', { class: 'pick-list' });
  const restTitle = h('h3', null, 'Your other best scores');
  const full = h('p', { class: 'hint' }, `That is all ${SHOWN_BESTS}. Take one out to make room.`);
  const said = h('p', { class: 'sr-only', role: 'status' });
  const auto = button('Always show my best ones', () => {
    updateProfile({ bests: null });
    said.textContent = 'The scores worth most are shown';
    paint();
  }, { kind: 'quiet' });
  const state = h('p', { class: 'muted' });

  const small = (label: string, sign: string, onClick: () => void, disabled = false): HTMLElement => h('button', { type: 'button', class: 'pick', 'aria-label': label, disabled, onClick }, sign);
  const text = (s: BestScore): HTMLElement =>
    h('span', { class: 'arrange-text' }, h('b', null, s.song.title), h('span', { class: 'hint num' }, `${DIFFICULTY_NAME[s.result.difficulty]}, ${s.result.grade}, ${number(s.result.score)}`));

  const keep = (keys: string[], say: string, focus?: string): void => {
    updateProfile({ bests: keys });
    said.textContent = say;
    paint(focus);
  };

  function paint(focus?: string): void {
    const { bests } = getProfile();
    const top = shownScores(all, { bests });
    const keys = top.map((s) => s.key);
    const move = (i: number, to: number): void => {
      const next = keys.toSpliced(i, 1).toSpliced(to, 0, keys[i]);
      keep(next, `${nameOf(top[i])} is now number ${to + 1}`, keys[i]);
    };
    shown.replaceChildren(
      ...top.map((s, i) => {
        const grip = h('span', { class: 'grip', 'aria-hidden': 'true' });
        const row = h(
          'li',
          { 'data-key': s.key },
          grip,
          text(s),
          small(`Move ${nameOf(s)} up`, '↑', () => move(i, i - 1), i === 0),
          small(`Move ${nameOf(s)} down`, '↓', () => move(i, i + 1), i === top.length - 1),
          small(`Take out ${nameOf(s)}`, '×', () => keep(keys.filter((k) => k !== s.key), `${nameOf(s)} taken out`, '')),
        );
        draggable(row, grip, (to) => move(i, to));
        return row;
      }),
    );
    const others = all.filter((s) => !keys.includes(s.key)).slice(0, MAX_LISTED);
    const room = top.length < SHOWN_BESTS;
    restTitle.hidden = !others.length;
    full.hidden = room || !others.length;
    rest.replaceChildren(...others.map((s) => h('li', null, text(s), small(`Show ${nameOf(s)}`, '+', () => keep([...keys, s.key], `${nameOf(s)} is on your profile`, 'rest'), !room))));
    auto.hidden = !bests;
    state.textContent = bests ? 'Your own choice.' : 'The ones worth most, by stars and accuracy. Change something to make it your own choice.';
    if (focus === undefined) return;
    const row = focus === 'rest' ? rest : ([...shown.children].find((li) => (li as HTMLElement).dataset.key === focus) ?? shown);
    (row.querySelector<HTMLElement>('button:not(:disabled)') ?? dialog.el.querySelector<HTMLElement>('.dialog-head button'))?.focus();
  }

  const dialog = openDialog(
    'Scores on your profile',
    [h('section', { class: 'stack-8' }, state, shown, said, h('div', { class: 'row' }, auto)), h('section', { class: 'stack-8' }, restTitle, full, rest)],
    { onClose, class: 'choose-scores' },
  );
  paint();
}

/** Dragging by the grip. The rows make room, and the list is only changed when the row is let go. */
function draggable(row: HTMLElement, grip: HTMLElement, drop: (to: number) => void): void {
  grip.addEventListener('pointerdown', (down) => {
    const rows = [...row.parentElement!.children] as HTMLElement[];
    const from = rows.indexOf(row);
    const middles = rows.map((r) => r.offsetTop + r.offsetHeight / 2);
    const step = row.offsetHeight;
    let to = from;
    grip.setPointerCapture(down.pointerId);
    row.dataset.dragged = '';
    const onMove = (e: PointerEvent): void => {
      const dy = e.clientY - down.clientY;
      const at = middles[from] + dy;
      to = middles.filter((m, i) => i !== from && m < at).length;
      rows.forEach((r, i) => {
        const shift = i === from ? dy : i > from && i <= to ? -step : i < from && i >= to ? step : 0;
        r.style.transform = `translateY(${shift}px)`;
      });
    };
    const end = (e: PointerEvent): void => {
      grip.removeEventListener('pointermove', onMove);
      delete row.dataset.dragged;
      for (const r of rows) r.style.transform = '';
      if (e.type === 'pointerup' && to !== from) drop(to);
    };
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', end, { once: true });
    grip.addEventListener('pointercancel', end, { once: true });
  });
}
