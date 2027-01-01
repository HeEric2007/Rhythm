import type { Platform } from './links.ts';

/** The public web page: no server behind it, so no YouTube links. Set by `vite build --mode pages`. */
export const ON_SITE = import.meta.env.MODE === 'pages';
export const IN_APP = / Electron\//.test(navigator.userAgent);

/** The computer this page is open on, or null on phones, tablets and systems without an app. */
export function thisComputer(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints): Platform | null {
  // An iPad says it is a Mac, but no Mac has a touch screen.
  if (/Macintosh/.test(ua)) return touchPoints > 1 ? null : 'mac';
  return /Windows NT/.test(ua) ? 'windows' : null;
}
