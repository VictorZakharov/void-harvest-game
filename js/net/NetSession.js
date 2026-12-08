// ==================== ONLINE CO-OP: SESSION ====================
// Owns the room for its whole life: lobby roster, the start of a run,
// message routing to the host or client role, the end of a run and
// people leaving. Game code reaches it as `game.net` while a run is on
// screen (null otherwise), so every online branch reads `if (game.net)`.
//
// Roles: Cassette picks the host (room.isHost). The host simulates;
// everyone else mirrors (NetHost / NetClient). If the host leaves
// mid-run the run ends for everyone (no world hand-over in this version).
import { NetHost } from './NetHost.js';
import { loadNickname, saveNickname, cleanNickname } from './nickname.js';
import { NetClient } from './NetClient.js';
import { NetLevelUp } from './NetLevelUp.js';
import { MSG_SNAPSHOT, MSG_STATE, decodeState } from './protocol.js';
import { SEAT_COLORS, cleanColor } from './util.js';
import { ChatLog } from './chat.js';
import { CASSETTE_CHAT } from './chatRules.mjs';
import { prewarmTeammates } from '../ShaderWarmup.js';
import { startTicker } from './steadySteps.js';
import { BIOMES } from '../biomes.js';
import { Player } from '../entities/Player.js';
import { CANVAS_WIDTH, CANVAS_HEIGHT } from '../constants.js';
import { newSeed } from '../world/obstacles.js';

// 2: peers judge their own hits, contacts and shots taken; 3: players' cursor lights;
// 4: the lobby's ready state (hi.ready) and the party's chat ({ t: 'chat', text })
export const PROTOCOL_VERSION = 5; // 5: start carries the obstacle layout seed
export const MAX_ONLINE_PLAYERS = 4;
const REVIVE_RANGE = 100;
const REVIVE_TIME = 2 * 60;

export class NetSession {
    constructor(game, rooms) {
        this.game = game;
        this.rooms = rooms;
        this.room = null;
        this.peers = new Map(); // player id -> { meta, v, name }
        this.nickname = loadNickname(); // our chosen name ('' = the rooms service's)
        this.color = cleanColor(game.metaProgress && game.metaProgress.onlineColor); // ours ('' = our seat's)
        this.inRun = false;
        this.runRoster = [];
        this.seatMap = new Map();
        this.host = new NetHost(this);
        this.client = new NetClient(this);
        this.levelUp = new NetLevelUp(this);
        this.onChange = null; // lobby UI refresh hook
        this.onNotice = null; // lobby UI message hook
        this._unsubs = [];
        /** the party's chat (js/net/chat.js; drawn by js/ui/ChatPanel.js) */
        this.chat = new ChatLog();
        /** ours: a guest's Ready in the lobby (the host is always ready); the host starts once every guest is */
        this.ready = false;
        /** ids already in the room as we came in (no "joined" line for them) */
        this._present = new Set();
        this._chatSentAt = -Infinity;
    }

    get isHost() { return !!(this.room && this.room.isHost); }
    get mySeat() { return this.room ? this.room.me : -1; }

    /** The name a lobby player goes by: their chosen nickname, else the rooms service's. */
    displayName(p) {
        if (!p) return '';
        const self = this.room && p.id === this.room.self.id;
        const chosen = self ? this.nickname : ((this.peers.get(p.id) || {}).name || '');
        return chosen || p.username || `Player ${p.seat + 1}`;
    }

    /**
     * Sets our nickname for this session and tells the room (before a run
     * only). With `tell` false (each key as it's typed) only this screen
     * shows it; the room hears it on the next call that tells.
     */
    setNickname(name, tell = true) {
        const clean = saveNickname(name);
        const changed = clean !== this.nickname;
        this.nickname = clean;
        if (!tell) {
            if (changed && this.onChange) this.onChange();
            return clean;
        }
        const untold = !!this.room && !this.inRun && clean !== this._toldName;
        if (untold) this._hello();
        if (changed || untold) this._changed();
        return clean;
    }

    /** A lobby player's colour: the one they chose, else their seat's. */
    colorOf(p) {
        if (!p) return SEAT_COLORS[0];
        const self = this.room && p.id === this.room.self.id;
        const chosen = self ? this.color : ((this.peers.get(p.id) || {}).color || '');
        return chosen || SEAT_COLORS[p.seat % SEAT_COLORS.length];
    }

