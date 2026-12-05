// ==================== INITIALIZE GAME ====================
import '../styles/main.scss';
import { Game } from './game.js';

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

    if (__CASSETTE__ && window.Cassette && typeof window.Cassette.started === 'function') {
        window.Cassette.started();
    }
});
