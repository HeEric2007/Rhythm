import { h } from './dom.ts';

export function button(
  label: string,
  onClick: () => void,
  opts: { kind?: 'note' | 'receptor' | 'quiet'; hint?: string; class?: string; type?: 'button' | 'submit' } = {},
): HTMLButtonElement {
  return h(
    'button',
    { type: opts.type ?? 'button', class: `btn btn-${opts.kind ?? 'receptor'} ${opts.class ?? ''}`, onClick },
    h('span', null, label),
    opts.hint ? h('kbd', { 'aria-hidden': 'true' }, opts.hint) : null,
  );
}

export function slider(opts: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (v: number) => string;
  onInput: (v: number) => void;
}): { el: HTMLElement; set(v: number): void } {
  const out = h('output', { class: 'num' }, opts.format(opts.value));
  // A label belongs to the first control inside it, and that is the output.
  const input = h('input', { type: 'range', 'aria-label': opts.label, min: opts.min, max: opts.max, step: opts.step, value: String(opts.value) });
  const paint = (): void => {
    const v = Number(input.value);
    out.textContent = opts.format(v);
    input.setAttribute('aria-valuetext', opts.format(v));
    input.style.setProperty('--fill', `${((v - opts.min) / (opts.max - opts.min)) * 100}%`);
  };
  input.addEventListener('input', () => {
    paint();
    opts.onInput(Number(input.value));
  });
  paint();
  return {
    el: h('label', { class: 'field' }, h('span', { class: 'field-head' }, h('span', null, opts.label), out), input),
    set(v) {
      input.value = String(v);
      paint();
    },
  };
}

export function choice<T extends string>(opts: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}): HTMLElement {
  const name = `choice-${Math.random().toString(36).slice(2)}`;
  return h(
    'fieldset',
    { class: 'field choice' },
    h('legend', null, opts.label),
    h(
      'div',
      { class: 'choice-row' },
      opts.options.map((o) =>
        h(
          'label',
          null,
          h('input', { type: 'radio', name, value: o.value, checked: o.value === opts.value, onChange: () => opts.onChange(o.value) }),
          h('span', null, o.label),
        ),
      ),
    ),
  );
}

export function toggle(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', role: 'switch', checked: value });
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'field toggle' }, h('span', null, label), input);
}

/** A sample that opens the browser's colour picker. */
export function swatch(label: string, value: string, onInput: (v: string) => void): { el: HTMLElement; set(v: string): void } {
  const input = h('input', { type: 'color', value });
  input.addEventListener('input', () => onInput(input.value));
  return {
    el: h('label', { class: 'swatch' }, input, h('span', null, label)),
    set(v) {
      input.value = v;
    },
  };
}

/** Modal on the native <dialog>: focus trap, Escape and inert background come for free. */
export function openDialog(title: string, content: (Node | null)[], opts: { onClose?: () => void; class?: string } = {}): { close(): void; el: HTMLDialogElement } {
  const id = `dialog-${Math.random().toString(36).slice(2)}`;
  const el = h(
    'dialog',
    { class: `dialog ${opts.class ?? ''}`, 'aria-labelledby': id },
    h(
      'div',
      { class: 'dialog-body' },
      h('header', { class: 'dialog-head' }, h('h2', { id }, title), button('Done', () => el.close(), { kind: 'quiet' })),
      content,
    ),
  );
  el.addEventListener('close', () => {
    el.remove();
    opts.onClose?.();
  });
  el.addEventListener('pointerdown', (e) => {
    if (e.target === el) el.close();
  });
  // Game and menu shortcuts must not hear keys meant for the dialog.
  el.addEventListener('keydown', (e) => e.stopPropagation());
  document.body.append(el);
  el.showModal();
  return { close: () => el.close(), el };
}

/** A part of a panel under its title. */
export const heading = (title: string, ...children: Node[]): HTMLElement => h('section', { class: 'stack-12' }, h('h3', null, title), children);