    /** Sets our colour (kept with the permanent upgrades) and tells the room (before a run only). */
    setColor(color) {
        const clean = cleanColor(color);
        if (!clean || clean === this.color) return this.color;
        this.color = clean;
        this.game.metaProgress.onlineColor = clean;
        this.game.saveMetaProgress();
        if (this.room && !this.inRun) this._hello();
        this._changed();
        return clean;
    }

    /** Whether a lobby player is ready: the host always; a guest once they press Ready. */
    readyOf(p) {
        if (!p || !this.room) return false;
        if (p.host) return true;
        if (p.id === this.room.self.id) return this.ready;
        return !!(this.peers.get(p.id) || {}).ready;
    }

    /** Sets our Ready (a guest's, before a run) and tells the room. */
    setReady(ready) {
        ready = !!ready;
        if (ready === this.ready) return ready;
        this.ready = ready;
        if (this.room && !this.inRun) this._hello();
        this._changed();
        return ready;
    }

    // ---- chat ----

    /** Whether the party may chat now: in the lobby, and in a run only while everyone picks at a level-up (never mid-fight). */
    chatAllowed() {
        if (!this.room) return false;
        if (!this.inRun) return true;
        const g = this.game;
        return this.levelUp.active && g.state === 'paused' && !this.menuOpen();
    }

    /** Who a chat line is from: their id, name and colour as the lobby shows them. */
    _speaker(p) {
        return { id: p.id, name: this.displayName(p), color: this.colorOf(p) };
    }

    /**
     * We say `text` to the party: 'sent' (shown here and sent), 'empty',
     * 'tooFast' (over the burst; on Cassette, also under a second since the
     * last) or 'closed' (no room, or mid-fight).
     */
    say(text) {
        const room = this.room;
        if (!room || !this.chatAllowed()) return 'closed';
        const cassette = typeof room.chat === 'function';
        const { result, clean } = this.chat.check(text, cassette ? CASSETTE_CHAT.gapMs : 0);
        if (result !== 'sent') return result;
        try {
            // Cassette's own chat (filtered by Cassette, blockable, reportable); else a room message
            if (cassette) room.chat(clean);
            else room.send({ t: 'chat', text: clean });
        } catch (e) {
            console.warn('[net] chat failed', e && e.code);
            this.chat.note('The message could not be sent.');
            return 'closed';
        }
        this._chatSentAt = this.chat.now();
        const me = room.self;
        this.chat.mine(me ? this._speaker(me) : { id: '', name: this.nickname || 'You', color: this.color }, clean);
        return 'sent';
    }

    _onChat(text, from) {
        if (!from || !this.room || (this.room.self && from.id === this.room.self.id)) return;
        const p = this.room.players.find(q => q.id === from.id) || from;
        this.chat.heard(this._speaker(p), text);
    }

    /** Lobby view of the room: seat order, with the host flag. */
    get lobbyPlayers() {
        if (!this.room) return [];
        return [...this.room.players].sort((a, b) => a.seat - b.seat);
    }

    // ---- room lifecycle ----

    async open(kind, code) {
        if (this.room) return this.room;
        const opts = { maxPlayers: MAX_ONLINE_PLAYERS };
        let room;
        if (kind === 'join') room = await this.rooms.join(code);
        else if (kind === 'quick') room = await this.rooms.quickMatch(opts);
        else room = await this.rooms.create(opts);
        this.chat.clear();
        this.ready = false;
        this._present = new Set(room.players.map(p => p.id));
        this._bind(room);
        this._hello();
        this._changed();
        return room;
    }

    leave() {
        const room = this.room;
        if (this.inRun) this._endRun();
        this._unbind();
        this.room = null;
        this.peers.clear();
        this.chat.clear();
        this.ready = false;
        this._detachGame();
        if (room) {
            try { room.leave(); } catch (e) { /* already closed */ }
        }
        this._changed();
    }

    _bind(room) {
        this.room = room;
        const on = (evt, fn) => this._unsubs.push(room.on(evt, fn));
        on('message', (data, from) => this._onMessage(data, from));
        on('join', () => { this._hello(); this._changed(); });
        on('leave', (p) => this._onLeave(p));
        on('host', () => this._onHostChanged());
        on('away', () => this._changed());
        on('back', () => this._changed());
        on('close', (reason) => this._onClose(reason));
        // Cassette's rooms have a chat of their own (filtered, with block and report): use it
        if (typeof room.chat === 'function') {
            on('chat', (text, from) => this._onChat(text, from));
            on('error', (code) => {
                const recent = this.chat.now() - this._chatSentAt < 2000;
                if (code === 'bad_chat') this.chat.note('That message was not sent.');
                else if (code === 'rate' && recent) this.chat.note('Too fast: wait a moment.');
            });
        }
    }

