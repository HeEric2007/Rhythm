import { expect, it } from 'vitest';
import { cleanTitle, titleFromFilename } from '../../src/store/title.ts';
import { parseVideoId } from '../../src/store/youtube.ts';

const ID = 'aqz-KE-bpKQ';

it.each([
  ID,
  `  ${ID}\n`,
  `https://www.youtube.com/watch?v=${ID}`,
  `http://youtube.com/watch?v=${ID}`,
  `HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`,
  `youtube.com/watch?v=${ID}`,
  `//www.youtube.com/watch?v=${ID}`,
  `www.youtube.com/watch?v=${ID}&list=PLabc&index=3&t=42s`,
  `https://www.youtube.com/watch?list=PLabc&v=${ID}`,
  `https://www.youtube.com/watch?v=${ID}#t=10`,
  `https://m.youtube.com/watch?v=${ID}`,
  `https://music.youtube.com/watch?v=${ID}&si=abc`,
  `https://youtu.be/${ID}`,
  `youtu.be/${ID}?si=AbCdEf&t=10`,
  `https://www.youtube.com/shorts/${ID}?feature=share`,
  `https://www.youtube.com/live/${ID}?si=x`,
  `https://www.youtube.com/embed/${ID}`,
  `https://www.youtube-nocookie.com/embed/${ID}`,
  `https://www.youtube.com/v/${ID}/`,
])('accepts %s', (input) => expect(parseVideoId(input)).toBe(ID));

it.each([
  '',
  'hello world',
  'youtube.com',
  'https://www.youtube.com/',
  'https://www.youtube.com/watch',
  'https://www.youtube.com/watch?v=short',
  `https://www.youtube.com/watch?v=${ID}x`,
  `https://www.youtube.com/watch?v=${ID}%0a`,
  'https://www.youtube.com/playlist?list=PLabcdefghijk',
  'https://www.youtube.com/@somechannel',
  `https://www.youtube.com/redirect?v=${ID}`,
  `https://youtube.com.evil.com/watch?v=${ID}`,
  `https://evilyoutube.com/watch?v=${ID}`,
  `https://youtube.com@evil.com/watch?v=${ID}`,
  `https://evil.com/youtube.com/watch?v=${ID}`,
  `https://evil.com/?u=https://youtu.be/${ID}`,
  `https://youtu.be.evil.com/${ID}`,
  `https://yоutube.com/watch?v=${ID}`,
  `ftp://youtube.com/watch?v=${ID}`,
  `javascript:alert("${ID}")`,
  `file:///watch?v=${ID}`,
  '../../../etc',
  `${ID} ${ID}`,
])('rejects %j', (input) => expect(parseVideoId(input)).toBeNull());

it('tidies titles', () => {
  expect(cleanTitle('Song (Official Music Video) [4K]')).toBe('Song');
  expect(cleanTitle('Song (Live) (Someone Remix)')).toBe('Song (Live) (Someone Remix)');
  expect(cleanTitle('(Official Video)')).toBe('(Official Video)');
});

it.each([
  ['Artist - Title.mp3', 'Artist', 'Title'],
  ['03 - Artist - Title (Official Audio).flac', 'Artist', 'Title'],
  ['07. Some_Song.m4a', '', 'Some Song'],
  ['Artist – Title - Live.ogg', 'Artist', 'Title - Live'],
  ['7 rings.mp3', '', '7 rings'],
  ['Jay-Z.mp3', '', 'Jay-Z'],
])('reads %s', (name, artist, title) => expect(titleFromFilename(name)).toEqual({ artist, title }));
