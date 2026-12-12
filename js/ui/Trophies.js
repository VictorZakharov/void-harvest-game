// The start screen's Trophies (the Cassette build only, where trophies exist): every trophy by tier, easy to hard,
// what the player holds, the day each was earned and how many players hold the rest, so there is always a next goal
// in sight. The model is js/cassette/trophies.js; styles/_trophies.scss draws it.

import PROGRESS from '../cassette/progress.json';
import { trophySections, rarity, earnedDay } from '../cassette/trophies.js';
import { escapeHtml } from '../net/util.js';

import { TROPHY_ICONS, LOCK_ICON } from './trophyIcons.js';

const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

export class Trophies {
    /**
     * @param {{ onOpen?: () => void, onClose?: () => void }} o the start screen's hide and show
     */
    constructor({ onOpen, onClose } = {}) {
        this.cassette = null;
        this.onOpen = onOpen;
        this.onClose = onClose;
        this.modal = document.getElementById('trophies-modal');
        this.list = document.getElementById('trophies-list');
        this.summary = document.getElementById('trophies-summary');
        this.signin = document.getElementById('trophies-signin');
    }

    /** The game's CassetteProgress, made after the UI (js/game.js): trophies live on Cassette, so the button shows only there. */
    attach(cassette) {
        const btn = document.getElementById('trophies-btn');
        if (this.cassette || !btn || !cassette || !cassette.enabled) return;
        this.cassette = cassette;
        btn.classList.remove('hidden');
        btn.addEventListener('click', () => this.open());
        document.getElementById('close-trophies-btn')?.addEventListener('click', () => this.close());
        document.getElementById('close-trophies-x')?.addEventListener('click', () => this.close());
        document.getElementById('trophies-signin-btn')?.addEventListener('click', async () => {
            await this.cassette.signIn();
            if (this.isOpen()) this.load();
        });
        this.list?.addEventListener('scroll', () => this.markMore(), { passive: true });
        window.addEventListener('resize', () => { if (this.isOpen()) this.markMore(); });
    }

    isOpen() {
        return !!this.modal && !this.modal.classList.contains('hidden');
    }

    open() {
        if (!this.modal) return;
        this.onOpen?.();
        this.modal.classList.remove('hidden');
        document.getElementById('trophies-btn')?.blur();
        this.load();
    }

    close() {
        if (!this.isOpen()) return;
        this.modal.classList.add('hidden');
        this.onClose?.();
    }

    async load() {
        // Shaped like what comes, while Cassette answers
        this.summary.innerHTML = '<span class="tr-count tr-wait">&nbsp;</span><span class="tr-bar"><span style="width:0"></span></span>';
        this.list.innerHTML = Array.from({ length: 6 }, () => '<div class="tr-row tr-skeleton"><span class="tr-icon"></span>'
            + '<span class="tr-text"><span></span><span></span></span></div>').join('');
        this.list.scrollTop = 0;
        const asked = this.asked = {};
        const got = await this.cassette.trophies();
        if (this.asked !== asked) return; // opened again meanwhile
        this.render(got);
    }

    render({ list, kept, signedIn }) {
        const v = trophySections(PROGRESS.achievements, list, kept);
        const pct = v.total ? Math.round(v.earned / v.total * 100) : 0;
        this.summary.innerHTML = `<span class="tr-count"><b>${v.earned}</b> of ${v.total} earned</span>`
            + `<span class="tr-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${v.total}" aria-valuenow="${v.earned}">`
            + `<span style="width:${pct}%"></span></span>`;
        this.list.innerHTML = v.sections.map((s) => `<section class="tr-tier tr-${s.id}">`
            + `<h3><span>${escapeHtml(s.title)}</span><span class="tr-tier-count">${s.earned} / ${s.items.length}</span></h3>`
            + (s.note ? `<p class="tr-tier-note">${escapeHtml(s.note)}</p>` : '')
            + s.items.map((i) => this.row(i)).join('') + '</section>').join('');
        this.signin?.classList.toggle('hidden', !!signedIn);
        this.markMore();
    }

    row(i) {
        const secret = i.hidden && !i.earned;
        // earned: the day, and how few share it; pending: not sent yet; the rest: how many hold it
        const lines = i.pending ? ['Sign in to send'] : (i.earned ? [earnedDay(i.at), rarity(i.unlocks)] : [rarity(i.unlocks)]);
        const side = lines.filter(Boolean).map((t, n) => `<span${n ? ' class="tr-side-sub"' : ''}>${escapeHtml(t)}</span>`).join('');
        return `<div class="tr-row${i.earned ? ' earned' : ''}${secret ? ' secret' : ''}">`
            + `<span class="tr-icon">${icon(secret ? LOCK_ICON : TROPHY_ICONS[i.id] || LOCK_ICON)}</span>`
            + `<span class="tr-text"><span class="tr-title">${escapeHtml(i.title)}</span>`
            + (i.description ? `<span class="tr-desc">${escapeHtml(i.description)}</span>` : '') + '</span>'
            + (side ? `<span class="tr-side">${side}</span>` : '')
            + '</div>';
    }

    /** More below: the list's foot fades (as What's new's). */
    markMore() {
        const l = this.list;
        if (!l) return;
        l.classList.toggle('more', l.scrollTop + l.clientHeight < l.scrollHeight - 2);
        l.classList.toggle('scrolled', l.scrollTop > 2);
    }
}
