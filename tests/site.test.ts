import { expect, it, vi } from 'vitest';

it('offers a download only on computers that can use it', async () => {
  vi.stubGlobal('navigator', { userAgent: '', maxTouchPoints: 0 });
  const { thisComputer } = await import('../src/app/platform.ts');
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
  expect(thisComputer(mac, 0)).toBe('mac');
  expect(thisComputer(mac, 5)).toBe(null); // iPad
  expect(thisComputer('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10)).toBe('windows');
  expect(thisComputer('Mozilla/5.0 (Linux; Android 15)', 5)).toBe(null);
  vi.unstubAllGlobals();
});
