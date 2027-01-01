/** What the desktop app tells its page at /api/app. */
export interface AppInfo {
  version: string;
  /** A newer version, or null. */
  update: Update | null;
  /** The newest version was tried and did not start, so this is the one before. */
  broken: string | null;
  /** The last look for a newer version reached GitHub. */
  reached: boolean;
  ytdlp: string | null;
}

export interface Update {
  version: string;
  /** A few words on what is new. Plain text. */
  notes: string;
  /** `game`: the new parts are downloaded and start after a restart. `installer`: the same with the whole app. `page`: the player installs it. */
  kind: 'game' | 'installer' | 'page';
  step: 'offered' | 'getting' | 'ready' | 'failed';
  /** 0 to 1, while it is being downloaded. */
  progress: number;
  error: string | null;
}
