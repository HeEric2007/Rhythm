import type { PartySession } from '../app/party.ts';
import { RANKING_ROW, rankingBox, shownPlaces, type Box, type RankingBox } from '../game/ranking-box.ts';
import type { Insets, StageLayout } from '../game/layout.ts';
import type { Round } from '../online/party-protocol.ts';
import { seatOf } from '../online/party-rules.ts';
import { h, number } from '../ui/dom.ts';
import { knownFace } from './party-faces.ts';
import { placeName } from './party-parts.ts';

interface Line {
  el: HTMLElement;
  combo: Text;
  score: Text;
  bar: HTMLElement;
}

/** What is known about one player at this moment. */
interface Standing {
  /** Index in `round.runs`. */
  run: number;
  score: number;
  combo: string;
}

/**
 * The ranking beside the highway. It is written to at most twice a second and every part has a fixed size, so the
 * page around it is never laid out again. Rows that change places glide there by themselves.
 */
export function liveRanking(session: PartySession, no: number): {
  el: HTMLElement;
  /** Finds the best place; `taken` are parts of the page that have to stay free. */
  place(layout: StageLayout, safe: Insets, taken: Box[]): void;
  update(score: number, combo: number): void;
} {
  const round = (): Round | null => (session.party.round?.no === no ? session.party.round : null);
  const runs = round()!.runs;
  const me = runs.findIndex((r) => r.id === session.me);
  const standings: Standing[] = runs.map((_, run) => ({ run, score: 0, combo: '' }));
  const lines: Line[] = runs.map((run, i) => {
    const combo = document.createTextNode('');
    const score = document.createTextNode('0');
    const bar = h('i');
    const el = h('li', { 'data-me': i === me }, knownFace(run.id, 24), h('b', null, run.name), h('span', { class: 'rank-combo' }, combo), h('span', { class: 'rank-score' }, score), bar);
    return { el, combo, score, bar };
  });
  const list = h('ol', null, lines.map((l) => l.el));
  const place = document.createTextNode('');
  const gap = document.createTextNode('');
  const el = h('div', { class: 'live-ranking num', 'aria-hidden': 'true', hidden: true }, list, h('p', null, h('b', null, place), h('span', null, gap)));
  let box: RankingBox | null = null;

  const write = (text: Text, value: string): void => {
    if (text.data !== value) text.data = value;
  };

  function look(own: number, ownCombo: number): void {
    const now = round();
    for (const s of standings) {
      const live = session.live.get(s.run);
      const run = now?.runs[s.run] ?? runs[s.run];
      const mine = s.run === me;
      const score = run.result?.score ?? (mine ? own : (live?.score ?? 0));
      const combo = mine ? ownCombo : (live?.combo ?? 0);
      s.score = Math.max(s.score, score);
      s.combo =
        run.state === 'out' ? 'Out'
        : run.state === 'left' ? 'Left'
        : seatOf(session.party, run.id)?.lostAt ? 'Lost'
        : run.state === 'done' ? 'Done'
        : combo > 0 ? `${combo}×` : '';
    }
  }

  function paint(): void {
    if (!box) return;
    const order = [...standings].sort((a, b) => b.score - a.score || a.run - b.run);
    const mine = order.findIndex((s) => s.run === me);
    if (box.kind === 'place' || box.kind === 'tiny') {
      const rival = order[mine === 0 ? 1 : 0];
      const ahead = rival ? order[mine].score - rival.score : 0;
      write(place, placeName(1 + order.filter((s) => s.score > order[mine].score).length));
      write(gap, box.kind === 'tiny' ? `of ${order.length}` : !rival ? '' : ahead === 0 ? 'Even' : `${ahead > 0 ? '+' : '−'}${number(Math.abs(ahead))}`);
      return;
    }
    const best = Math.max(1, order[0].score);
    const places = shownPlaces(order.length, box.rows, mine + 1);
    const height = RANKING_ROW[box.kind];
    order.forEach((s, i) => {
      const line = lines[s.run];
      const row = places.indexOf(i + 1);
      line.el.style.visibility = row < 0 ? 'hidden' : 'visible';
      if (row < 0) return;
      line.el.style.transform = `translateY(${row * height}px)`;
      line.bar.style.transform = `scaleX(${(s.score / best).toFixed(3)})`;
      line.el.dataset.mark = /^[A-Z]/.test(s.combo) ? s.combo : '';
      write(line.combo, s.combo);
      write(line.score, number(s.score));
    });
  }

  return {
    el,
    place(layout, safe, taken) {
      box = rankingBox(layout, safe, runs.length, taken);
      el.hidden = !box;
      if (!box) return;
      el.dataset.kind = box.kind;
      Object.assign(el.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
      paint();
    },
    update(score, combo) {
      look(score, combo);
      paint();
    },
  };
}
