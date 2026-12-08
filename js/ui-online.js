// ==================== ONLINE CO-OP LOBBY ====================
// The Online button on the start screen (shown only where a rooms
// service exists: Cassette's rooms, LocalRooms on the dev server, or a
// relay, and then only while the relay answers: the button hides while
// the game's server is down)
// and the lobby modal: create / quick match / join by code, then the
// room: its code (copy, invite), a card a seat (name, colour, host,
// ready), the party's chat (js/ui/ChatPanel.js), Ready for a guest and
// Start for the host once every guest is ready.
import { NetSession, MAX_ONLINE_PLAYERS } from './net/NetSession.js';
import { getRoomsApi } from './net/rooms.js';
import { escapeHtml, SEAT_COLORS, cleanColor } from './net/util.js';
import { loadNickname, NICKNAME_MAX } from './net/nickname.js';
import { ChatPanel } from './ui/ChatPanel.js';

/** while the relay is up, how often the menu asks again, ms */
const PROBE_UP_MS = 30000;
/** while it is down: the first retry, doubling up to the last, ms */
const PROBE_DOWN_MS = [10000, 60000];

const ERRORS = {
    not_found: 'No room with that code.',
    full: 'That room is full.',
    locked: 'That room is already playing.',
    version_mismatch: 'That room runs a different version of the game.',
    invalid_room: 'Room codes are 5 characters.',
    rate: 'Too many tries. Wait a moment and try again.',
    rooms_off: 'Online play is not available here.',
    unavailable: 'Online play is unavailable right now. Try again soon.',
    unsupported_browser: 'This browser cannot join online rooms.',
    banned: 'You cannot join this room.',
    purchase_required: 'You need to own the game to play online.',
    seated: 'You are already in a room in another tab.',
    signed_out: 'Sign in to Cassette to play online.',
    closed: 'The room closed.'
};

export class OnlineUI {
    constructor(game, ui) {
        this.game = game;
        this.dom = ui.dom;
        this.session = null;
        this.busy = false;
        this.notice = '';
        this.el = (id) => document.getElementById(id);
    }

    /** Wires the Online button if this build has a rooms service. */
    setup() {
        const rooms = getRoomsApi();
        const btn = this.el('online-btn');
        if (!rooms || rooms.available === false || !btn) return;
        this.rooms = rooms;
        this.chatPanel = new ChatPanel(this.game, this);
        btn.onclick = () => this.open();

        this.el('online-create-btn').onclick = () => this.act('create');
        this.el('online-quick-btn').onclick = () => this.act('quick');
        this.el('online-join-btn').onclick = () => this.act('join', this.el('online-code-input').value);
        this.el('online-code-input').onkeydown = (e) => {
            e.stopPropagation(); // typing a code must not mute (M) or pause
            if (e.key === 'Enter') this.act('join', e.target.value);
        };
        const nameInput = this.el('online-name-input');
        nameInput.maxLength = NICKNAME_MAX;
        nameInput.value = loadNickname();
        nameInput.placeholder = rooms.username || 'Your name';
        nameInput.onkeydown = (e) => {
            e.stopPropagation(); // typing a name must not mute (M) or pause
            if (e.key === 'Enter') e.target.blur();
        };
        // Your card shows it as you type; the room hears it when you stop
        nameInput.oninput = () => {
            this._ensureSession().setNickname(nameInput.value, false);
            clearTimeout(this._nameTimer);
            this._nameTimer = setTimeout(() => this.setName(nameInput.value), 400);
        };
        nameInput.onchange = () => {
            clearTimeout(this._nameTimer);
            this.setName(nameInput.value);
        };
        // Your colour: kept with the permanent upgrades; the room hears it when you let go
        const colorInput = this.el('online-color-input');
        colorInput.value = cleanColor(this.game.metaProgress.onlineColor) || SEAT_COLORS[0];
        colorInput.onchange = () => {
            this._ensureSession().setColor(colorInput.value);
            this.render();
        };
        this.el('online-code-input').oninput = (e) => {
            // Letters and digits: Cassette's codes have digits too ("5 characters with no vowels", e.g. V3G83)
            e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
        };
        this.el('online-start-btn').onclick = () => {
            if (this.session) this.session.hostStart();
        };
        this.el('online-ready-btn').onclick = () => {
            if (this.session) this.session.setReady(!this.session.ready);
        };
        this.el('online-leave-btn').onclick = () => this.leaveRoom();
        this.el('online-invite-btn').onclick = () => this.invite();
        this.el('online-copy-btn').onclick = () => this.copyCode();
        this.el('close-online-modal').onclick = () => this.close();

        // A relay may be down: the button shows once it answers (watchRelay)
        const first = typeof rooms.probe === 'function' ? this.watchRelay() : Promise.resolve(true);
        if (typeof rooms.probe !== 'function') btn.classList.remove('hidden');

        // Opened from an invite link: go straight into that room (if the
        // relay is down, the lobby says so rather than the link doing nothing)
        if (rooms.invited) {
            first.then(() => {
                if (this.game.state !== 'start') return;
                this.open();
                this.act('join', rooms.invited);
            });
        }
    }

