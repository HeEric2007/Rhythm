import { go, type Screen } from '../app/nav.ts';
import { demoBeatmap } from '../app/song.ts';
import { GRADES } from '../game/judge.ts';
import { levelAt } from '../game/xp.ts';
import { ACHIEVEMENTS, isEarned } from '../store/achievements.ts';
import { ONLINE } from '../online/api.ts';
import type { PublicProfile } from '../online/protocol.ts';
import { listTracks } from '../store/library.ts';
import { pictureOf } from '../store/own-pictures.ts';
import { bestScores, DEFAULT_NAME, getProfile, shownScores } from '../store/profile.ts';
import { getProgress, type Progress } from '../store/progress.ts';
import { rememberLibrary } from '../store/song-facts.ts';
import { KIND_NAME, needOf, UNLOCKS } from '../store/unlocks.ts';
import { button } from '../ui/controls.ts';
import { h, number } from '../ui/dom.ts';
import { accuracyChart } from '../ui/linechart.ts';
import { playerHead, scoreTiles } from '../ui/player.ts';
import { chooseScores, tileOf } from './best-scores.ts';
import { editProfile } from './edit-profile.ts';
import { homeScreen } from './home.ts';
import { onlinePart } from './online-profile.ts';
import { standing } from './player.ts';
import { rankingScreen } from './ranking.ts';
import { openShareProfile } from './share.ts';

const duration = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

export function profileScreen(): Screen {
  const p = getProgress();
  const back = (): void => go(homeScreen());
  const chart = p.history.length ? accuracyChart(p.history) : null;
  const top = h('div', { class: 'profile-top' });
  const bests = h('section', { class: 'stack-16', 'aria-labelledby': 'bests-title' });
  let alive = true;
  let shownProfile: PublicProfile | null = null;
  const online = onlinePart((profile) => {
    const another = profile?.id !== shownProfile?.id;
    shownProfile = profile;
    if (!alive) return;
    paintTop();
    // An account code can bring another choice of scores.
    if (another) void paintBests();
  });
  const publish = (): void => online?.refresh();

  function paintTop(): void {
    const me = getProfile();
    const { level, into, need } = levelAt(p.xp);
    top.replaceChildren(
      playerHead(
        { name: me.name || DEFAULT_NAME, about: me.about, accent: me.accent, picture: pictureOf(me, 'picture'), banner: pictureOf(me, 'banner'), level, share: into / need },
        'h1',
        h('p', { class: 'hint num' }, p.plays ? `Level ${level}, ${number(need - into)} XP to level ${level + 1}` : 'Finish a song to earn your first XP'),
        shownProfile?.rank ? h('p', { class: 'hint num' }, standing(shownProfile)) : null,
      ),
    );
  }

  async function paintBests(): Promise<void> {
    const entries = await listTracks();
    const { energy } = await demoBeatmap();
    if (!alive) return;
    rememberLibrary(entries);
    const saved = new Map(entries.map((e) => [e.meta.id, e.energy]));
    const all = bestScores();
    const tiles = shownScores(all, getProfile()).map((s) => {
      const id = s.result.trackId;
      const open = id === 'demo' ? () => go(homeScreen({ source: { kind: 'demo' } })) : saved.has(id) ? () => go(homeScreen({ source: { kind: 'saved', id } })) : undefined;
      return tileOf(s, id === 'demo' ? energy : (saved.get(id) ?? []), open);
    });
    const choose = button(
      'Choose scores',
      () =>
        chooseScores(all, () => {
          void paintBests();
          publish();
        }),
      { kind: 'quiet' },
    );
    bests.replaceChildren(
      h('div', { class: 'section-head' }, h('h2', { id: 'bests-title' }, 'Best scores'), all.length ? choose : ''),
      tiles.length ? scoreTiles(tiles, 'Best scores') : h('p', { class: 'muted' }, all.length ? 'You have taken out every score. Choose the ones you are proud of.' : 'Your best runs will stand here. Play a song to get the first one.'),
    );
  }

  const edited = (): void => {
    paintTop();
    publish();
  };

  const fact = (label: string, value: string): HTMLElement => h('div', null, h('dt', null, label), h('dd', null, value));

  const el = h(
    'main',
    { class: 'profile' },
    h('header', { class: 'bar' }, button('Back', back, { kind: 'quiet', hint: 'Esc' }), h('div', { class: 'bar-end' }, ONLINE ? button('Ranking', () => go(rankingScreen(profileScreen)), { kind: 'quiet' }) : null, button('Share', () => openShareProfile(levelAt(p.xp).level), { kind: 'quiet' }), button('Edit profile', () => editProfile(edited), { kind: 'quiet' }))),
    top,
    bests,
    online?.el ?? null,
    h(
      'div',
      { class: 'profile-panes' },
      h(
        'section',
        { class: 'stack-24', 'aria-labelledby': 'totals-title' },
        h('h2', { id: 'totals-title' }, 'So far'),
        h('dl', { class: 'totals num' }, fact('Songs played', number(p.plays)), fact('Notes hit', number(p.notes)), fact('Time played', duration(p.ms)), fact('Best combo', number(p.combo))),
        h('h3', null, 'Grades'),
        h('dl', { class: 'grades num' }, [...GRADES].reverse().map((g) => h('div', { 'data-none': !p.grades[g] }, h('dt', null, g), h('dd', null, number(p.grades[g]))))),
      ),
      chart && h('section', { class: 'stack-16', 'aria-labelledby': 'accuracy-title' }, h('h2', { id: 'accuracy-title' }, 'Accuracy'), chart.el, h('p', { class: 'hint' }, `Your last ${p.history.length === 1 ? 'run' : `${p.history.length} runs`}. Runs made easier and changed charts are left out, as in grades and combo.`)),
    ),
    unlocks(p),
    achievements(p),
  );

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !e.defaultPrevented) back();
  };
  return {
    el,
    enter() {
      document.title = 'Your profile · Rhythm';
      paintTop();
      void paintBests();
      publish();
      window.addEventListener('keydown', onKey);
    },
    leave() {
      alive = false;
      window.removeEventListener('keydown', onKey);
      chart?.destroy();
      online?.leave();
    },
  };
}

