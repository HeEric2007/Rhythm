import { h } from './dom.ts';

export interface Card<T extends string> {
  value: T;
  label: string;
  /** Decoration only; the label says it all. */
  icon?: Node;
  /** What the player has to do first, or null. */
  locked: string | null;
}

/** Pictures to pick one from. Locked ones can be reached and read, but not picked. */
export function cards<T extends string>(opts: {
  label: string;
  cards: readonly Card<T>[];
  value: T | null;
  onPick: (value: T) => void;
  class?: string;
}): { el: HTMLElement; set(value: T | null): void } {
  const buttons = opts.cards.map(({ value, label, icon, locked }) =>
    h(
      'button',
      {
        type: 'button', class: 'card', 'data-value': value, 'aria-disabled': locked === null ? null : 'true',
        'aria-label': locked === null ? null : `${label}, locked. ${locked}`,
        onClick: () => {
          if (locked !== null) return;
          set(value);
          opts.onPick(value);
        },
      },
      icon ? h('span', { class: 'card-icon', 'aria-hidden': 'true' }, icon) : null,
      h('span', { class: 'card-name' }, label),
      locked === null ? null : h('span', { class: 'card-lock' }, locked),
    ),
  );
  const set = (value: T | null): void =>
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(opts.cards[i].value === value && opts.cards[i].locked === null)));
  set(opts.value);
  return { el: h('div', { class: `cards ${opts.class ?? ''}`, role: 'group', 'aria-label': opts.label }, buttons), set };
}

/** A hidden file input with a button in front, and room for what went wrong. */
export function filePicker(opts: { label: string; accept: string; pick: (file: File) => Promise<void> }): { el: HTMLElement; open(): void } {
  const status = h('p', { class: 'form-error', role: 'status' });
  const input = h('input', { type: 'file', accept: opts.accept, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  const open = (): void => input.click();
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    status.textContent = '';
    void opts.pick(file).catch((err: unknown) => {
      status.textContent = err instanceof Error ? err.message : 'That did not work. Try another file.';
    });
  });
  return { el: h('div', { class: 'stack-4' }, h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-receptor', onClick: open }, opts.label), input), status), open };
}
