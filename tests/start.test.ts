import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = readFileSync(new URL('../src/app/start.ts', import.meta.url), 'utf8');

it('has no script in the page itself, which the security policy forbids', () => {
  expect([...page.matchAll(/<script[^>]*>([^<]*)/g)].map(([tag, body]) => [/ src=/.test(tag), body])).toEqual([[true, '']]);
  expect(page).not.toMatch(/ on\w+=/);
});

it('leaves the start screen on the beat it is animated with', () => {
  expect(/--beat: (\d+)ms/.exec(page)?.[1]).toBe(/BEAT_MS = (\d+)/.exec(script)?.[1]);
});
