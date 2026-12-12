// The start screen's What's new (js/whatsNew.js holds the lines): a button beside the Guide with a badge counting
// the lines new since the player last looked, and a timeline by day, newest first (styles/_whats-new.scss). Opening
// it clears the badge; the lines that were new keep a lit dot for the rest of the visit.
// What was seen (the lines' PR numbers) is read once at load and written once on opening, in localStorage
// `vh_whats_new_seen`.

import { WHATS_NEW, parseLine, byDay, dayHeading } from '../whatsNew.js';
import { escapeHtml } from '../net/util.js';

export const SEEN_KEY = 'vh_whats_new_seen';


/** Saves a returning player has (js/stats.js): a player with none is new, and everything is new to them. */
const PLAYED_KEYS = ['arpg_meta_progress', 'arpg_previous_run'];

function readSeen() {
    try {
        const saved = localStorage.getItem(SEEN_KEY);
        if (saved === null) {
            // never looked: a returning player counts every line; a first visit counts none (the whole game is new
            // to them, and a badge of 30 would read as a backlog), all of it taken as seen from here on
            if (PLAYED_KEYS.some((k) => localStorage.getItem(k) !== null)) return new Set();
            writeSeen(allPrs());
            return null; // a first visit: no count, though every line shows as new on the first look
        }
        const list = JSON.parse(saved);
        return new Set(Array.isArray(list) ? list.filter(Number.isInteger) : []);
    } catch {
        return new Set();
    }
}

const allPrs = () => WHATS_NEW.map(parseLine).filter(Boolean).map((e) => e.pr);

/** A line's words with its last two joined, so it never ends on one word alone on a line. */
const noOrphan = (text) => escapeHtml(text).replace(/ (\S+)$/, '&nbsp;$1');

function writeSeen(prs) {
    try {
        localStorage.setItem(SEEN_KEY, JSON.stringify(prs));
    } catch { /* storage full or blocked: the badge comes back next visit */ }
}

export class WhatsNew {
    /**
     * @param {{ onOpen?: () => void, onClose?: () => void }} hooks the start screen's hide and show
     */
    constructor({ onOpen, onClose } = {}) {
        this.modal = document.getElementById('whats-new-modal');
        this.list = document.getElementById('whats-new-list');
        this.badge = document.getElementById('whats-new-badge');
        this.onOpen = onOpen;
        this.onClose = onClose;
        const seen = readSeen();
        /** The PRs whose lines were new at this load: lit for the whole visit, opened or not. */
        this.fresh = new Set(allPrs().filter((pr) => !seen || !seen.has(pr)));
        this.setBadge(seen ? this.fresh.size : 0);
        document.getElementById('whats-new-btn')?.addEventListener('click', () => this.open());
        document.getElementById('close-whats-new-btn')?.addEventListener('click', () => this.close());
        document.getElementById('close-whats-new-x')?.addEventListener('click', () => this.close());
        // the foot fades while there is more to scroll to
        this.list?.addEventListener('scroll', () => this.markMore(), { passive: true });
        window.addEventListener('resize', () => { if (this.isOpen()) this.markMore(); });
    }

    markMore() {
        const l = this.list;
        l.classList.toggle('more', l.scrollTop + l.clientHeight < l.scrollHeight - 4);
    }

    setBadge(n) {
        if (!this.badge) return;
        if (n === 0 && !this.badge.classList.contains('hidden')) {
            // read: the button keeps its width, so the header doesn't move under the player, and its words centre
            const btn = this.badge.closest('button');
            if (btn) btn.style.minWidth = `${btn.offsetWidth}px`;
            this.badge.classList.add('hidden');
        } else {
            this.badge.textContent = n > 99 ? '99+' : String(n);
            this.badge.classList.toggle('hidden', n === 0);
        }
        this.badge.closest('button')?.setAttribute('aria-label', n ? `What's new: ${n} new` : "What's new");
    }

    isOpen() {
        return !!this.modal && !this.modal.classList.contains('hidden');
    }

    open() {
        if (!this.modal) return;
        this.setBadge(0); // first, while the button is still laid out: it keeps its width
        this.onOpen?.();
        this.render();
        this.modal.classList.remove('hidden');
        this.list.scrollTop = 0;
        this.markMore();
        document.getElementById('whats-new-btn')?.blur(); // not left lit as if pressed once the list closes
        writeSeen(allPrs());
    }

    close() {
        if (!this.isOpen()) return;
        this.modal.classList.add('hidden');
        this.onClose?.();
    }

    render() {
        const day = (d) => {
            const [weekday, date] = dayHeading(d.day).split(', ');
            return `
            <section class="wn-day">
                <h3><span class="wn-weekday">${escapeHtml(weekday)}</span><span>${escapeHtml(date)}</span></h3>
                <ul>${d.items.map((it) => `<li${this.fresh.has(it.pr) ? ' class="new"' : ''}>${noOrphan(it.text)}</li>`).join('')}</ul>
            </section>`;
        };
        this.list.innerHTML = byDay(WHATS_NEW).map(day).join('');
    }
}
