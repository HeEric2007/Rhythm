import { expect, it } from 'vitest';
import { ServerClock } from '../../src/online/server-clock.ts';

it('believes the quickest answer, and starts afresh when asked to', () => {
  const clock = new ServerClock();
  // The server is 5000 ahead. The way there takes longer than the way back.
  clock.add(0, 5090, 100);
  expect(clock.toLocal(5100)).toBe(60);
  clock.add(200, 5206, 212);
  expect(clock.toLocal(6000)).toBe(1000);
  expect(clock.errorMs).toBe(6);
  clock.add(300, 5390, 400);
  expect(clock.toLocal(6000)).toBe(1000);
  clock.renew();
  clock.add(500, 9560, 600);
  expect(clock.toLocal(9560)).toBe(550);
});
