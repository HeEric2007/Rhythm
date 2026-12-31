import '@fontsource-variable/archivo/standard.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/controls.css';
import './styles/screens.css';
import { go, mountNav, setMotionOverride } from './app/nav.ts';
import { homeScreen } from './screens/home.ts';
import { getSettings } from './store/settings.ts';
import { parseVideoId } from './store/youtube.ts';

setMotionOverride(getSettings().reducedMotion);
mountNav(document.getElementById('app')!);

// Shared links look like /?v=<video id>.
const shared = new URLSearchParams(location.search).get('v');
const id = shared && parseVideoId(shared);
go(homeScreen(id ? { source: { kind: 'youtube', id } } : undefined));
