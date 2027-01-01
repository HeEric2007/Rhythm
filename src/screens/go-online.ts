import { getAccount, goOnline } from '../online/account.ts';
import { sendPastRuns } from '../online/boards.ts';
import { cleanName } from '../online/names.ts';
import { publishProfile } from '../online/profile.ts';
import type { Account } from '../online/protocol.ts';
import { getProfile } from '../store/profile.ts';
import { button, openDialog } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';
import { openAccountCode } from './online-profile.ts';

/**
 * The player of this device on the online server. Asks for a name the first time, and says what others will see.
 * Resolves to null when the player would rather not.
 */
export function goOnlineFirst(): Promise<Account | null> {
  const known = getAccount();
  if (known) return Promise.resolve(known);
  return new Promise((resolve) => {
    let account: Account | null = null;
    const problem = h('p', { class: 'form-error', role: 'alert' });
    const name = h('input', { type: 'text', class: 'text-field', id: 'online-name', value: getProfile().name, maxlength: '40', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'online-name-hint' });
    const join = button('Go online', () => {}, { kind: 'note', type: 'submit' });

    const submit = async (e: Event): Promise<void> => {
      e.preventDefault();
      const chosen = cleanName(name.value);
      if (!chosen) {
        problem.textContent = 'Choose a name with 2 to 20 letters.';
        name.focus();
        return;
      }
      problem.textContent = '';
      join.disabled = true;
      try {
        account = await goOnline(chosen);
        void publishProfile();
        void sendPastRuns();
        dialog.close();
      } catch (err) {
        problem.textContent = (err as Error).message;
        join.disabled = false;
      }
    };

    const useCode = (): void =>
      openAccountCode((same) => {
        account = same;
        dialog.close();
      });

    const dialog = openDialog(
      'Go online',
      [
        h('p', null, 'See how you compare with other players, and play together.'),
        h(
          'form',
          { class: 'stack-16', novalidate: true, onSubmit: (e: Event) => void submit(e) },
          h('div', { class: 'stack-4' }, h('label', { for: 'online-name' }, 'Your name'), name, h('p', { class: 'hint', id: 'online-name-hint' }, 'A nickname is best. Everyone can see it.'), problem),
          h(
            'div',
            { class: 'stack-4' },
            h('h3', null, 'What others see'),
            h('ul', { class: 'plain-list' }, h('li', null, 'Your profile: name, picture, banner, the line about you, and level'), h('li', null, 'Your best scores on YouTube songs and the demo song, and your place in the ranking')),
            h('p', { class: 'hint' }, 'Songs from your own files stay private. There is no email and no password, and you can leave again at any time.'),
          ),
          h('div', { class: 'row' }, join, button('Not now', () => dialog.close(), { kind: 'quiet' })),
          h('div', { class: 'row' }, button('I have an account code', useCode, { kind: 'quiet' })),
        ),
      ],
      { class: 'dialog-small', onClose: () => resolve(account) },
    );
    name.focus();
  });
}
