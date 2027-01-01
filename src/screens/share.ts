import { ON_SITE } from '../app/platform.ts';
import type { Run } from '../app/run.ts';
import { canShare, saveFile, shareFile } from '../app/share.ts';
import type { Song } from '../app/song.ts';
import { fileName, makeChartFile, type SharedChart } from '../store/chart-file.ts';
import { baseId } from '../store/track-id.ts';
import { getTune } from '../store/tunes.ts';
import type { PlayResult } from '../types.ts';
import { pictureOf } from '../store/own-pictures.ts';
import { bestScores, DEFAULT_NAME, getProfile, shownScores } from '../store/profile.ts';
import { button, openDialog } from '../ui/controls.ts';
import { loadArt } from '../ui/cover.ts';
import { h, number, percent, time } from '../ui/dom.ts';
import { drawProfileCard } from '../ui/profilecard.ts';
import { drawScoreCard } from '../ui/scorecard.ts';
import { DIFFICULTY_NAME } from './song.ts';
import { tuneText } from './tune.ts';

/** The share sheet needs a fresh click, so the file is made before there is a button to press. */
function shareButtons(making: Promise<File>, save: string): HTMLElement {
  const row = h('div', { class: 'row' });
  const status = h('p', { class: 'hint', role: 'status' }, 'Getting it ready');
  const show = (file: File): void => {
    status.textContent = '';
    const saving = button(save, () => {
      saveFile(file);
      status.textContent = 'Saved. Look in your downloads.';
    }, { kind: canShare(file) ? 'receptor' : 'note' });
    const sharing = button('Share', async () => {
      status.textContent = (await shareFile(file)) === 'saved' ? 'This browser did not share it, so it was saved instead. Look in your downloads.' : '';
    }, { kind: 'note' });
    row.replaceChildren(...(canShare(file) ? [sharing, saving] : [saving]));
  };
  making.then(show, (err: Error) => (status.textContent = err.message));
  return h('div', { class: 'stack-8' }, row, status);
}

async function pictureFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error("This browser can't make the picture.");
  return new File([blob], `${fileName(name)}.png`, { type: 'image/png' });
}

export function openShareProfile(level: number): void {
  const me = getProfile();
  const name = me.name || DEFAULT_NAME;
  const scores = shownScores(bestScores(), me);
  const canvas = h('canvas', { class: 'score-card', width: '1200', height: '630', role: 'img', 'aria-label': `Profile of ${name}, level ${level}` });
  const making = drawProfileCard(canvas, { name, about: me.about, accent: me.accent, picture: pictureOf(me, 'picture'), banner: pictureOf(me, 'banner'), level, scores }).then(() => pictureFile(canvas, `${name} Rhythm`));
  openDialog('Share your profile', [canvas, shareButtons(making, 'Save picture')], { class: 'dialog-small share' });
}

export function openShareScore({ meta, beatmap }: Song, result: PlayResult, run: Run): void {
  const canvas = h('canvas', { class: 'score-card', width: '1200', height: '630', role: 'img', 'aria-label': `${meta.title}, ${DIFFICULTY_NAME[result.difficulty]}: grade ${result.grade}, ${number(result.score)} points, ${percent(result.accuracy)} accuracy` });
  const making = loadArt(meta, beatmap.energy)
    .then((art) => drawScoreCard(canvas, { meta, chart: DIFFICULTY_NAME[result.difficulty], result, daily: !!run.daily, art }))
    .then(() => pictureFile(canvas, `${meta.title} ${result.grade}`));
  openDialog('Share your score', [canvas, shareButtons(making, 'Save picture')], { class: 'dialog-small share' });
}

export function openShareChart({ meta, beatmap }: Song): void {
  const tune = getTune(meta.id);
  const id = baseId(meta.id);
  const music =
    id === 'demo' ? 'The demo song is part of Rhythm, so it opens everywhere.'
    : id.startsWith('yt:') ? 'The music is not in it. Rhythm gets that by its YouTube link.'
    : 'The music is not in it. Whoever opens it needs the same audio file.';
  openDialog(
    'Share this chart',
    [
      h('div', { class: 'stack-8' }, h('p', null, 'The file has the notes of all four difficulties. To open one, use "Open a shared chart" on the home screen.'), h('p', null, music), tune ? h('p', { class: 'muted' }, `Your changes come with it: ${tuneText(tune).toLowerCase()}.`) : null),
      shareButtons(makeChartFile({ meta, beatmap, tune }), 'Save chart file'),
    ],
    { class: 'dialog-small' },
  );
}

/** Asks for the music of a chart. `problem` is what was wrong with the last try. */
export function askForAudio({ meta }: SharedChart, problem: string, choose: () => void, onClose: () => void): { close(): void } {
  const song = h('b', null, meta.title);
  const by = `${meta.artist ? ` by ${meta.artist}` : ''} (${time(meta.durationMs)})`;
  return openDialog(
    'Choose the song',
    [
      h(
        'div',
        { class: 'stack-8' },
        problem ? h('p', { class: 'form-error', role: 'alert' }, problem) : null,
        h('p', null, 'This chart is for ', song, by, '. Chart files have no music in them, so choose the audio file of the song on this device.'),
        ON_SITE && meta.id.startsWith('yt:') ? h('p', { class: 'muted' }, 'The app can get it by its YouTube link instead.') : null,
      ),
      h('div', { class: 'row' }, button('Choose the audio file', choose, { kind: 'note' })),
    ],
    { class: 'dialog-small', onClose },
  );
}
