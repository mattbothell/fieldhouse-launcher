import { createRoot } from 'react-dom/client';
import { App } from './App';
import { startFocusEngine } from './focus';
import { KeyboardOverlay } from './Keyboard';
import './styles.css';

// The same page runs in two windows: the home screen, and (with ?keyboard) the
// see-through remote keyboard that opens over other apps.
const keyboard = new URLSearchParams(location.search).has('keyboard');
if (keyboard) document.documentElement.classList.add('kb-mode', ...(window.launcher ? [] : ['kb-preview']));

startFocusEngine();
createRoot(document.getElementById('root')!).render(keyboard ? <KeyboardOverlay /> : <App />);
