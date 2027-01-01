import { h } from './dom.ts';

export interface Tab {
  id: string;
  label: string;
  /** Builds the panel each time it is opened, so that it always shows the present settings. */
  panel(): (Node | null)[];
  leave?(): void;
}

/** One panel at a time. Arrow keys move between the tabs, Tab goes on into the panel. */
export function tabs(opts: { label: string; tabs: readonly Tab[]; start?: string; class?: string; onChange?: (id: string) => void }): { bar: HTMLElement; panel: HTMLElement; leave(): void } {
  const uid = `tabs-${Math.random().toString(36).slice(2)}`;
  let open: Tab | null = null;
  const panel = h('div', { class: `tab-panel ${opts.class ?? ''}`, role: 'tabpanel', id: `${uid}-panel` });
  const buttons = opts.tabs.map((tab) =>
    h('button', { type: 'button', role: 'tab', id: `${uid}-${tab.id}`, class: 'tab', 'aria-controls': panel.id, onClick: () => show(tab) }, tab.label),
  );

  function show(tab: Tab): void {
    if (tab === open) return;
    const first = open === null;
    open?.leave?.();
    open = tab;
    buttons.forEach((b, i) => {
      const on = opts.tabs[i] === tab;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on) panel.setAttribute('aria-labelledby', b.id);
    });
    panel.replaceChildren(...tab.panel().filter((node) => node !== null));
    if (!first) opts.onChange?.(tab.id);
  }

  const bar = h('div', { class: 'tab-bar', role: 'tablist', 'aria-label': opts.label }, buttons);
  bar.addEventListener('keydown', (e) => {
    const at = buttons.indexOf(e.target as HTMLButtonElement);
    const last = buttons.length - 1;
    const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[e.key];
    if (at < 0 || to === undefined) return;
    e.preventDefault();
    buttons[to].focus();
    show(opts.tabs[to]);
  });
  show(opts.tabs.find((t) => t.id === opts.start) ?? opts.tabs[0]);
  return { bar, panel, leave: () => open?.leave?.() };
}
