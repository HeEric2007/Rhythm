import { reducedMotion } from '../app/nav.ts';
import { BACKGROUND_NAME, EFFECT_NAME, SKIN_NAME } from '../store/looks.ts';
import { DEFAULT_SHAPE, SHAPE_RANGE } from '../store/layout.ts';
import { importPicture, ownPicture } from '../store/pictures.ts';
import { getSettings, updateSettings } from '../store/settings.ts';
import { lockReason } from '../store/unlocks.ts';
import { BACKGROUNDS, EFFECTS, SKINS, type Settings, type StageShape } from '../types.ts';
import { cards, filePicker } from '../ui/cards.ts';
import { button, choice, heading, slider, toggle } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';
import { backgroundIcon, effectIcon, skinIcon } from '../ui/icons.ts';
import { tabs, type Tab } from '../ui/tabs.ts';
import { colorControls } from './colors.ts';
import { stagePreview } from './preview.ts';
import { shareControls } from './share-look.ts';

let lastOpen = 'colors';
const share = (v: number): string => `${Math.round(v * 100)}%`;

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
        { id: 'notes', label: 'Notes', panel: () => [h('div', { class: 'stack-40' }, skinControls(), effectControls())] },
        { id: 'stage', label: 'Stage', panel: () => [stageControls()] },
        { id: 'layout', label: 'Layout', panel: () => [layoutControls()] },
        { id: 'share', label: 'Share', panel: () => [shareControls(preview.show)], leave: () => preview.show(null) },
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

function effectControls(): HTMLElement {
  const effects = cards({
    label: 'When you hit a note',
    class: 'effects',
    cards: EFFECTS.map((id) => ({ value: id, label: EFFECT_NAME[id], icon: effectIcon(id), locked: lockReason('effect', id) })),
    value: getSettings().effect,
    onPick: (effect) => updateSettings({ effect }),
  });
  const calm = h('p', { class: 'hint', hidden: !reducedMotion() }, 'With less motion every effect is a short, calm glow.');
  return heading('Hit effect', effects.el, calm);
}

function stageControls(): HTMLElement {
  const s = getSettings();
  const own = h('div', { class: 'stack-8', hidden: s.background !== 'image' });
  let has = false;
  const places = cards({
    label: 'Background',
    class: 'scenes',
    cards: BACKGROUNDS.map((id) => ({ value: id, label: BACKGROUND_NAME[id], icon: backgroundIcon(id), locked: null })),
    value: s.background,
    onPick: (background) => {
      own.hidden = background !== 'image';
      if (background === 'image' && !has) {
        picker.open();
        places.set(getSettings().background);
      } else updateSettings({ background });
    },
  });
  const picker = filePicker({
    label: 'Choose a picture',
    accept: 'image/*',
    async pick(file) {
      await importPicture('background', file);
      has = true;
      updateSettings({ background: 'image' });
      places.set('image');
    },
  });
  void ownPicture('background').then((picture) => (has = picture !== null));
  own.append(
    picker.el,
    slider({ label: 'Darken the picture', min: 0, max: 1, step: 0.05, value: s.backgroundDim, format: share, onInput: (backgroundDim) => updateSettings({ backgroundDim }) }).el,
    h('p', { class: 'hint' }, 'The darker it is, the easier the notes are to see. It stays on this device.'),
  );
  return h(
    'div',
    { class: 'stack-24' },
    heading('Background', places.el, own),
    slider({ label: 'Stage lights', min: 0, max: 1, step: 0.05, value: s.stageLight, format: share, onInput: (stageLight) => updateSettings({ stageLight }) }).el,
  );
}

/** The camera is stored as a size, but players think in angles. */
const angle = (v: number): string => `${Math.round(v * 90)}°`;

function layoutControls(): HTMLElement {
  const el = h('div', { class: 'stack-24' });
  const change = (patch: Partial<StageShape>): void => void updateSettings({ layout: { ...getSettings().layout, ...patch } });
  const size = (key: keyof typeof SHAPE_RANGE, label: string, format: (v: number) => string): HTMLElement => {
    const [min, max, step] = SHAPE_RANGE[key];
    return slider({ label, min, max, step, value: getSettings().layout[key], format, onInput: (v) => change({ [key]: v }) }).el;
  };
  const build = (): void => {
    const { view, scroll, layout } = getSettings();
    const camera = size('camera', 'Camera angle', angle);
    const direction = choice<Settings['scroll']>({ label: 'Notes move (flat view)', options: [{ value: 'down', label: 'Down' }, { value: 'up', label: 'Up' }], value: scroll, onChange: (v) => updateSettings({ scroll: v }) });
    const turn = (v: Settings['view']): void => {
      camera.hidden = v === 'flat';
      direction.hidden = v === 'stage';
    };
    turn(view);
    el.replaceChildren(
      choice<Settings['view']>({
        label: 'View', options: [{ value: 'stage', label: '3D' }, { value: 'flat', label: 'Flat' }], value: view,
        onChange: (v) => {
          updateSettings({ view: v });
          turn(v);
        },
      }),
      camera,
      direction,
      size('laneWidth', 'Lane width', share),
      size('noteSize', 'Note size', share),
      choice<StageShape['combo']>({
        label: 'Combo', options: [{ value: 'center', label: 'Middle' }, { value: 'above', label: 'Top' }, { value: 'side', label: 'Side' }, { value: 'off', label: 'Off' }],
        value: layout.combo, onChange: (combo) => change({ combo }),
      }),
      corners(layout.score, (score) => change({ score })),
      h('p', { class: 'hint' }, 'Notes are on the beat in every layout. On a narrow screen, what has no room beside the lanes goes to the top.'),
      h('div', { class: 'row' }, button('Reset layout', () => {
        updateSettings({ layout: DEFAULT_SHAPE });
        build();
      })),
    );
  };
  build();
  return el;
}

function corners(value: StageShape['score'], onChange: (v: StageShape['score']) => void): HTMLElement {
  const el = choice<StageShape['score']>({
    label: 'Score',
    options: [{ value: 'topLeft', label: 'Top left' }, { value: 'topRight', label: 'Top right' }, { value: 'bottomLeft', label: 'Bottom left' }, { value: 'bottomRight', label: 'Bottom right' }],
    value,
    onChange,
  });
  el.classList.add('corners');
  return el;
}
