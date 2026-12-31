// Charts the demo song ahead of time so the home screen can play it at once.
// Run `npm run demo-chart` after changing the demo song or the chart generator.
import { writeFileSync } from 'node:fs';
import { resample } from '../src/analysis/util.ts';
import { analyse } from '../src/analysis/index.ts';
import { renderDemo } from '../src/audio/demo.ts';
import { DIFFICULTIES } from '../src/types.ts';

const { left, right } = renderDemo(44100);
const mono = left.map((x, i) => (x + right[i]) / 2);
const map = analyse(resample(mono, 44100, 22050), 22050);
const ms = (x: number): number => Math.round(x * 10) / 10;
map.beats = map.beats.map(ms);
map.energy = map.energy.map((x) => Math.round(x * 1000) / 1000);
for (const d of DIFFICULTIES) {
  const c = map.charts[d];
  for (const n of c.notes) {
    n.t = ms(n.t);
    n.d = ms(n.d);
  }
  console.log(d.padEnd(7), `${c.notes.length} notes, ${c.nps.toFixed(1)}/s, ${c.stars.toFixed(1)} stars`);
}
writeFileSync(new URL('../src/app/demo-beatmap.json', import.meta.url), JSON.stringify(map));
