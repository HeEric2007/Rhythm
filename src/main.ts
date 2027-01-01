import '@fontsource-variable/archivo/standard.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/controls.css';
import './styles/screens.css';
import { go, mountNav, setMotionOverride } from './app/nav.ts';
import { homeScreen } from './screens/home.ts';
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
go(homeScreen(id ? { source: { kind: 'youtube', id } } : undefined));
