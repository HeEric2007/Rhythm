import { go, type Screen } from '../app/nav.ts';
import { engine, type Song } from '../app/song.ts';
import { bestFor } from '../store/scores.ts';
import { getSettings, onSettings, updateSettings } from '../store/settings.ts';
import { DIFFICULTIES, type DifficultyId } from '../types.ts';
import { chartMap } from '../ui/chartmap.ts';
import { button, slider } from '../ui/controls.ts';
import { drawCover } from '../ui/cover.ts';
import { h, keyName, percent, time } from '../ui/dom.ts';
import { homeScreen } from './home.ts';
import { playScreen } from './play.ts';
import { openSettings } from './settings.ts';

export const DIFFICULTY_NAME: Record<DifficultyId, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard', expert: 'Expert' };

const LAST = 'rhythm.difficulty';

export function songScreen(song: Song, initial?: DifficultyId): Screen {
  const { meta, beatmap, buffer } = song;
  const stored = localStorage.getItem(LAST) as DifficultyId | null;
  let picked: DifficultyId = initial ?? (stored && DIFFICULTIES.includes(stored) ? stored : 'normal');
  let preview: { stop(): void; positionMs(): number } | null = null;
  let frame = 0;
  let stopListening = (): void => {};

  const map = chartMap(beatmap.durationMs);
  const radios = DIFFICULTIES.map((id) => {
    const chart = beatmap.charts[id];
    const best = bestFor(meta.id, id);
    const input = h('input', { type: 'radio', name: 'difficulty', value: id, checked: id === picked, onChange: () => pick(id) });
    return h(
      'label',
      { class: 'diff' },
      input,
      h('span', { class: 'diff-name' }, DIFFICULTY_NAME[id]),
      h('span', { class: 'diff-stars num' }, `★ ${chart.stars.toFixed(1)}`),
      h('span', { class: 'diff-info num' }, `${chart.notes.length} notes, ${chart.nps.toFixed(1)} per second`),
      h('span', { class: 'diff-best num' }, best ? `${best.grade} ${percent(best.accuracy)}` : 'Not played'),
    );
  });

  function pick(id: DifficultyId): void {
    picked = id;
    localStorage.setItem(LAST, id);
    map.show(beatmap.charts[id]);
  }

  const play = (autoplay = false): void => go(playScreen(song, picked, autoplay));
  const back = (): void => go(homeScreen());

  const keys = h('p', { class: 'muted keys' });
  const paintKeys = (): void => {
    keys.replaceChildren('Play with ', ...getSettings().keys.map((k) => h('kbd', null, keyName(k))));
  };
  const speed = slider({
    label: 'Notes on screen for', min: 300, max: 2000, step: 20, value: getSettings().approachMs,
    format: (v) => `${v} ms`, onInput: (approachMs) => updateSettings({ approachMs }),
  });

  const cover = meta.art ? h('img', { src: meta.art, alt: '', width: '640', height: '360' }) : drawCover(meta.id, beatmap.energy);
  cover.classList.add('art');

  const el = h(
    'main',
    { class: 'song' },
    h('header', { class: 'bar' }, button('Back', back, { kind: 'quiet', hint: 'Esc' }), button('Settings', () => openSettings(() => { paintKeys(); speed.set(getSettings().approachMs); }), { kind: 'quiet' })),
    h(
      'div',
      { class: 'song-panes' },
      h(
        'section',
        { class: 'song-about stack-24' },
        cover,
        h('div', { class: 'stack-8' }, h('h1', null, meta.title), h('p', { class: 'muted' }, meta.artist)),
        h(
          'dl',
          { class: 'facts num' },
          h('div', null, h('dt', null, 'Tempo'), h('dd', null, `${Number(beatmap.bpm.toFixed(1))} BPM`)),
          h('div', null, h('dt', null, 'Length'), h('dd', null, time(beatmap.durationMs))),
        ),
      ),
      h(
        'section',
        { class: 'song-play stack-24' },
        h('fieldset', { class: 'diffs' }, h('legend', { class: 'sr-only' }, 'Difficulty'), radios),
        speed.el,
        h('div', { class: 'row' }, button('Play', () => play(), { kind: 'note', hint: 'Enter', class: 'btn-wide' }), button('Watch it played', () => play(true))),
        keys,
      ),
    ),
    map.el,
  );

  const onKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') back();
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) play();
    else return;
    e.preventDefault();
  };

  return {
    el,
    enter() {
      document.title = `${meta.title} · Rhythm`;
      history.replaceState(null, '', meta.id.startsWith('yt:') ? `?v=${meta.id.slice(3)}` : location.pathname);
      paintKeys();
      pick(picked);
      radios[DIFFICULTIES.indexOf(picked)].querySelector('input')!.focus({ preventScroll: true });
      window.addEventListener('keydown', onKey);
      preview = engine.playPreview(buffer, beatmap.previewAt, getSettings().musicVolume);
      stopListening = onSettings((s) => engine.setMusicVolume(s.musicVolume));
      const tick = (): void => {
        if (preview) map.playhead(preview.positionMs());
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    },
    leave() {
      cancelAnimationFrame(frame);
      stopListening();
      window.removeEventListener('keydown', onKey);
      preview?.stop();
      map.destroy();
    },
  };
}