    _unbind() {
        this._unsubs.forEach(u => { if (typeof u === 'function') u(); });
        this._unsubs = [];
    }

    _changed() {
        // While the lobby waits: compile the run's programs for its teammates' lights
        if (this.room && !this.inRun) prewarmTeammates(this.game, this.lobbyPlayers.length - 1);
        if (this.onChange) this.onChange();
    }

    _notice(text) {
        if (this.onNotice) this.onNotice(text);
    }

    /** Tells the room our version, nickname and permanent upgrades (they ride along into runs). */
    _hello() {
        const hi = { t: 'hi', v: PROTOCOL_VERSION, meta: this.game.metaProgress.upgrades || {} };
        if (this.ready) hi.ready = true;
        if (this.nickname) hi.name = this.nickname;
        if (this.color) hi.color = this.color;
        this._toldName = this.nickname;
        this.send(hi);
    }

    send(data) {
        if (!this.room) return;
        try { this.room.send(data); } catch (e) { console.warn('[net] send failed', e && e.code); }
    }

    sendToHost(data) {
        if (!this.room) return;
        try { this.room.send(data, { to: 'host' }); } catch (e) { console.warn('[net] send failed', e && e.code); }
    }

    // ---- messages ----

    _onMessage(data, from) {
        const seat = from ? from.seat : -1;
        // Binary: ArrayBuffer/typed array (from any realm, so no instanceof)
        if (data && typeof data.byteLength === 'number') {
            const bytes = ArrayBuffer.isView(data)
                ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
                : new Uint8Array(data);
            if (!this.inRun || bytes.length === 0) return;
            if (bytes[0] === MSG_SNAPSHOT && !this.isHost) this.client.onSnapshot(bytes);
            else if (bytes[0] === MSG_STATE && this.isHost) {
                const state = decodeState(bytes);
                if (state) this.host.onState(seat, state);
            }
            return;
        }
        if (!data || typeof data.t !== 'string') return;
        switch (data.t) {
            case 'hi': {
                const known = this.peers.has(from.id);
                this.peers.set(from.id, { meta: data.meta || {}, v: data.v, name: cleanNickname(data.name), color: cleanColor(data.color), ready: data.ready === true });
                // Joined a room running another version: leave before a run
                // starts that this copy of the game can't follow
                if (from.host && !this.isHost && data.v !== PROTOCOL_VERSION && !this.inRun) {
                    this.leave();
                    this._notice('That room runs a different version of the game.');
                    return;
                }
                if (!known && !this._present.has(from.id)) this.chat.note(`${this.displayName(from)} joined the room`);
                this._changed();
                break;
            }
            case 'chat':
                // Over a relay or LocalRooms (Cassette's chat comes as its own event)
                if (typeof this.room.chat !== 'function') this._onChat(data.text, from);
                break;
            case 'start':
                if (!this.isHost && from && from.host) this._startRun(data);
                break;
            case 'ping':
                // Peers time the round trip to place enemy corrections
                if (this.isHost && from) {
                    try { this.room.send({ t: 'pong', c: data.c }, { to: from.id }); } catch (e) { /* gone */ }
                }
                break;
            case 'pong':
                if (this.inRun && !this.isHost) this.client.onPong(data);
                break;
            case 'sync':
                if (this.inRun && !this.isHost) this.client.onSync(data);
                break;
            case 'lvl':
                if (this.inRun && !this.isHost) this.levelUp.onRound(data);
                break;
            case 'pick':
                if (this.inRun && this.isHost) this.levelUp.hostOnPick(seat, data);
                break;
            case 'picked':
                if (this.inRun && !this.isHost) this.levelUp.onPicked(data);
                break;
            case 'lvlEnd':
                if (this.inRun && !this.isHost) this.levelUp.onEnd(data);
                break;
            case 'end':
                if (this.inRun && !this.isHost) this._onRunEndMessage(data);
                break;
        }
    }

    _onLeave(player) {
        if (player && this.room && !(this.room.self && player.id === this.room.self.id)) {
            this.chat.note(`${this.displayName(player)} left the room`);
            this._present.delete(player.id);
            this.peers.delete(player.id);
        }
        if (this.inRun) {
            if (this.isHost) this.host.onPlayerLeft(player.seat);
            else if (player.host || player.seat === this.runHostSeat) this._hostLost();
        }
        this._changed();
    }

