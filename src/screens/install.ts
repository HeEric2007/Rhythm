import { go, type Screen } from '../app/nav.ts';
import { DOWNLOADS, REPO, type Platform } from '../app/links.ts';
import { thisComputer } from '../app/platform.ts';
import { button } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';
import { homeScreen } from './home.ts';
import macAllow from '../guide/mac-allow.webp';
import macBlocked from '../guide/mac-blocked.webp';
import macDrag from '../guide/mac-drag.webp';
import winMore from '../guide/windows-more.webp';
import winRun from '../guide/windows-run.webp';

export const PLATFORM_NAME: Record<Platform, string> = { mac: 'Mac', windows: 'Windows' };
/** Opens System Settings at the button that lets a blocked app run. */
const MAC_SECURITY = 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security';

interface Step {
  title: string;
  text: string;
  image?: { src: string; alt: string };
  action?: { label: string; href: string };
}

const steps: Record<Platform, Step[]> = {
  mac: [
    { title: 'Open the download', text: 'Wait until it has finished, then click it in your browser’s download list. It is called Rhythm-Mac.dmg and is in your Downloads folder.' },
    { title: 'Drag Rhythm onto Applications', text: 'Both are in the window that opens.', image: { src: macDrag, alt: 'The installer window, with Rhythm on the left and the Applications folder on the right' } },
    {
      title: 'Open Rhythm from Applications, then click Done',
      text: 'The first start takes a moment. Then your Mac says it could not check Rhythm. It says that about every app whose maker does not pay for an Apple developer account. Click Done, not the blue button.',
      image: { src: macBlocked, alt: 'The message “Rhythm” Not Opened, with the button Done' },
    },
    {
      title: 'Allow it once',
      text: 'This button takes you to the right place in System Settings. Click Open Anyway there. Your Mac asks once more: click Open Anyway again and use Touch ID or your password.',
      action: { label: 'Open Privacy & Security', href: MAC_SECURITY },
      image: { src: macAllow, alt: 'Privacy & Security settings, with Open Anyway next to the line about Rhythm' },
    },
  ],
  windows: [
    { title: 'Open the download', text: 'Wait until it has finished, then click it in your browser’s download list. It is called Rhythm-Windows.exe. If your browser warns you, choose Keep.' },
    {
      title: 'Click More info',
      text: 'Windows shows a blue window about every new app whose maker does not pay for a certificate.',
      image: { src: winMore, alt: 'Windows protected your PC, with the link More info' },
    },
    { title: 'Click Run anyway', text: 'Rhythm installs itself and opens. It needs no admin password.', image: { src: winRun, alt: 'The same window with the button Run anyway' } },
  ],
};

const after: Record<Platform, string> = {
  mac: 'That was it. From now on Rhythm opens like any other app.',
  windows: 'That was it. Rhythm is on your desktop and in the Start menu. No “Run anyway”? Then Smart App Control is on, and Windows does not let you make an exception for one app.',
};

/** Starts the download and stays on the page, which then shows what comes next. */
export function downloadLink(platform: Platform, label: string, kind: 'note' | 'receptor', onClick?: () => void): HTMLAnchorElement {
  return h('a', { class: `btn btn-${kind}`, href: DOWNLOADS[platform], onClick }, label);
}

export function installScreen(platform: Platform = thisComputer() ?? 'mac', started = false): Screen {
  const other: Platform = platform === 'mac' ? 'windows' : 'mac';
  const back = (): void => {
    history.replaceState(null, '', location.pathname);
    go(homeScreen());
  };
  const el = h(
    'main',
    { class: 'install' },
    h('header', { class: 'bar' }, button('Back', back, { kind: 'quiet' }), h('a', { class: 'btn btn-quiet', href: REPO, target: '_blank', rel: 'noopener' }, 'GitHub')),
    h(
      'div',
      { class: 'install-head stack-16' },
      h('h1', null, `Rhythm for ${PLATFORM_NAME[platform]}`),
      h('p', { class: 'lede', role: 'status' }, started ? 'Your download has started. Here is what to do with it.' : 'Play any YouTube link. It takes about a minute to set up, and only once.'),
      h(
        'div',
        { class: 'row' },
        started ? h('p', { class: 'muted' }, 'Nothing happened? ', h('a', { href: DOWNLOADS[platform] }, 'Download it again')) : downloadLink(platform, `Download for ${PLATFORM_NAME[platform]}`, 'note', () => void setTimeout(() => go(installScreen(platform, true)), 300)),
        h('a', { class: 'btn btn-quiet', href: `#${other}` }, `I have ${other === 'mac' ? 'a Mac' : 'Windows'}`),
      ),
    ),
    h(
      'ol',
      { class: 'steps' },
      steps[platform].map(({ title, text, image, action }) =>
        h(
          'li',
          null,
          h('div', { class: 'stack-12' }, h('h2', null, title), h('p', null, text), action ? h('p', null, h('a', { class: 'btn btn-note', href: action.href }, action.label)) : null),
          image ? h('img', { ...image, loading: 'lazy' }) : null,
        ),
      ),
    ),
    h('p', { class: 'install-end' }, after[platform]),
  );
  return {
    el,
    enter() {
      document.title = `Get Rhythm for ${PLATFORM_NAME[platform]}`;
      history.replaceState(null, '', `#${platform}`);
    },
  };
}
