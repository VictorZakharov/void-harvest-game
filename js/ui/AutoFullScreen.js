// Full screen, as Last Stand does it (its src/ui/autoFullScreen.ts).
//
// The page goes full screen on its own at the player's first gesture, on a
// desktop and a phone alike: a browser allows it only from a gesture, and
// only from some (a mouse's press, a finger's lift, a key; not a finger's
// press, not Esc). A prompt at the top then offers "Back to window" for
// PROMPT_MS. Going back is remembered (COOKIE) and later visits don't ask,
// until the player goes full screen by hand (the pause menu's Fullscreen, the
// touch HUD's button: toggleFullScreen).
//
// Never where the page can't go full screen (an iPhone's Safari, a frame
// without allowfullscreen), where the app already runs in fullscreen display
// mode, under a test browser (navigator.webdriver) or with ?fullscreen=0;
// ?fullscreen=1 forces it for a test.
//
// In the page's full screen Esc stays the game's: the browser leaves the
// page's full screen on Esc and the key never reaches the page, so pausing
// took a second Esc. Where Esc can be locked (Chromium on a desktop) it is,
// and the browser then leaves on Esc held; elsewhere (Firefox, a phone's back
// gesture) leaving full screen unasked counts as the Esc.

import { isAutomated } from '../automation.js';

export const COOKIE = 'void-harvest-auto-full-screen';
export const PROMPT_MS = 10000;
const ACTIVATING = ['pointerdown', 'pointerup', 'keydown'];
/** controls that go full screen by hand own their press and click (entering on the press would make the click leave) */
const MANUAL = '[data-fullscreen]';

let armed = false;
let hideTimer = 0;
let leaving = false; // the page asked to leave: the change that follows is no Esc
let escKept = false; // Esc locked for the game
let onEscape = () => {};

const readCookie = () => document.cookie.split(';').some((c) => c.trim() === `${COOKIE}=off`);
const writeCookie = () => { document.cookie = `${COOKIE}=off; max-age=31536000; path=/; SameSite=Lax`; };
const removeCookie = () => { document.cookie = `${COOKIE}=; max-age=0; path=/; SameSite=Lax`; };
const enter = () => document.documentElement.requestFullscreen({ navigationUI: 'hide' });

function wanted() {
    if (!document.fullscreenEnabled || matchMedia('(display-mode: fullscreen)').matches) return false;
    if (readCookie()) return false;
    const q = new URLSearchParams(location.search).get('fullscreen');
    if (q === '1') return true;
    return !isAutomated() && q !== '0';
}

function prompt() {
    let el = document.getElementById('full-prompt');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'full-prompt';
    el.className = 'hidden';
    el.innerHTML = `<span>Full screen</span>
        <button type="button" class="btn btn-small fp-back">Back to window</button>`;
    el.querySelector('.fp-back').addEventListener('click', backToWindow);
    (document.getElementById('game-container') || document.body).appendChild(el);
    return el;
}

function showPrompt() {
    prompt().classList.remove('hidden');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hidePrompt, PROMPT_MS);
}

export function hidePrompt() {
    clearTimeout(hideTimer);
    document.getElementById('full-prompt')?.classList.add('hidden');
}

/** Whether `e` is one a browser lets a page go full screen from. */
function activates(e) {
    if (e.type === 'keydown') return e.key !== 'Escape';
    if (!e.pointerType) return false;
    const mouse = e.pointerType === 'mouse';
    return e.type === 'pointerdown' ? mouse : !mouse;
}

function onGesture(e) {
    if (!activates(e)) return;
    if (e.target instanceof Element && e.target.closest(MANUAL)) return;
    disarm();
    if (document.fullscreenElement) return;
    // asked inside the gesture's own event: a gesture saved for later isn't one any more
    try {
        enter().then(showPrompt, () => arm());
    } catch (err) {
        arm();
    }
}

function disarm() {
    armed = false;
    for (const t of ACTIVATING) window.removeEventListener(t, onGesture, true);
}

/** Waits for the first gesture, where this visit should go full screen. */
export function arm() {
    if (armed || !wanted()) return;
    armed = true;
    for (const t of ACTIVATING) window.addEventListener(t, onGesture, true);
}

function backToWindow() {
    writeCookie();
    hidePrompt();
    leaveFullScreen();
}

/** Full screen left by the page itself (Back to window, the Fullscreen buttons), not by the player's Esc. */
export function leaveFullScreen() {
    if (!document.fullscreenElement) return Promise.resolve(false);
    leaving = true;
    return document.exitFullscreen().then(() => true, () => { leaving = false; return false; });
}

/** The Fullscreen controls: in or out; going in by hand lets later visits go full screen on their own again. */
export function toggleFullScreen() {
    if (document.fullscreenElement) return leaveFullScreen();
    removeCookie();
    hidePrompt();
    return enter().catch(() => {});
}

function keepEsc() {
    const keyboard = navigator.keyboard;
    if (document.fullscreenElement) {
        keyboard?.lock?.(['Escape']).then(() => { escKept = !!document.fullscreenElement; }, () => {});
        return;
    }
    const asked = leaving;
    const held = escKept;
    leaving = escKept = false;
    keyboard?.unlock?.();
    // left by the browser on an Esc the page never saw: it still does what Esc does
    if (!asked && !held) onEscape();
}

/**
 * Set up once, as the page's script runs (before the game loads, so a gesture during
 * loading counts). `escape`: what Esc does in the game.
 */
export function initAutoFullScreen(escape) {
    if (escape) onEscape = escape;
    if (initAutoFullScreen.done) return;
    initAutoFullScreen.done = true;
    document.addEventListener('fullscreenchange', () => {
        if (!document.fullscreenElement) hidePrompt();
        document.body.classList.toggle('full-screen', !!document.fullscreenElement);
        keepEsc();
    });
    arm();
}

/** Whether it waits for a gesture now (tests). */
export const autoFullArmed = () => armed;

/**
 * Every Fullscreen control (`[data-fullscreen]`: the pause menu's, the touch HUD's):
 * a click goes in or out, its label and icon say which way, and it's left out
 * where the page can't go full screen (an iPhone's Safari).
 */
export function bindFullScreenButtons() {
    const buttons = [...document.querySelectorAll(MANUAL)];
    const sync = () => {
        const on = !!document.fullscreenElement;
        for (const b of buttons) {
            b.classList.toggle('on', on);
            const label = b.querySelector('.btn-label');
            if (label) label.textContent = on ? 'Exit fullscreen' : 'Fullscreen';
        }
    };
    for (const b of buttons) {
        b.classList.toggle('cant', !document.fullscreenEnabled);
        b.addEventListener('click', () => toggleFullScreen());
    }
    document.addEventListener('fullscreenchange', sync);
    sync();
}
