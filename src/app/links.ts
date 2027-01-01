export const REPO = 'https://github.com/HeEric2007/Rhythm';
export const SITE_URL = 'https://heeric2007.github.io/Rhythm/';
/** The online server (online/), or null as long as there is none. VITE_ONLINE_URL replaces it, for tests. */
export const ONLINE_URL: string | null = null;
/** These always lead to the newest release. */
export const DOWNLOADS = {
  mac: `${REPO}/releases/latest/download/Rhythm-Mac.dmg`,
  windows: `${REPO}/releases/latest/download/Rhythm-Windows.exe`,
} as const;
export type Platform = keyof typeof DOWNLOADS;
