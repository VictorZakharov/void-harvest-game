// ==================== INITIALIZE GAME ====================
// The fonts ship with the game (Fontsource, SIL OFL 1.1), latin only:
// Cassette runs builds in an isolated frame, and no build should depend on
// another site to draw its text
import '@fontsource/orbitron/latin-500.css';
import '@fontsource/orbitron/latin-700.css';
import '@fontsource/orbitron/latin-900.css';
import '@fontsource/rajdhani/latin-500.css';
import '@fontsource/rajdhani/latin-600.css';
import '@fontsource/rajdhani/latin-700.css';
import '../styles/main.scss';
import { Game } from './game.js';
import { Pwa } from './ui/Pwa.js';
import { initAutoFullScreen, bindFullScreenButtons, autoFullArmed } from './ui/AutoFullScreen.js';

// Full screen at the first gesture, armed now so a tap while the game loads counts (js/ui/AutoFullScreen.js);
// leaving full screen on the browser's own Esc still does what Esc does
initAutoFullScreen(() => { if (window.game) window.game.input.escapePressed = true; });
window.autoFull = { armed: autoFullArmed }; // tests

/* global __CASSETTE__ */
window.addEventListener('load', async () => {
    // Cassette build: its SDK replaces localStorage with cloud saves, and
    // reads before `Cassette.ready` would see an empty save (a later write
    // would then overwrite the real one). The client also carries the
    // online rooms (js/net/rooms.js).
    if (__CASSETTE__ && window.Cassette) {
        try {
            await window.Cassette.ready;
            window.__cassetteClient = await window.Cassette.init();
        } catch (e) {
            console.warn('[cassette] SDK init failed; playing without it', e);
        }
    }

    window.game = new Game();
    // Installable app and offline play (site build only)
    window.pwa = new Pwa();
    bindFullScreenButtons();

    if (__CASSETTE__ && window.Cassette && typeof window.Cassette.started === 'function') {
        window.Cassette.started();
    }
});
