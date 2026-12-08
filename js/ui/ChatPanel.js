// ==================== ONLINE CO-OP: CHAT PANEL ====================
// The party's chat on the page (the lines: js/net/chat.js, carried by
// NetSession), after Last Stand's ui/chat.ts. It shows only where talking
// can't cost anyone a fight:
//  - in the lobby, docked in the room's chat column, always open to type in;
//  - at a level-up round (the world paused for everyone), in the bottom
//    left corner over the cards, just above the HUD's vitals and skills
//    (measured from their box each frame: the skills row grows with picks,
//    and --hud zooms it): the newest few lines, fading out once nothing has
//    been said for FADE_AFTER_MS, back with the next line; Enter (on touch,
//    the Chat button) opens the box to type in, Enter sends, Esc shuts it;
//  - never mid-fight: there it is hidden and shut, its field blurred, and
//    lines that come meanwhile wait in the log for the next round.
// Typing never reaches the game: the field keeps its keys to itself
// (Esc shuts it without pausing), and the keys held as it took the focus
// are let go. Every line is text, never markup.
import { CHAT } from '../net/chat.js';
import { audio } from '../audio/index.js';

const EDITABLE = 'input, textarea, select, [contenteditable]';
/** At a level-up round the lines fade out this long after the last one came (or the box shut) */
export const FADE_AFTER_MS = 7000;
/** css px between the chat's foot and the HUD panel's top (and the screen's foot, with no HUD) */
const HUD_GAP = 12;
const EDGE = 16;

export class ChatPanel {
    constructor(game, online) {
        this.game = game;
        this.online = online;
        this.mode = 'hidden'; // 'hidden' | 'lobby' | 'levelup'
        this.open = false;
        this.log = null; // the ChatLog shown (the session's)
        this._unsub = null;
        this.unread = 0;
        this.lastLineAt = -Infinity; // performance.now() of the last line (a test's fake clock drives it)
        this.idle = true;
        this._bottom = null;
        this.build();
    }

    build() {
        const root = document.createElement('div');
        root.id = 'chat';
        root.className = 'chat hidden';
        root.innerHTML = `
            <div class="chat-head">
                <span class="chat-title">Party chat</span>
                <span class="chat-unread hidden"></span>
            </div>
            <div class="chat-log" role="log" aria-live="polite" aria-label="Chat"></div>
            <div class="chat-form">
                <input class="chat-input" type="text" enterkeyhint="send" maxlength="${CHAT.most}" autocomplete="off"
                    aria-label="Say to the party" placeholder="Say to the party…" spellcheck="false">
                <button type="button" class="chat-send" aria-label="Send">Send <span class="chat-enter" aria-hidden="true">⏎</span></button>
            </div>
            <button type="button" class="chat-opener">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-4 4v-4H4z"/></svg>
                <span>Chat</span>
            </button>`;
        document.body.appendChild(root);
        this.root = root;
        this.logEl = root.querySelector('.chat-log');
        this.form = root.querySelector('.chat-form');
        this.field = root.querySelector('.chat-input');
        this.unreadEl = root.querySelector('.chat-unread');
        this.opener = root.querySelector('.chat-opener');

        // (a press on Send or the opener mustn't take the field's focus first: its blur would shut the box under the press)
        for (const b of [root.querySelector('.chat-send'), this.opener]) {
            b.addEventListener('pointerdown', (e) => e.preventDefault());
        }
        this.opener.addEventListener('click', () => { if (this.open) this.shut(); else this.show(); });
        // No <form>: Cassette's frame is sandboxed without allow-forms, and there a form's submit
        // never fires (Chrome blocks it first). Enter and Send send directly.
        root.querySelector('.chat-send').addEventListener('click', () => this.send());
        // The game's keys aren't the box's: every key stays in the field (Esc shuts it, and pauses nothing)
        const keep = (e) => {
            e.stopPropagation();
            if (e.type === 'keydown' && e.key === 'Escape') {
                e.preventDefault();
                this.shut();
            }
            // (an IME's Enter picks a word, it doesn't send)
            if (e.type === 'keydown' && e.key === 'Enter' && !e.isComposing) {
                e.preventDefault();
                this.send();
            }
        };
        this.field.addEventListener('keydown', keep);
        this.field.addEventListener('keyup', keep);
        this.field.addEventListener('keypress', (e) => e.stopPropagation());
        // Keys held as the field took the focus (W, the mouse button) would stay down for the game
        this.field.addEventListener('focus', () => {
            if (this.game.input && this.game.input.releaseAll) this.game.input.releaseAll();
            this.open = true;
            this._classes();
        });
        this.field.addEventListener('blur', () => {
            // At a level-up a click away shuts the box (what was typed is kept)
            if (this.mode === 'levelup') this.shut();
            else { this.open = false; this._classes(); }
        });
        // Enter opens the box as the key goes down, wherever chat is allowed
        window.addEventListener('keydown', (e) => {
            if (this.mode === 'hidden' || this.open || e.repeat) return;
            if (e.key !== 'Enter') return;
            if (e.target instanceof Element && e.target.closest(EDITABLE)) return;
            e.preventDefault();
            e.stopPropagation();
            this.show();
        });
    }

