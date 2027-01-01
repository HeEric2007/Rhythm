import { getAccount, onAccount } from '../online/account.ts';
import { ONLINE } from '../online/api.ts';
import { accountCode, deleteOnlineProfile, getOwnPlayer, unsentPictures, useAccountCode } from '../online/profile.ts';
import { sendPastRuns } from '../online/boards.ts';
import type { Account, PublicProfile } from '../online/protocol.ts';
import { button, heading, openDialog } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';
import { goOnlineFirst } from './go-online.ts';
import { HIDDEN, openPlayer } from './player.ts';

/** On the player's own profile: what others see of it, and the account. Null when this build has no online server. */
export function onlinePart(show: (profile: PublicProfile | null) => void): { el: HTMLElement; refresh(): void; leave(): void } | null {
  if (!ONLINE) return null;
  const body = h('div', { class: 'stack-12' });
  const note = h('p', { class: 'hint', role: 'status' });
  const el = h('section', { class: 'stack-12', 'aria-labelledby': 'online-title' }, h('h2', { id: 'online-title' }, 'Online'), body, note);

  function paint(): void {
    const account = getAccount();
    note.textContent = '';
    if (account) {
      body.replaceChildren(
        h('p', { class: 'muted' }, 'Other players can open your profile from the leaderboards and the ranking.'),
        h('div', { class: 'row' }, button('See it as others do', () => openPlayer(account.id)), button('Account', openAccount, { kind: 'quiet' })),
      );
    } else {
      body.replaceChildren(
        h('p', { class: 'muted' }, 'This profile is only on this computer. Go online to show it to other players and to be on the leaderboards.'),
        h('div', { class: 'row' }, button('Go online', () => void goOnlineFirst())),
      );
    }
  }

  async function refresh(): Promise<void> {
    const account = getAccount();
    if (!account) return show(null);
    try {
      const { profile, problem } = await getOwnPlayer();
      if (getAccount()?.id !== account.id) return;
      show(profile);
      const unsent = problem ? [] : await unsentPictures();
      const pictures = unsent.map((slot) => (slot === 'picture' ? 'picture' : 'banner')).join(' and ');
      note.textContent = problem ? `Others still see your profile as it was before. ${problem}` : profile.hidden ? HIDDEN : pictures ? `Others see a drawn ${pictures} instead of your own, because this browser can't save it for them. Chrome and the app can.` : '';
    } catch (err) {
      if (getAccount()) note.textContent = (err as Error).message;
    }
  }

  const stop = onAccount(() => {
    paint();
    void refresh();
  });
  paint();
  return { el, refresh: () => void refresh(), leave: stop };
}

function openAccount(): void {
  const account = getAccount();
  if (!account) return;
  const dialog = openDialog('Account', [h('p', { class: 'muted' }, `You are online as ${account.name}.`), codePart(account), leavePart(() => dialog.close())], { class: 'dialog-small' });
}

function codePart(account: Account): HTMLElement {
  const code = h('input', { type: 'text', class: 'text-field', readonly: true, 'aria-label': 'Your account code', hidden: true, onFocus: () => code.select() });
  const status = h('p', { class: 'hint', role: 'status' });
  const copy = async (): Promise<void> => {
    const text = accountCode(account);
    const copied = await Promise.resolve(navigator.clipboard?.writeText(text).then(() => true)).catch(() => false);
    status.textContent = copied ? 'Copied. Paste it on the other computer.' : 'Copy this code.';
    if (copied) return;
    code.value = text;
    code.hidden = false;
    code.focus();
  };
  return heading(
    'Play on another computer',
    h('p', null, 'Copy your account code. On the other computer, choose Go online, then "I have an account code".'),
    h('p', { class: 'warning' }, 'Keep the code secret, like a password. Whoever has it can play as you and delete your profile. Nobody from Rhythm will ever ask for it.'),
    h('div', { class: 'row' }, button('Copy my account code', () => void copy())),
    code,
    status,
  );
}

function leavePart(done: () => void): HTMLElement {
  const box = h('div', { class: 'stack-12' });
  const problem = h('p', { class: 'form-error', role: 'alert' });
  const start = (focus = false): void => {
    const leave = button('Go offline and delete my online profile', sure);
    box.replaceChildren(h('div', { class: 'row' }, leave));
    if (focus) leave.focus();
  };
  async function remove(): Promise<void> {
    try {
      await deleteOnlineProfile();
      done();
    } catch (err) {
      problem.textContent = (err as Error).message;
    }
  }
  function sure(): void {
    const keep = button('Keep it', () => start(true), { kind: 'quiet' });
    problem.textContent = '';
    box.replaceChildren(
      h('p', null, 'This deletes your name, your pictures and all your scores from the server at once. It can not be undone. Everything on this computer stays.'),
      h('div', { class: 'row' }, button('Delete my online profile', () => void remove()), keep),
      problem,
    );
    keep.focus();
  }
  start();
  return heading('Leave', box);
}

/** For players who are online on another computer already. */
export function openAccountCode(onDone: (account: Account) => void): void {
  const field = h('input', { type: 'text', class: 'text-field', id: 'account-code', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '80' });
  const problem = h('p', { class: 'form-error', role: 'alert' });
  const use = button('Use this code', () => {}, { kind: 'note', type: 'submit' });
  const submit = async (e: Event): Promise<void> => {
    e.preventDefault();
    problem.textContent = '';
    use.disabled = true;
    try {
      const account = await useAccountCode(field.value);
      void sendPastRuns();
      dialog.close();
      onDone(account);
    } catch (err) {
      problem.textContent = (err as Error).message;
      use.disabled = false;
      field.focus();
    }
  };
  const dialog = openDialog(
    'Use an account code',
    [
      h('p', null, 'On the other computer, open your profile, then Account, and copy the code there.'),
      h(
        'form',
        { class: 'stack-16', novalidate: true, onSubmit: (e: Event) => void submit(e) },
        h('div', { class: 'stack-4' }, h('label', { for: 'account-code' }, 'Account code'), field, problem),
        h('p', { class: 'hint' }, 'The name, text, pictures and color of that profile replace the ones on this computer. Songs, scores and levels here stay.'),
        h('div', { class: 'row' }, use, button('Cancel', () => dialog.close(), { kind: 'quiet' })),
      ),
    ],
    { class: 'dialog-small' },
  );
  field.focus();
}