function unlocks(p: Progress): HTMLElement {
  return h(
    'section',
    { class: 'stack-16', 'aria-labelledby': 'unlocks-title' },
    h('div', { class: 'row' }, h('h2', { id: 'unlocks-title' }, 'Unlocks'), h('p', { class: 'muted num' }, `${UNLOCKS.filter((u) => !needOf(u, p)).length} of ${UNLOCKS.length}`)),
    h(
      'ul',
      { class: 'achievements' },
      UNLOCKS.map((u) => {
        const need = needOf(u, p);
        return h('li', { 'data-earned': !need }, h('b', null, u.name), h('span', { class: 'muted' }, need ? `${KIND_NAME[u.kind]}. ${need}.` : `${KIND_NAME[u.kind]}. Choose it in the settings.`), need ? null : h('span', { class: 'achievement-done' }, 'Yours'));
      }),
    ),
  );
}

function achievements(p: Progress): HTMLElement {
  const done = ACHIEVEMENTS.filter((a) => isEarned(a, p)).length;
  return h(
    'section',
    { class: 'stack-16', 'aria-labelledby': 'achievements-title' },
    h('div', { class: 'row' }, h('h2', { id: 'achievements-title' }, 'Achievements'), h('p', { class: 'muted num' }, `${done} of ${ACHIEVEMENTS.length}`)),
    h(
      'ul',
      { class: 'achievements' },
      ACHIEVEMENTS.map((a) => {
        const have = Math.min(a.of, a.have(p));
        const earned = isEarned(a, p);
        return h(
          'li',
          { 'data-earned': earned },
          h('b', null, a.name),
          h('span', { class: 'muted' }, a.goal),
          earned ? h('span', { class: 'achievement-done' }, 'Done') : a.of > 1 ? h('span', { class: 'achievement-way num', style: { '--share': String(have / a.of) } }, `${number(have)} of ${number(a.of)}`) : null,
        );
      }),
    ),
  );
}
