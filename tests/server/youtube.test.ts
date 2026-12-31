import { describe as group, expect, it } from 'vitest';
import { describe, mapYtdlpError } from '../../server/youtube.ts';

group('mapYtdlpError', () => {
  it.each([
    ["Sign in to confirm you're not a bot. Use --cookies-from-browser", 'blocked'],
    ['Sign in to confirm you’re not a bot. Use --cookies for the authentication', 'blocked'],
    ['Unable to download API page: HTTP Error 429: Too Many Requests', 'blocked'],
    ["Video unavailable. This content isn't available, try again later. Your account has been rate-limited", 'blocked'],
    ['unable to download video data: HTTP Error 403: Forbidden', 'blocked'],
    ["Private video. Sign in if you've been granted access to this video", 'unavailable'],
    ['Video unavailable. This video has been removed by the uploader', 'unavailable'],
    ['Video unavailable. This video is no longer available because the YouTube account was terminated', 'unavailable'],
    ['The uploader has not made this video available in your country', 'unavailable'],
    ['Sign in to confirm your age. This video may be inappropriate for some users.', 'unavailable'],
    ['Join this channel to get access to members-only content like this video', 'unavailable'],
    ['This video is unavailable', 'unavailable'],
    ['This live stream recording is not available.', 'unavailable'],
    ['This live event will begin in 3 hours.', 'live'],
    ['Premieres in 12 minutes', 'live'],
    ['<urlopen error [Errno 8] nodename nor servname provided, or not known>', 'failed'],
    ['Requested format is not available. Use --list-formats', 'failed'],
    ['Something entirely new', 'failed'],
  ])('%s -> %s', (text, code) => {
    const error = mapYtdlpError(`ERROR: [youtube] aqz-KE-bpKQ: ${text}\n`);
    expect(error.code).toBe(code);
    expect(error.message.length).toBeLessThan(140);
    expect(error.message).not.toMatch(/ERROR|\[youtube\]/);
  });

  it('is not misled by warnings', () => {
    const stderr = 'WARNING: HTTP Error 429, retrying\nERROR: [youtube] x: This video is unavailable\n';
    expect(mapYtdlpError(stderr).code).toBe('unavailable');
  });
});

group('describe', () => {
  it('prefers music metadata', () => {
    const info = { title: 'x', track: 'Song', artists: ['A', 'B'], channel: 'A - Topic' };
    expect(describe(info)).toEqual({ title: 'Song', artist: 'A, B' });
  });
  it('tidies plain uploads', () => {
    expect(describe({ title: 'Band - Song [Official Music Video]', channel: 'Band' })).toEqual({ title: 'Song', artist: 'Band' });
    expect(describe({ title: 'Song (Live)', channel: 'Band - Topic' })).toEqual({ title: 'Song (Live)', artist: 'Band' });
    expect(describe({})).toEqual({ title: 'Untitled', artist: '' });
  });
});
