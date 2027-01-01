import { SKIN_NAME } from '../store/looks.ts';
import { importPicture, ownPicture } from '../store/pictures.ts';
import { getSettings, updateSettings } from '../store/settings.ts';
import { lockReason } from '../store/unlocks.ts';
import { SKINS } from '../types.ts';
import { cards, filePicker } from '../ui/cards.ts';
import { toggle } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';
import { skinIcon } from '../ui/icons.ts';
import { tabs, type Tab } from '../ui/tabs.ts';
import { colorControls } from './colors.ts';
import { stagePreview } from './preview.ts';

let lastOpen = 'colors';

/** Everything about how the stage looks, under a small stage that shows it. */
export function lookTab(): Tab {
  let stop = (): void => {};
  return {
    id: 'look',
    label: 'Look',
    panel() {
      const preview = stagePreview();
      const parts: Tab[] = [
        { id: 'colors', label: 'Colors', panel: () => [colorControls()] },
        { id: 'notes', label: 'Notes', panel: () => [skinControls()] },
      ];
      const { bar, panel, leave } = tabs({ label: 'Look', tabs: parts, start: lastOpen, onChange: (id) => (lastOpen = id) });
      stop = () => {
        leave();
        preview.stop();
      };
      return [h('div', { class: 'look-head' }, preview.el, bar), panel];
    },
    leave: () => stop(),
  };
}

export const heading = (title: string, ...children: Node[]): HTMLElement => h('section', { class: 'stack-12' }, h('h3', null, title), children);

function skinControls(): HTMLElement {
  const s = getSettings();
  const own = h('div', { class: 'stack-8', hidden: s.skin !== 'image' });
  let has = false;
  const shapes = cards({
    label: 'Shape of the notes',
    cards: SKINS.map((id) => ({ value: id, label: SKIN_NAME[id], icon: skinIcon(id), locked: lockReason('skin', id) })),
    value: s.skin,
    onPick: (skin) => {
      own.hidden = skin !== 'image';
      if (skin === 'image' && !has) {
        picker.open();
        shapes.set(getSettings().skin);
      } else updateSettings({ skin });
    },
  });
  const picker = filePicker({
    label: 'Choose a picture',
    accept: 'image/*',
    async pick(file) {
      await importPicture('skin', file);
      has = true;
      updateSettings({ skin: 'image' });
      shapes.set('image');
    },
  });
  void ownPicture('skin').then((picture) => (has = picture !== null));
  own.append(
    picker.el,
    toggle('Color it like its lane', s.skinTint, (skinTint) => updateSettings({ skinTint })),
    h('p', { class: 'hint' }, 'The middle of your picture becomes the note. It stays on this device.'),
  );
  return heading('Shape', shapes.el, own);
}
