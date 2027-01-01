import { THEMES, usesTheme } from '../store/colors.ts';
import { BACKGROUND_NAME, EFFECT_NAME, HIT_SOUND_NAME, SKIN_NAME } from '../store/looks.ts';
import { getSettings, updateSettings } from '../store/settings.ts';
import { packLook, sharedLook, unpackLook, withoutLocked, withoutOwn, type SharedLook } from '../store/share.ts';
import type { Settings } from '../types.ts';
import { button, heading } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';

/** The look before the last one that was taken over, until the page is left. */
let before: SharedLook | null = null;

/** `show` puts a look on the small stage above, null the present one. */
export function shareControls(show: (settings: Settings | null) => void): HTMLElement {
  return h('div', { class: 'stack-40' }, copyPart(), pastePart(show));
}

function copyPart(): HTMLElement {
  const code = h('input', { type: 'text', class: 'text-field', readonly: true, 'aria-label': 'Your look as a code', hidden: true, onFocus: () => code.select() });
  const status = h('p', { class: 'hint', role: 'status' });
  const copy = async (): Promise<void> => {
    const look = sharedLook(getSettings());
    const shared = withoutOwn(look);
    const left = look.skin !== shared.skin || look.background !== shared.background || look.hitSound !== shared.hitSound;
    code.value = packLook(look);
    code.hidden = false;
    // Not allowed everywhere, for example on a page without https.
    const copied = await Promise.resolve(navigator.clipboard?.writeText(code.value).then(() => true)).catch(() => false);
    status.textContent = `${copied ? 'Copied.' : 'Copy this code.'}${left ? ' Your own files are not in it. Others see the usual ones instead.' : ''}`;
    if (!copied) code.focus();
  };
  return heading(
    'Share yours',
    h('p', { class: 'muted' }, 'A short code with your colors, notes, effects, hit sound, background and layout.'),
    h('div', { class: 'row' }, button('Copy my look', () => void copy())),
    code,
    status,
  );
}

function pastePart(show: (settings: Settings | null) => void): HTMLElement {
  const field = h('input', { type: 'text', class: 'text-field', placeholder: 'RHY-...', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Code of a look', maxlength: '2000' });
  const problem = h('p', { class: 'form-error', role: 'status' });
  // Both are there from the start, so that a screen reader says what appears in them.
  const found = h('div', { class: 'look-found', role: 'status' });
  const done = h('p', { role: 'status' });
  const actions = h('div', { class: 'row' });

  const check = (): void => {
    const text = field.value.trim();
    const read = text === '' ? null : unpackLook(text);
    problem.textContent = read && 'error' in read ? read.error : '';
    if (!read || 'error' in read) {
      found.replaceChildren();
      actions.replaceChildren();
      show(null);
      return;
    }
    const { look, notes } = withoutLocked(read.look);
    show({ ...getSettings(), ...look });
    done.textContent = '';
    found.replaceChildren(dots(look), h('p', null, nameOf(look)), ...notes.map((note) => h('p', { class: 'hint' }, note)));
    actions.replaceChildren(button('Use this look', () => use(look), { kind: 'note' }), button('Cancel', clear));
  };
  const clear = (): void => {
    field.value = '';
    check();
    offerUndo();
    field.focus();
  };
  const use = (look: SharedLook): void => {
    before = sharedLook(getSettings());
    updateSettings(look);
    field.value = '';
    check();
    offerUndo();
    actions.querySelector('button')?.focus();
  };
  const offerUndo = (): void => {
    if (!before) return;
    const old = before;
    done.textContent = 'This look is yours now.';
    actions.replaceChildren(
      button('Undo', () => {
        updateSettings(old);
        before = null;
        actions.replaceChildren();
        done.textContent = 'Your old look is back.';
        field.focus();
      }),
    );
  };
  const paste = async (): Promise<void> => {
    const text = await Promise.resolve(navigator.clipboard?.readText?.()).catch(() => undefined);
    if (text === undefined) {
      problem.textContent = 'Paste the code into the field.';
      field.focus();
      return;
    }
    field.value = text.trim().slice(0, 2000);
    check();
    if (field.value === '') problem.textContent = 'There is nothing to paste yet. Copy a look first.';
  };

  field.addEventListener('input', check);
  offerUndo();
  return heading(
    'Try another',
    h('p', { class: 'muted' }, 'You see it on the small stage first. Nothing changes until you use it.'),
    field,
    h('div', { class: 'row' }, button('Paste a look', () => void paste())),
    problem,
    found,
    done,
    actions,
  );
}

const dots = (look: SharedLook): HTMLElement =>
  h('span', { class: 'theme-dots', 'aria-hidden': 'true', style: { '--floor': look.colors.floor } }, look.colors.lanes.map((lane) => h('i', { style: { background: lane } })));

const nameOf = (look: SharedLook): string =>
  [
    THEMES.find((t) => usesTheme(look.colors, t.colors))?.name ?? 'Own colors',
    SKIN_NAME[look.skin], `Effect: ${EFFECT_NAME[look.effect]}`, `Sound: ${HIT_SOUND_NAME[look.hitSound]}`, BACKGROUND_NAME[look.background],
  ].join(', ');
