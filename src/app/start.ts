import { reducedMotion } from './nav.ts';

/** One note of the start screen lands in this time (--beat in index.html). */
const BEAT_MS = 250;
/** A slow start is shown as it is after this. */
const LIMIT_MS = 2000;

const el = document.getElementById('start');
let over = !el;
let finish: () => void;
/** Resolves once the start screen is gone. */
export const started = new Promise<void>((done) => (finish = done));

/** Once the browser has drawn what is there now. A page in the background draws nothing, and does not wait for it. */
export const drawn = (): Promise<void> =>
  new Promise((done) => {
    requestAnimationFrame(() => setTimeout(done));
    setTimeout(done, 100);
  });

/** The start screen gives way to the game. It is over for good, so later calls do nothing. */
export async function endStart(): Promise<void> {
  if (over || !el) return;
  over = true;
  const still = reducedMotion();
  const clock = still ? null : el.querySelector('b')!.getAnimations()[0]?.currentTime;
  // The next note still lands.
  if (typeof clock === 'number') await new Promise((done) => setTimeout(done, BEAT_MS - (clock % BEAT_MS)));

  const [lanes, name] = el.children;
  const fade = { opacity: 0 };
  const effect: KeyframeAnimationOptions = { duration: 260, easing: 'cubic-bezier(0.34, 0.8, 0.34, 1)', fill: 'forwards' };
  const moves = [el.animate(fade, { ...effect, duration: 420, easing: 'cubic-bezier(0.45, 0, 0.55, 1)', pseudoElement: '::before' }), lanes.animate(fade, effect)];
  // The name flies to its place at the top of the home screen.
  const place = still ? null : document.querySelector<HTMLElement>('.home .wordmark');
  if (place) {
    const from = name.getBoundingClientRect();
    const to = place.getBoundingClientRect();
    const move = `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width})`;
    place.style.visibility = 'hidden';
    moves.push(name.animate({ transform: move }, { duration: 420, easing: 'cubic-bezier(0.3, 0, 0.1, 1)', fill: 'forwards' }));
  } else moves.push(name.animate(fade, effect));
  await Promise.allSettled(moves.map((m) => m.finished));
  if (place) place.style.visibility = '';
  el.remove();
  finish();
}

if (over) finish!();
else setTimeout(() => void endStart(), LIMIT_MS);
