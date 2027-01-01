import { cleanName, MAX_ABOUT } from '../online/names.ts';
import { ACCENTS, BANNER_IDS, PICTURE_IDS, SLOTS, type BannerId, type PictureId, type Slot } from '../online/portraits.ts';
import { keepPicture, openPicture, ownPicture, packPicture, pictureOf } from '../store/own-pictures.ts';
import { getProfile, updateProfile } from '../store/profile.ts';
import { cards, filePicker } from '../ui/cards.ts';
import { button, heading, openDialog, swatch } from '../ui/controls.ts';
import { cropper } from '../ui/cropper.ts';
import { h } from '../ui/dom.ts';
import { BANNER_NAME, bannerPicture, PICTURE_NAME, portrait } from '../ui/portraits.ts';

const IMAGES = 'image/png,image/jpeg,image/webp,image/avif,image/gif';

/** Every change counts at once, as in the settings. `onClose` is told when the player is done. */
export function editProfile(onClose: () => void): void {
  const start = getProfile();
  const preview = h('div', { class: 'edit-preview', 'aria-hidden': 'true' });
  const paint = (): void => {
    const now = getProfile();
    preview.style.setProperty('--accent', now.accent);
    preview.replaceChildren(h('div', { class: 'player-banner' }, bannerPicture(pictureOf(now, 'banner'), now.accent, 1008)), portrait({ picture: pictureOf(now, 'picture'), accent: now.accent }, 72));
  };

  const nameHint = h('p', { class: 'hint', role: 'status' });
  const name = h('input', { type: 'text', class: 'text-field', value: start.name, maxlength: '40', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false' });
  name.addEventListener('input', () => {
    const clean = cleanName(name.value);
    if (clean) updateProfile({ name: clean });
    nameHint.textContent = clean ? '' : 'A name has 2 to 20 letters or numbers.';
  });
  name.addEventListener('keydown', (e) => e.key === 'Enter' && dialog.close());

  const count = h('span', { class: 'hint num' });
  const about = h('textarea', { class: 'text-field about-field', rows: '3', maxlength: String(MAX_ABOUT), placeholder: 'A line about you, if you like' });
  about.value = start.about;
  const countLetters = (): void => void (count.textContent = `${about.value.length} of ${MAX_ABOUT}`);
  about.addEventListener('input', () => {
    updateProfile({ about: about.value });
    countLetters();
  });
  countLetters();

  const picture = slotControls('picture', paint);
  const banner = slotControls('banner', paint);
  let frame = 0;
  const dialog = openDialog(
    'Edit profile',
    [
      preview,
      h('section', { class: 'stack-16' }, h('label', { class: 'field' }, 'Name', name, nameHint), h('label', { class: 'field' }, h('span', { class: 'field-head' }, h('span', null, 'About you'), count), about)),
      picture.el,
      banner.el,
      accentControls(() => {
        // A color picker that is dragged changes faster than the screen.
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          paint();
          picture.redraw();
          banner.redraw();
        });
      }),
    ],
    { onClose, class: 'edit-profile' },
  );
  paint();
  if (!start.name) name.focus();
}

/** The drawn pictures wear the color of the profile, so they are drawn again when it changes. */
function slotControls(slot: Slot, onChange: () => void): { el: HTMLElement; redraw(): void } {
  const isPicture = slot === 'picture';
  const box = h('div', { class: 'stack-12' });
  const set = (id: string): void => {
    updateProfile(isPicture ? { picture: id as PictureId | 'own' } : { banner: id as BannerId | 'own' });
    onChange();
  };

  const choose = async (file: File): Promise<void> => {
    const img = await openPicture(file);
    const { width, height } = SLOTS[slot];
    const crop = cropper(img, { width, height, round: isPicture });
    const problem = h('p', { class: 'form-error', role: 'status' });
    const close = (): void => {
      URL.revokeObjectURL(img.src);
      void show().then(() => box.querySelector<HTMLElement>('.card[aria-pressed="true"]')?.focus());
    };
    const use = async (): Promise<void> => {
      try {
        await keepPicture(slot, await packPicture(slot, crop.draw()));
      } catch (err) {
        problem.textContent = (err as Error).message;
        return;
      }
      set('own');
      close();
    };
    box.replaceChildren(crop.el, problem, h('div', { class: 'row' }, button(isPicture ? 'Use this picture' : 'Use this banner', () => void use(), { kind: 'note' }), button('Cancel', close)));
    crop.focus();
  };

  async function show(): Promise<void> {
    const own = await ownPicture(slot);
    const now = getProfile();
    const drawn = isPicture
      ? PICTURE_IDS.map((value) => ({ value: value as string, label: PICTURE_NAME[value], icon: portrait({ picture: value, accent: now.accent }, 48), locked: null }))
      : BANNER_IDS.map((value) => ({ value: value as string, label: BANNER_NAME[value], icon: bannerPicture(value, now.accent, 400), locked: null }));
    const mine = own && { value: 'own', label: 'Your own', icon: isPicture ? portrait({ picture: own, accent: now.accent }, 48) : bannerPicture(own, now.accent), locked: null };
    const file = filePicker({ label: own ? 'Choose another picture' : 'Use your own picture', accept: IMAGES, pick: choose });
    box.replaceChildren(
      cards({ label: isPicture ? 'Pictures' : 'Banners', class: isPicture ? 'picture-cards' : 'banner-cards', cards: [...(mine ? [mine] : []), ...drawn], value: now[slot], onPick: set }).el,
      file.el,
    );
  }
  void show();
  return {
    el: heading(isPicture ? 'Picture' : 'Banner', box),
    redraw: () => void (box.querySelector('.cards') && show()),
  };
}

function accentControls(onChange: () => void): HTMLElement {
  const buttons = ACCENTS.map((color, i) =>
    h('button', { type: 'button', class: 'accent', 'aria-label': `Color ${i + 1}`, style: { '--accent': color }, onClick: () => set(color) }),
  );
  const own = swatch('Any color', getProfile().accent, (color) => set(color, false));
  const mark = (color: string): void => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(ACCENTS[i] === color)));
  function set(color: string, shared = true): void {
    updateProfile({ accent: color });
    mark(color);
    if (shared) own.set(color);
    onChange();
  }
  mark(getProfile().accent);
  return heading('Color', h('div', { class: 'accents' }, buttons, own.el));
}
