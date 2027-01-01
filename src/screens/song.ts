import { go, type Screen } from '../app/nav.ts';
import { engine, type Song } from '../app/song.ts';
import { chartFor } from '../game/mode.ts';
import { bestFor } from '../store/scores.ts';
import { getSettings, onSettings } from '../store/settings.ts';
import { tunedMode } from '../store/tunes.ts';
import { DIFFICULTIES, type Chart, type DifficultyId, type PlayMode } from '../types.ts';
import { chartMap } from '../ui/chartmap.ts';
import { button } from '../ui/controls.ts';
import { drawCover } from '../ui/cover.ts';
import { h, keyName, percent, time } from '../ui/dom.ts';
import { DIFFICULTY_NAME } from '../ui/player.ts';
import { boardPanel } from './board.ts';
import { homeScreen } from './home.ts';
import { keepControls } from './keep.ts';
import { modsControl } from './mods.ts';
import { playScreen } from './play.ts';
import { openPractice } from './practice.ts';
import { watchControl } from './replay.ts';
import { openSettings, speedSlider } from './settings.ts';
import { tuneControl } from './tune.ts';

export { DIFFICULTY_NAME };

const LAST = 'rhythm.difficulty';

/** The one that was chosen last, on any song. */
export function lastDifficulty(): DifficultyId {
  const stored = localStorage.getItem(LAST) as DifficultyId | null;
  return stored && DIFFICULTIES.includes(stored) ? stored : 'normal';
}

export const rememberDifficulty = (id: DifficultyId): void => localStorage.setItem(LAST, id);

export function songScreen(song: Song, initial?: DifficultyId): Screen {
  const { meta, beatmap, buffer } = song;
  let picked: DifficultyId = initial ?? lastDifficulty();
  let preview: { stop(): void; positionMs(): number } | null = null;
  let frame = 0;
  let stopListening = (): void => {};

  const map = chartMap(beatmap.durationMs);
  const mods = modsControl(buffer, () => showCharts());
  const modeNow = (): PlayMode => tunedMode(meta.id, mods.mode());
  const chartOf = (id: DifficultyId): Chart => chartFor(beatmap, id, modeNow());
  const radios = DIFFICULTIES.map((id) => {
    const best = bestFor(meta.id, id);
    const input = h('input', { type: 'radio', name: 'difficulty', value: id, checked: id === picked, onChange: () => pick(id) });
    return h(
      'label',
      { class: 'diff' },
      input,
      h('span', { class: 'diff-name' }, DIFFICULTY_NAME[id]),
      h('span', { class: 'diff-stars num' }),
      h('span', { class: 'diff-info num' }),
      h('span', { class: 'diff-best num' }, best ? `${best.grade} ${percent(best.accuracy)}` : 'Not played'),
    );
  });

  const showCharts = (): void => {
    DIFFICULTIES.forEach((id, i) => {
      const chart = chartOf(id);
      radios[i].querySelector('.diff-stars')!.textContent = `★ ${chart.stars.toFixed(1)}`;
      radios[i].querySelector('.diff-info')!.textContent = `${chart.notes.length} notes, ${chart.nps.toFixed(1)} per second`;
    });
    map.show(chartOf(picked));
  };

  function pick(id: DifficultyId): void {
    picked = id;
    rememberDifficulty(id);
    map.show(chartOf(id));
    watch.show(id);
    board?.show(id);
  }

  const watch = watchControl(song);
  const board = boardPanel(song);
  const play = (autoplay = false): void => go(playScreen(song, picked, { autoplay, mode: modeNow() }));
  const back = (): void => go(homeScreen());

  const keys = h('p', { class: 'muted keys' });
  const paintKeys = (): void => {
    keys.replaceChildren('Play with ', ...getSettings().keys.map((k) => h('kbd', null, keyName(k))));
  };
  const speed = speedSlider();

  const cover = meta.art ? h('img', { src: meta.art, alt: '', width: '640', height: '360' }) : drawCover(meta.id, beatmap.energy);
  cover.classList.add('art');

  const el = h(
    'main',
    { class: 'song' },
    h('header', { class: 'bar' }, button('Back', back, { kind: 'quiet', hint: 'Esc' }), button('Settings', () => openSettings(() => { paintKeys(); speed.refresh(); }), { kind: 'quiet' })),
    h(
      'div',
      { class: 'song-panes' },
      h(
        'section',
        { class: 'song-about stack-24' },
        cover,
        h('div', { class: 'stack-8' }, h('h1', null, meta.title), h('p', { class: 'muted' }, meta.artist), keepControls(song)),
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
        h('div', { class: 'row' }, tuneControl(song, () => picked, showCharts), mods.button, button('Practice', () => openPractice(song, picked, modeNow(), (practice, mode) => go(playScreen(song, picked, { practice, mode }))))),
        mods.summary,
        speed.el,
        h('div', { class: 'row song-go' }, button('Play', () => play(), { kind: 'note', hint: 'Enter', class: 'btn-wide' }), button('Watch it played', () => play(true)), watch.button),
        keys,
      ),
      board?.el,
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
      showCharts();
      watch.show(picked);
      board?.show(picked);
      board?.enter();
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
      board?.leave();
      map.destroy();
    },
  };
}
