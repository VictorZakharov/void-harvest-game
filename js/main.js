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

    if (__CASSETTE__ && window.Cassette && typeof window.Cassette.started === 'function') {
        window.Cassette.started();
    }
});
