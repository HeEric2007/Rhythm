import { engine } from '../app/song.ts';
import { HitSounds } from '../audio/hitsounds.ts';
import { importSound, ownSound } from '../audio/ownsound.ts';
import { HIT_SOUND_NAME } from '../store/looks.ts';
import { getSettings, updateSettings } from '../store/settings.ts';
import { HIT_SOUNDS, type HitSoundId } from '../types.ts';
import { filePicker } from '../ui/cards.ts';
import { h } from '../ui/dom.ts';

const GAP_S = 0.16;

/** Once through the lanes, as loud as in the game. */
async function hear(id: HitSoundId): Promise<void> {
  await engine.unlock();
  engine.setEffectsVolume(getSettings().hitVolume);
  const sounds = new HitSounds(engine, id);
  await sounds.ready;
  const start = engine.context.currentTime + 0.02;
  for (let lane = 0; lane < 4; lane++) sounds.hit(lane, 0, start + lane * GAP_S);
  setTimeout(() => sounds.destroy(), 2500);
}

export function hitSoundControls(): Node[] {
  const own = h('div', { class: 'stack-8', hidden: getSettings().hitSound !== 'own' });
  const inputs = new Map<HitSoundId, HTMLInputElement>();
  let has = false;

  const choose = (hitSound: HitSoundId): void => {
    updateSettings({ hitSound });
    for (const [id, input] of inputs) input.checked = id === hitSound;
    own.hidden = hitSound !== 'own';
  };
  const picker = filePicker({
    label: 'Choose a sound',
    accept: 'audio/*',
    async pick(file) {
      await importSound(file, (data) => engine.decode(data));
      has = true;
      choose('own');
      void hear('own');
    },
  });
  own.append(picker.el, h('p', { class: 'hint' }, 'A short sound works best. Silence before it is cut, and so is everything after one second. It stays on this device.'));
  void ownSound().then((sound) => (has = sound !== null));

  const rows = HIT_SOUNDS.map((id) => {
    const input = h('input', { type: 'radio', name: 'hit-sound', value: id, checked: getSettings().hitSound === id, onChange: () => choose(id) });
    inputs.set(id, input);
    return h(
      'div',
      { class: 'sound-row' },
      h('label', null, input, h('span', null, HIT_SOUND_NAME[id])),
      id === 'off'
        ? null
        : h('button', { type: 'button', class: 'btn btn-quiet', 'aria-label': `Hear ${HIT_SOUND_NAME[id]}`, onClick: () => (id === 'own' && !has ? picker.open() : void hear(id)) }, 'Hear'),
    );
  });
  return [h('fieldset', { class: 'sounds' }, h('legend', { class: 'sr-only' }, 'Hit sound'), rows), own];
}
