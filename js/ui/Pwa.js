// The installable app (site build only: scripts/pwa-plugin.js makes the
// manifest and sw.js). Registers the service worker, offers Install on
// phones and tablets, and says when a new version is ready.
//
// The Install button shows on every phone and tablet that hasn't installed
// the game: browsers that offer their own prompt (Chrome, Edge, Samsung)
// get it, the rest (Safari, Firefox) the steps for their menu.

/* global __PWA__ */
const ENABLED = typeof __PWA__ !== 'undefined' && __PWA__;

const installed = () => matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches
    || navigator.standalone === true;

function installSteps() {
    const ua = navigator.userAgent;
    const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    if (apple) return 'Tap <b>Share</b> <span class="install-glyph">⎋</span>, then <b>Add to Home Screen</b>.';
    if (/Firefox/.test(ua)) return 'Open the menu <b>⋮</b>, then <b>Install</b>.';
    return 'Open the browser menu <b>⋮</b>, then <b>Install app</b> or <b>Add to Home screen</b>.';
}

export class Pwa {
    constructor() {
        if (!ENABLED) return;
        this.prompt = null;
        this.register();
        this.buildInstall();
    }

    register() {
        if (!('serviceWorker' in navigator)) return;
        // An update, not the first install: the page had a worker already
        const hadWorker = !!navigator.serviceWorker.controller;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (hadWorker) this.showUpdate();
        });
        navigator.serviceWorker.register('sw.js').catch((e) => console.warn('[pwa] service worker not registered', e));
    }

    buildInstall() {
        const guide = document.getElementById('guide-btn');
        if (!guide || installed()) return;
        const wrap = document.createElement('div');
        wrap.className = 'install-wrap';
        wrap.innerHTML = `
            <button type="button" id="install-btn" class="btn" title="Install the game on this device">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>
                Install
            </button>
            <div class="install-steps hidden" role="dialog" aria-label="How to install"></div>`;
        guide.before(wrap);
        this.installWrap = wrap;
        const steps = wrap.querySelector('.install-steps');
        wrap.querySelector('#install-btn').addEventListener('click', async (e) => {
            e.stopPropagation();
            if (this.prompt) {
                const p = this.prompt;
                this.prompt = null;
                p.prompt();
                await p.userChoice.catch(() => null);
                return;
            }
            steps.innerHTML = installSteps();
            steps.classList.toggle('hidden');
        });
        document.addEventListener('pointerdown', (e) => {
            if (!wrap.contains(e.target)) steps.classList.add('hidden');
        });
        // Chrome, Edge and Samsung offer their own install prompt
        addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            this.prompt = e;
        });
        addEventListener('appinstalled', () => wrap.remove());
    }

    showUpdate() {
        if (document.getElementById('update-toast')) return;
        const toast = document.createElement('div');
        toast.id = 'update-toast';
        toast.innerHTML = `
            <span>A new version is ready</span>
            <button type="button" class="btn btn-small" data-act="reload">Reload</button>
            <button type="button" class="update-close" data-act="close" aria-label="Later">&times;</button>`;
        toast.addEventListener('click', (e) => {
            const act = e.target.closest('[data-act]')?.dataset.act;
            if (act === 'reload') location.reload();
            if (act === 'close') toast.remove();
        });
        document.getElementById('game-container')?.appendChild(toast);
    }
}
