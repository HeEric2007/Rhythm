/**
 * A chart from someone else is a song of its own in the library, so that its scores, changes and playlists never mix
 * with those of the player's own chart. Its id is the id of the song and a hash of the chart: `yt:aqz-KE-bpKQ#1a2b3c4d`.
 */
export const baseId = (id: string): string => id.split('#', 1)[0];
export const isShared = (id: string): boolean => id.includes('#');