    /** Shows `log`'s lines (a session's ChatLog), and each new one as it comes. */
    attach(log) {
        if (this.log === log) return;
        if (this._unsub) this._unsub();
        this.log = log;
        this.logEl.replaceChildren();
        if (!log) return;
        log.lines.forEach(line => this._line(line, false));
        this._unsub = log.onLine((line) => this._line(line, true));
    }

    _line(line, fresh) {
        if (!line) {
            this.logEl.replaceChildren();
            this.unread = 0;
            this._classes();
            return;
        }
        const el = document.createElement('div');
        el.className = line.note ? 'chat-line note' : line.self ? 'chat-line self' : 'chat-line';
        if (!line.note) {
            const who = document.createElement('span');
            who.className = 'chat-name';
            who.textContent = `${line.name}:`;
            if (line.color) who.style.setProperty('--name-color', line.color);
            el.append(who, ' ');
        }
        // (text alone: a message is never markup)
        el.append(line.text);
        this.logEl.appendChild(el);
        while (this.logEl.childElementCount > CHAT.keep) this.logEl.firstElementChild.remove();
        this.logEl.scrollTop = this.logEl.scrollHeight;
        if (fresh) this._wake();
        if (fresh && !line.self && !line.note) {
            if (this.mode === 'hidden') this.unread++;
            else if (audio.sfx && audio.sfx.chat) audio.sfx.chat();
            this._classes();
        }
    }

    /** Where the chat may show now: the lobby's column, a level-up round's corner, or nowhere. */
    _wanted() {
        const s = this.online.session;
        if (!s || !s.room || !s.chatAllowed()) return 'hidden';
        if (!s.inRun) return this.online.isOpen() ? 'lobby' : 'hidden';
        return 'levelup';
    }

    /** Every frame (and on lobby changes): follows where the chat may show; cheap when nothing changed. */
    tick() {
        const want = this._wanted();
        if (want === this.mode) {
            if (want === 'levelup') this._roundFrame();
            return;
        }
        this.mode = want;
        if (want === 'hidden') {
            this.shut();
        } else {
            const home = want === 'lobby' ? document.getElementById('online-chat-slot') : document.body;
            if (home && this.root.parentElement !== home) home.appendChild(this.root);
            // a round opens with the lines said meanwhile showing (then fading); with none new, quiet
            if (this.unread) this._wake();
            else this.idle = true;
            this.unread = 0;
            this.open = false;
            this.logEl.scrollTop = this.logEl.scrollHeight;
        }
        this._bottom = null;
        this.root.style.bottom = '';
        if (want === 'levelup') this._roundFrame();
        this._classes();
    }

