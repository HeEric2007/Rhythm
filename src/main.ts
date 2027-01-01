import '@fontsource-variable/archivo/standard.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/controls.css';
import './styles/screens.css';
import './styles/progress.css';
import './styles/library.css';
import './styles/gameplay.css';
import './styles/look.css';
import './styles/profile.css';
import './styles/online.css';
import './styles/party.css';
import { go, mountNav, setMotionOverride } from './app/nav.ts';
import { ON_SITE } from './app/platform.ts';
import { drawn, endStart, started } from './app/start.ts';
import { ONLINE } from './online/api.ts';
import { sendWaiting } from './online/boards.ts';
import { publishProfile } from './online/profile.ts';
import { homeScreen } from './screens/home.ts';
import { installScreen } from './screens/install.ts';
import { invitedTo, openTogether } from './screens/party.ts';
import { getSettings, onSettings } from './store/settings.ts';
import { parseVideoId } from './store/youtube.ts';
import { paintColors } from './ui/theme.ts';

setMotionOverride(getSettings().reducedMotion);
paintColors(getSettings().colors);
onSettings((settings) => paintColors(settings.colors));
mountNav(document.getElementById('app')!);

// Shared links look like /?v=<video id>.
const shared = new URLSearchParams(location.search).get('v');
const id = shared && parseVideoId(shared);
/** The site's addresses #mac and #windows lead straight to the install steps. */
function guide(): boolean {
  if (!ON_SITE || !/^#(mac|windows)$/.test(location.hash)) return false;
  go(installScreen(location.hash.slice(1) as 'mac' | 'windows'));
  return true;
}
if (ON_SITE) window.addEventListener('hashchange', guide);
/** Invites look like /#party=<code>. */
function invited(): void {
  const code = ONLINE && invitedTo(location.hash);
  if (code) openTogether('', code);
}
window.addEventListener('hashchange', invited);

// The start screen is on the screen first. Building the game takes a few frames.
void drawn().then(() => {
  if (guide()) void document.fonts.ready.then(drawn).then(endStart);
  else go(homeScreen(id ? { source: { kind: 'youtube', id } } : undefined));
});
void started.then(invited);
// What could not be sent the last time.
setTimeout(() => {
  void sendWaiting();
  void publishProfile();
}, 5000);
