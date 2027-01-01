/** Contracts shared by the analyser, the game engine, the server and the UI. */

export const LANES = 4;
export type Lane = 0 | 1 | 2 | 3;

export type DifficultyId = 'easy' | 'normal' | 'hard' | 'expert';
export const DIFFICULTIES: readonly DifficultyId[] = ['easy', 'normal', 'hard', 'expert'];

/** All chart times are milliseconds from the start of the audio file. */
export interface Note {
  /** Head time, ms. */
  t: number;
  lane: Lane;
  /** Hold length in ms. 0 means a tap. */
  d: number;
}

export interface Chart {
  difficulty: DifficultyId;
  /** Sorted by t, then lane. Never overlapping within a lane. */
  notes: Note[];
  /** Star rating, roughly 1 (gentle) to 8 (brutal). */
  stars: number;
  /** Mean notes per second between the first and last note. */
  nps: number;
}

export interface Beatmap {
  /** Bump when the generator changes so that stored maps are regenerated. */
  version: number;
  /** Median tempo, rounded to 2 decimals. */
  bpm: number;
  /** Beat times, ms. Evenly spaced when `steady`, tracked otherwise. */
  beats: number[];
  /** Index into `beats` of the first downbeat (0 to 3); 4/4 is assumed. */
  downbeat: number;
  steady: boolean;
  /** Song loudness contour, 0 to 1, 200 evenly spaced points; drives the UI. */
  energy: number[];
  /** Start of the most energetic passage, ms. Used for the menu preview. */
  previewAt: number;
  durationMs: number;
  charts: Record<DifficultyId, Chart>;
  /** Extra charts, if the player asked for any. */
  follow?: Partial<Record<Follow, FollowedCharts>>;
}

export type AnalysisStage = 'listening' | 'tempo' | 'charting';

export interface TrackMeta {
  /** `yt:<videoId>`, `file:<sha256 prefix>` or `demo`. */
  id: string;
  title: string;
  artist: string;
  durationMs: number;
  /** Same-origin artwork URL, or null. */
  art: string | null;
}

/** 0 = perfect … 4 = miss. The order is relied on by lookup tables. */
export const JUDGEMENTS = ['perfect', 'great', 'good', 'ok', 'miss'] as const;
export type Judgement = 0 | 1 | 2 | 3 | 4;

export const MODS = ['hidden', 'sudden', 'mirror', 'random', 'nolongs', 'suddendeath'] as const;
export type ModId = (typeof MODS)[number];

/** What a hit sounds like. `own` is a sound file of the player's. */
export const HIT_SOUNDS = ['tick', 'clap', 'drum', 'bell', 'soft', 'own', 'off'] as const;
export type HitSoundId = (typeof HIT_SOUNDS)[number];

/** What is behind the stage. `image` is the player's own picture. */
export const BACKGROUNDS = ['concert', 'space', 'city', 'plain', 'image'] as const;
export type BackgroundId = (typeof BACKGROUNDS)[number];

/** What a hit looks like. */
export const EFFECTS = ['sparks', 'ripples', 'fireworks', 'none', 'petals', 'lightning'] as const;
export type EffectId = (typeof EFFECTS)[number];

/** Shapes of the notes. `image` is the player's own picture, cut to a circle. */
export const SKINS = ['circle', 'bar', 'diamond', 'arrow', 'image', 'star', 'hex'] as const;
export type SkinId = (typeof SKINS)[number];

/** Changes to the amounts in a chart: whole steps from -2 (far fewer) to 2 (far more), 0 = as made. */
export interface ChartTune {
  notes: number;
  holds: number;
  chords: number;
  /** What the notes follow; missing = everything in the song. */
  follow?: Follow;
}

/** One part of the music that a chart can be made for. */
export const FOLLOWS = ['vocals', 'drums'] as const;
export type Follow = (typeof FOLLOWS)[number];