    _onHostChanged() {
        // Cassette moved the host role: the old host is gone, and the
        // world lived only in their browser
        const host = this.room ? this.room.hostPlayer : null;
        if (this.inRun && (!host || host.seat !== this.runHostSeat)) this._hostLost();
        this._changed();
    }

    _onClose(reason) {
        const wasInRun = this.inRun;
        if (wasInRun) this._hostLost();
        this._unbind();
        this.room = null;
        this.peers.clear();
        this.chat.clear();
        this.ready = false;
        if (!wasInRun) this._notice(reason === 'kicked' ? 'You were removed from the room.' : 'The room closed.');
        this._changed();
    }

    // ---- run ----

    canStart() {
        if (!this.isHost || this.inRun || this.lobbyPlayers.length < 1) return false;
        // Every peer must have said hello on our version (a mismatched one
        // leaves on its own) and pressed Ready
        const selfId = this.room.self.id;
        return this.lobbyPlayers.every(p => p.id === selfId ||
            (this.peers.has(p.id) && this.peers.get(p.id).v === PROTOCOL_VERSION && this.peers.get(p.id).ready));
    }

    hostStart() {
        if (!this.canStart()) return;
        const keys = Object.keys(BIOMES);
        const last = this.game.metaProgress.lastBiomeId;
        const fresh = keys.filter(k => BIOMES[k].id !== last);
        const pool = fresh.length > 0 ? fresh : keys;
        const roster = this.lobbyPlayers.map(p => ({
            seat: p.seat,
            id: p.id,
            name: this.displayName(p),
            color: this.colorOf(p),
            meta: p.id === this.room.self.id
                ? (this.game.metaProgress.upgrades || {})
                : ((this.peers.get(p.id) || {}).meta || {})
        }));
        const msg = {
            t: 'start',
            v: PROTOCOL_VERSION,
            biome: pool[Math.floor(Math.random() * pool.length)],
            timeScale: this.game.timeScale,
            seed: newSeed(),
            hostSeat: this.mySeat,
            roster
        };
        try { this.room.lock(); } catch (e) { /* not supported */ }
        this.send(msg);
        this._startRun(msg);
    }

    _startRun(msg) {
        this.endReason = '';
        const g = this.game;
        if (msg.v !== PROTOCOL_VERSION) {
            this._notice('The host runs a different version of the game. Reload to update.');
            return;
        }
        this.runRoster = msg.roster;
        this.runBiome = msg.biome;
        this.runSeed = Number.isInteger(msg.seed) ? msg.seed >>> 0 : null;
        this.runHostSeat = msg.hostSeat;
        this.inRun = true;
        this.ending = false;

        const dom = g.ui.dom;
        [dom.startScreen, dom.gameoverModal, dom.pauseModal, dom.levelupModal,
            document.getElementById('online-modal')].forEach(el => el && dom.hide(el));

        g.net = this;
        g.isMultiplayer = true;
        g.friendlyFire = false;
        g.customEnemies = null;
        g.customSkills = null;
        g.customBiome = null;
        g.customSpawnRate = null;
        g.customMaxEnemies = null;
        g.debugWeather = false;
        g.playerColors = null;
        if (this.savedTimeScale === undefined) this.savedTimeScale = g.timeScale;
        g.timeScale = msg.timeScale;

        this.levelUp.reset();
        (this.isHost ? this.host : this.client).attach();
        g.sessionManager.start();
        // Late or hidden frames: keep playing without drawing
        if (this.stopTicker) this.stopTicker();
        this.stopTicker = startTicker(() => g.steadyStep());
        this._changed();
    }