    /** A line came (or the box shut): the lines show, and fade FADE_AFTER_MS from now. */
    _wake() {
        this.lastLineAt = performance.now();
        if (this.idle) {
            this.idle = false;
            this._classes();
        }
    }

    /** Each frame of a level-up round: fades the lines once quiet, and keeps the chat above the HUD. */
    _roundFrame() {
        const idle = !this.open && performance.now() - this.lastLineAt >= FADE_AFTER_MS;
        if (idle !== this.idle) {
            this.idle = idle;
            this._classes();
        }
        this._place();
    }

    /**
     * Sits the chat's foot above the local player's HUD panel (vitals, status
     * effects, skills), from the panel's box as drawn: its height changes
     * with the skills picked, and --hud / --hud-top zoom it. Where the
     * level-up cards cover that panel anyway (a phone held sideways), the
     * foot of the screen is free: the chat goes there. A change of place
     * slides (_chat.scss).
     */
    _place() {
        let foot = EDGE;
        const panel = document.getElementById('p1-panel');
        if (panel && !panel.classList.contains('hidden')) {
            const r = panel.getBoundingClientRect();
            if (r.height > 0 && !this._covered(r)) foot = Math.max(foot, window.innerHeight - r.top + HUD_GAP);
        }
        // #chat is zoomed by --hud, its `bottom` with it: undo that so the foot lands where measured
        const zoom = parseFloat(getComputedStyle(this.root).zoom) || 1;
        const bottom = Math.round(foot / zoom);
        if (bottom !== this._bottom) {
            this._bottom = bottom;
            this.root.style.bottom = `${bottom}px`;
        }
    }

    /** Whether the level-up cards' panel lies over the box `r` (the HUD under it, out of sight). */
    _covered(r) {
        const modal = document.getElementById('levelup-modal');
        if (!modal || modal.classList.contains('hidden')) return false;
        const c = modal.querySelector('.modal-content');
        if (!c) return false;
        const m = c.getBoundingClientRect();
        if (!(m.width > 0) || !c.offsetHeight) return false;
        // where it settles: without its rise (hud-modal-rise, 14 px), which would read as covering for a moment
        const t = getComputedStyle(c).transform;
        const rise = t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 * (m.height / c.offsetHeight) : 0;
        const top = m.top - rise;
        const bottom = m.bottom - rise;
        return r.left < m.right && r.right > m.left && r.top < bottom && r.bottom > top;
    }

    _classes() {
        const r = this.root;
        r.classList.toggle('hidden', this.mode === 'hidden');
        r.classList.toggle('lobby', this.mode === 'lobby');
        r.classList.toggle('levelup', this.mode === 'levelup');
        r.classList.toggle('open', this.open);
        r.classList.toggle('idle', this.idle && !this.open);
        this.unreadEl.classList.toggle('hidden', this.unread === 0);
        this.unreadEl.textContent = this.unread ? `${this.unread} new` : '';
    }

    /** The box open to type in (the lines kept all shown). */
    show() {
        if (this.mode === 'hidden') return;
        this.open = true;
        this._classes();
        this.logEl.scrollTop = this.logEl.scrollHeight;
        this.field.focus();
    }

    /** The box shut (in the lobby, just unfocused), what was typed kept. */
    shut() {
        const wasOpen = this.open;
        this.open = false;
        if (document.activeElement === this.field) this.field.blur();
        // (the lines stay a moment after the box shuts, then fade)
        if (wasOpen && this.mode === 'levelup') this._wake();
        if (wasOpen) this._classes();
    }

    /** What's typed said to the party; at a level-up the box shuts after (left open, saying it too fast). */
    send() {
        const s = this.online.session;
        if (!s) return;
        const said = s.say(this.field.value);
        if (said === 'tooFast') {
            s.chat.note('Too fast: wait a moment.');
            return;
        }
        if (said === 'sent' || said === 'empty') this.field.value = '';
        if (this.mode === 'levelup') this.shut();
    }
}