    /**
     * Asks the relay whether it is up, shows or hides the Online button to
     * match, and asks again later: every PROBE_UP_MS while up, sooner and
     * backing off while down. Only on the menu: a run or an open lobby
     * leaves the button as it is. Resolves after the first answer.
     */
    watchRelay() {
        const btn = this.el('online-btn');
        let downMs = PROBE_DOWN_MS[0];
        let first = true; // asked at once: the menu is still setting up (state isn't 'start' yet)
        const ask = async () => {
            const idle = first || (this.game.state === 'start' && !this.isOpen() && !document.hidden);
            first = false;
            let wait = PROBE_UP_MS;
            if (idle) {
                const up = await this.rooms.probe();
                btn.classList.toggle('hidden', !up);
                if (up) {
                    downMs = PROBE_DOWN_MS[0];
                } else {
                    wait = downMs;
                    downMs = Math.min(downMs * 2, PROBE_DOWN_MS[1]);
                }
            }
            clearTimeout(this._probeTimer);
            this._probeTimer = setTimeout(ask, wait);
        };
        return ask();
    }

    isOpen() {
        const m = this.el('online-modal');
        return !!m && !m.classList.contains('hidden');
    }

    open() {
        this.dom.hide(this.dom.startScreen);
        this.notice = '';
        this.dom.show(this.el('online-modal'));
        this.render();
    }

    /** Closing the lobby leaves the room (there is nowhere else to wait). */
    close() {
        if (this.session && this.session.room) this.session.leave();
        this.dom.hide(this.el('online-modal'));
        this.dom.show(this.dom.startScreen);
    }

    _ensureSession() {
        if (!this.session) {
            this.session = new NetSession(this.game, this.rooms);
            this.session.onChange = () => this.render();
            this.session.onNotice = (text) => { this.notice = text; this.render(); };
            if (this.chatPanel) this.chatPanel.attach(this.session.chat);
        }
        return this.session;
    }

    setName(name) {
        const clean = this._ensureSession().setNickname(name);
        const input = this.el('online-name-input');
        if (input && document.activeElement !== input) input.value = clean;
        this.render();
    }

    async act(kind, code) {
        if (this.busy) return;
        const session = this._ensureSession();
        if (session.room) return;
        this.busy = true;
        this.notice = kind === 'join' ? 'Joining…' : kind === 'quick' ? 'Finding a room…' : 'Creating a room…';
        this.render();
        try {
            await session.open(kind, code);
            this.notice = '';
        } catch (e) {
            this.notice = ERRORS[e && e.code] || 'Could not connect. Try again.';
            console.warn('[online]', e);
        }
        this.busy = false;
        this.render();
    }

    async invite() {
        const room = this.session && this.session.room;
        if (!room) return;
        let shared = false;
        try { shared = await room.invite(); } catch (e) { shared = false; }
        this.notice = shared ? 'Invite link shared.' : `Share the code ${room.code} with your friends.`;
        this.render();
    }

    async copyCode() {
        const room = this.session && this.session.room;
        if (!room) return;
        let copied = false;
        try {
            await navigator.clipboard.writeText(room.code);
            copied = true;
        } catch (e) { copied = false; }
        this.notice = copied ? `Room code ${room.code} copied.` : `Share the code ${room.code} with your friends.`;
        this.render();
    }

    /** Every frame: the chat follows where it may show (js/ui/ChatPanel.js). */
    tick() {
        if (this.chatPanel) this.chatPanel.tick();
    }

    leaveRoom() {
        if (this.session) this.session.leave();
        this.notice = '';
        this.render();
    }

    /** Game over -> back to this room's lobby (or the menu if it closed). */
    backToLobby() {
        const s = this.session;
        this.dom.hide(this.dom.gameoverModal);
        const inRoom = s ? s.returnToLobby() : false;
        if (inRoom) {
            this.dom.show(this.el('online-modal'));
            this.render();
        } else {
            this.dom.show(this.dom.startScreen);
        }
        if (this.game.ui.updateMainMenuSouls) this.game.ui.updateMainMenuSouls();
    }

    /** Pause menu "Leave Room" / game over exit: out of the room to the menu. */
    leaveToMenu() {
        const s = this.session;
        if (s) {
            s.leave();
            s._detachGame();
        }
        this.dom.hide(this.dom.pauseModal);
        this.dom.hide(this.dom.gameoverModal);
        this.game.reset();
        this.game.state = 'start';
        this.dom.show(this.dom.startScreen);
        if (this.game.ui.updateMainMenuSouls) this.game.ui.updateMainMenuSouls();
    }