    /** Called from GameSessionManager.reset(): one Player per seat, ours on WASD. */
    createPlayers(scene) {
        const cx = CANVAS_WIDTH / 2;
        const cy = CANVAS_HEIGHT / 2;
        const n = this.runRoster.length;
        this.seatMap.clear();
        let local = null;
        const players = this.runRoster.map((r, i) => {
            const a = n > 1 ? (i / n) * Math.PI * 2 + Math.PI : 0;
            const radius = n > 1 ? 70 : 0;
            const p = new Player(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, scene, i, cleanColor(r.color) || SEAT_COLORS[r.seat % SEAT_COLORS.length]);
            p.netSeat = r.seat;
            p.netName = r.name;
            p.netMeta = r.meta || {};
            p.netPickedLevel = 1;
            p.canBeRevived = true;
            const mine = r.seat === this.mySeat;
            p.controls = mine ? 'wasd' : 'none';
            p.netMirror = !this.isHost;
            // Someone else's character: their own game judges what hits them
            p.netRemote = !mine;
            // Their torch lights our world but casts no shadow: four
            // shadow-mapped spot lights would be four extra scene passes
            if (!mine && p.visuals && p.visuals.spotLight) p.visuals.spotLight.castShadow = false;
            this.seatMap.set(r.seat, p);
            if (mine) local = p;
            return p;
        });
        return { players, local: local || players[0] };
    }

    playerBySeat(seat) {
        return this.seatMap.get(seat) || null;
    }

    /** True while our pause menu is open: our character stands still. */
    menuOpen() {
        const modal = this.game.ui.dom.pauseModal;
        return !!modal && !modal.classList.contains('hidden');
    }

    tick(dt) {
        // A simulated slow link (LocalRooms ?ping=) delivers on the game clock
        if (this.rooms && this.rooms.pump) this.rooms.pump();
        if (!this.inRun || !this.room) return;
        this.levelUp.tick();
        if (this.isHost) this.host.tick(dt);
        else this.client.tick(dt);
    }

    /** GameSessionManager.gameOver()/win() on any peer. */
    onRunEnded(victory) {
        if (!this.inRun) return;
        if (this.isHost && !this.ending) this.host.broadcastEnd(victory);
        this._endRun();
    }

    _onRunEndMessage(msg) {
        const g = this.game;
        g.gameTime = msg.gt;
        g.wave = msg.wave;
        g.kills = msg.kills;
        g.runSouls = msg.souls;
        if (msg.stats) Object.assign(g.stats, msg.stats);
        this.ending = true;
        if (msg.victory) g.win();
        else g.sessionManager.gameOver();
    }

    _hostLost() {
        if (!this.inRun) return;
        const g = this.game;
        this.ending = true; // we may have just become host: don't announce an end
        this.endReason = 'The host left the room';
        this._notice('The host left, so the run ended.');
        if (g.state !== 'gameover') g.sessionManager.gameOver();
        else this._endRun();
        if (g.ui.showStatusMessage) g.ui.showStatusMessage('Host left: run over', 4000);
    }

    _endRun() {
        this.inRun = false;
        if (this.stopTicker) {
            this.stopTicker();
            this.stopTicker = null;
        }
        this.levelUp.reset();
        this.host.detach();
        this.client.detach();
        if (this.game.resurrectionSystem) this.game.resurrectionSystem.hidePrompt();
        if (this.isHost && this.room) {
            try { this.room.unlock(); } catch (e) { /* not supported */ }
        }
        this._changed();
    }

    /** Back from the game over screen to the room's lobby (or the menu if the room closed). */
    _detachGame() {
        const g = this.game;
        if (g.net !== this) return;
        g.net = null;
        g.isMultiplayer = false;
        if (this.savedTimeScale !== undefined) {
            g.timeScale = this.savedTimeScale;
            this.savedTimeScale = undefined;
        }
    }

    returnToLobby() {
        const g = this.game;
        this._detachGame();
        g.reset();
        g.state = 'start';
        this._changed();
        return !!this.room;
    }

    // ---- revive prompt (local player) ----

    updateRevivePrompt() {
        const g = this.game;
        const el = g.resurrectionSystem && g.resurrectionSystem.promptEl;
        if (!el) return;
        const me = g.player;
        let target = null;
        if (me && !me.isDowned && me.health > 0) {
            for (const p of g.players) {
                if (p === me || !p.isDowned || !p.canBeRevived) continue;
                if (Math.hypot(me.x - p.x, me.y - p.y) < REVIVE_RANGE) { target = p; break; }
            }
        }
        if (!target || this.menuOpen()) {
            el.classList.add('hidden');
            return;
        }
        if (el.classList.contains('hidden') || !el.querySelector('.key-hint')) {
            el.innerHTML = 'HOLD <span class="key-hint">[E]</span> TO REVIVE';
        }
        el.classList.remove('hidden');
        const hint = el.querySelector('.key-hint');
        if (hint) hint.style.setProperty('--revive-progress', Math.min(100, (target.reviveProgress / REVIVE_TIME) * 100));
    }
}