/** Charts for one part of the song, made when the player asks for them. */
export interface FollowedCharts {
  /** Bump FOLLOW_VERSION when they are made in another way. */
  version: number;
  /** null = there is nothing like it in this song. */
  charts: Record<DifficultyId, Chart> | null;
}

/** Everything that makes a run different from simply playing the chart. */
export interface PlayMode {
  /** No duplicates, in the order of MODS. */
  mods: ModId[];
  /** Speed of the song itself, 0.5 to 1.5. */
  rate: number;
  /** Decides the lanes of the `random` mod, so that a run can be repeated exactly. */
  seed: number;
  /** null = the chart as made. */
  tune: ChartTune | null;
}

export interface PlayResult {
  trackId: string;
  difficulty: DifficultyId;
  score: number;
  /** 0 to 1. */
  accuracy: number;
  maxCombo: number;
  /** Count per judgement, indexed by Judgement. */
  counts: [number, number, number, number, number];
  /** Signed hit errors in ms (negative = early), heads only, in play order. */
  errors: number[];
  fullCombo: boolean;
  grade: Grade;
  playedAt: number;
  /** Missing when nothing was changed. */
  mode?: PlayMode;
}

export type Grade = 'SS' | 'S' | 'A' | 'B' | 'C' | 'D';

/** Every colour is '#rrggbb'. */
export interface StageColors {
  lanes: [string, string, string, string];
  /** Bars of long notes; null = the colour of their lane. */
  holds: string | null;
  /** Outline of the circles. */
  rims: string;
  edges: string;
  floor: string;
  /** Indexed by Judgement. */
  judgements: [string, string, string, string, string];
}

export const COMBO_PLACES = ['center', 'above', 'side', 'off'] as const;
export const SCORE_PLACES = ['topRight', 'topLeft', 'bottomRight', 'bottomLeft'] as const;

/** The player's changes to the stage. Sizes are shares of what fits the screen best. */
export interface StageShape {
  noteSize: number;
  laneWidth: number;
  /** Size of a note where it appears, compared with the receptor: small is a low and dramatic camera. 3D only. */
  camera: number;
  combo: (typeof COMBO_PLACES)[number];
  score: (typeof SCORE_PLACES)[number];
}

export interface Settings {
  /** KeyboardEvent.code per lane. */
  keys: [string, string, string, string];
  /** Time a note is visible on its way to the receptors, ms (300 to 2000). */
  approachMs: number;
  /** Positive = the player hears audio late, so judge later. ms. */
  audioOffsetMs: number;
  /** Positive = draw notes later. ms. */
  visualOffsetMs: number;
  musicVolume: number;
  hitVolume: number;
  view: 'stage' | 'flat';
  /** Flat view only. */
  scroll: 'down' | 'up';
  /** 0 to 1; how bright the concert behind the highway is. */
  stageLight: number;
  colors: StageColors;
  skin: SkinId;
  /** The player's own picture takes the color of its lane. */
  skinTint: boolean;
  hitSound: HitSoundId;
  layout: StageShape;
  effect: EffectId;
  background: BackgroundId;
  /** 0 to 1; how much the player's own picture is darkened. */
  backgroundDim: number;
  /** null = follow the OS. */
  reducedMotion: boolean | null;
  showFps: boolean;
  /** Misses drain a bar, and an empty one ends the run. */
  health: boolean;
  /** A long combo lights up the stage. */
  fever: boolean;
  /** Show the distance to the best run while playing. */
  ghost: boolean;
}

/** Messages on GET /api/tracks/:id/events (server-sent events, JSON data). */
export type TrackEvent =
  | { type: 'progress'; phase: 'lookup' | 'download'; ratio: number }
  | { type: 'ready'; meta: TrackMeta; audioUrl: string }
  | { type: 'error'; code: TrackErrorCode; message: string };

export type TrackErrorCode =
  | 'bad_link' | 'unavailable' | 'too_long' | 'live' | 'blocked' | 'busy' | 'not_configured' | 'failed';