    render() {
        const s = this.session;
        const room = s && s.room;
        const menu = this.el('online-menu');
        const roomEl = this.el('online-room');
        if (!menu || !roomEl) return;

        menu.classList.toggle('hidden', !!room);
        this.el('online-modal').querySelector('.modal-content').classList.toggle('in-room', !!room);
        roomEl.classList.toggle('hidden', !room);
        ['online-create-btn', 'online-quick-btn', 'online-join-btn'].forEach(id => {
            this.el(id).disabled = this.busy;
        });

        if (room) {
            this.el('online-code').textContent = room.code;
            const players = s.lobbyPlayers;
            const max = (room.info && room.info.maxPlayers) || MAX_ONLINE_PLAYERS;
            const seats = Math.min(MAX_ONLINE_PLAYERS, Math.max(max, players.length));
            this.el('online-count').textContent = `${players.length}/${seats}`;
            const cards = [];
            for (let i = 0; i < seats; i++) {
                const p = players[i];
                if (!p) {
                    cards.push({ key: `open${i}`, html: `
                    <div class="online-card empty">
                        <span class="online-card-seat">P${i + 1}</span>
                        <span class="online-card-id">
                            <span class="online-card-name">Open slot</span>
                            <span class="online-card-sub">Share the code to fill it</span>
                        </span>
                    </div>` });
                    continue;
                }
                const color = s.colorOf(p);
                const you = p.id === room.self.id;
                const ready = s.readyOf(p);
                const tags = [];
                if (you) tags.push('<span class="online-tag you">You</span>');
                let state;
                if (p.away) state = '<span class="online-card-state away">Reconnecting</span>';
                else if (p.host) state = '<span class="online-card-state host">Host</span>';
                else if (ready) state = '<span class="online-card-state ready">Ready</span>';
                else state = '<span class="online-card-state waiting">Not ready</span>';
                const cls = ['online-card', you ? 'you' : '', p.host ? 'host' : '', ready ? 'ready' : '', p.away ? 'away' : '']
                    .filter(Boolean).join(' ');
                cards.push({ key: p.id, html: `
                    <div class="${cls}" style="--seat-color:${color}">
                        <span class="online-card-seat">P${i + 1}</span>
                        <span class="online-card-id">
                            <span class="online-card-name">${escapeHtml(s.displayName(p))}</span>
                            <span class="online-card-tags">${tags.join('')}</span>
                        </span>
                        ${state}
                    </div>` });
            }
            this._renderRoster(cards);
            const me = players.find(p => p.id === room.self.id);
            const colorInput = this.el('online-color-input');
            if (me && colorInput && document.activeElement !== colorInput) colorInput.value = s.colorOf(me);
            const isHost = s.isHost;
            const startBtn = this.el('online-start-btn');
            startBtn.classList.toggle('hidden', !isHost);
            startBtn.disabled = !s.canStart();
            const readyBtn = this.el('online-ready-btn');
            readyBtn.classList.toggle('hidden', isHost);
            readyBtn.classList.toggle('on', s.ready);
            readyBtn.setAttribute('aria-pressed', String(s.ready));
            readyBtn.textContent = s.ready ? 'Ready ✓' : 'Ready';
            // What the room waits for, said under the buttons
            let wait = '';
            if (isHost) {
                const unready = players.filter(p => !s.readyOf(p)).map(p => s.displayName(p));
                if (unready.length) wait = `Waiting for ${unready.join(', ')} to get ready…`;
            } else {
                wait = s.ready ? 'Waiting for the host to start…' : 'Press Ready when you are set.';
            }
            // (an empty line keeps its height: the buttons above never jump)
            const waitEl = this.el('online-wait');
            waitEl.textContent = wait || ' ';
            waitEl.classList.remove('hidden');
            waitEl.classList.toggle('blank', !wait);
        }
        if (this.chatPanel) this.chatPanel.tick();

        const status = this.el('online-status');
        status.textContent = this.notice || ' ';
        status.classList.remove('hidden');
        status.classList.toggle('blank', !this.notice);
    }

    /**
     * The roster's cards, each seat touched only when it changed: rewriting
     * them all on every render (a name typed, a colour picked, a teammate's
     * ready) replayed every card's entrance and dropped a text selection.
     * A seat whose player stays is redrawn without the entrance.
     * @param {{ key: string, html: string }[]} cards
     */
    _renderRoster(cards) {
        const roster = this.el('online-roster');
        while (roster.childElementCount > cards.length) roster.lastElementChild.remove();
        cards.forEach((card, i) => {
            const old = roster.children[i];
            if (old && old._html === card.html) return;
            const tpl = document.createElement('template');
            tpl.innerHTML = card.html.trim();
            const el = tpl.content.firstElementChild;
            el._html = card.html;
            el.dataset.key = card.key;
            if (old && old.dataset.key === card.key) el.classList.add('settled');
            if (old) old.replaceWith(el);
            else roster.appendChild(el);
        });
    }
}
