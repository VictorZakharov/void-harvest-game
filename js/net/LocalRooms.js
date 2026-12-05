// ==================== LOCAL ROOMS (DEV) ====================
// A stand-in for Cassette's `cassette.rooms` that links browser tabs of
// the same origin through a BroadcastChannel, so online co-op can be
// played and tested on `npm run dev` (open the game in 2-4 tabs).
// Implements only the subset of the Cassette rooms API that js/net uses:
//   rooms: available, invited, create(), join(code), quickMatch()
//   room:  code, players, me, self, isHost, hostPlayer, info,
//          send(data, { to }), on(event, fn), invite(), lock(), unlock(),
//          leave()
//   events: message(data, from), join(player), leave(player),
//           host(player), close(reason)
// No relay, no host migration: if the host tab closes the room closes.
//
// `?ping=300&jitter=60` (or the `link` option) plays the tab over a slow
// network: every message it receives arrives half the ping plus up to the
// jitter later, never out of order, like a TCP link. Delays are measured
// on performance.now(), so a test that drives the clock drives them too.

const CHANNEL = 'void-harvest-local-rooms';
const CONSONANTS = 'BCDFGHJKLMNPQRSTVWXZ';

export function randomCode() {
    let code = '';
    for (let i = 0; i < 5; i++) code += CONSONANTS[Math.floor(Math.random() * CONSONANTS.length)];
    return code;
}

function randomId() {
    return Math.random().toString(36).slice(2, 10);
}

/** Small deterministic PRNG (mulberry32), so a test's jitter repeats. */
export function seededRandom(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * A one-way link: each message is due half the ping plus up to the
 * jitter after it arrives, and never before the one ahead of it.
 */
export class DelayLink {
    constructor({ ping = 0, jitter = 0, seed = 1 } = {}) {
        this.ping = ping;
        this.jitter = jitter;
        this.random = seededRandom(seed);
        this.queue = [];
        this.lastDue = 0;
    }

    get active() { return this.ping > 0 || this.jitter > 0; }

    push(msg, now) {
        const due = Math.max(this.lastDue, now + this.ping / 2 + this.random() * this.jitter);
        this.lastDue = due;
        this.queue.push({ due, msg });
    }

    /** Messages due by `now`, oldest first. */
    take(now) {
        let n = 0;
        while (n < this.queue.length && this.queue[n].due <= now) n++;
        return n ? this.queue.splice(0, n).map(q => q.msg) : [];
    }
}

export class RoomError extends Error {
    constructor(code) {
        super(code);
        this.code = code;
    }
}

class LocalRoom {
    constructor(rooms, code, selfPlayer, isHost) {
        this.rooms = rooms;
        this.code = code;
        this._selfId = selfPlayer.id;
        this._handlers = {};
        this._closed = false;
        this.players = [selfPlayer];
        this.info = { code, maxPlayers: 4, locked: false, public: false, queue: 'default', props: {} };
        this._isHost = isHost;
        this._seated = isHost; // a joiner is seated once a roster lists it
    }

    get self() { return this.players.find(p => p.id === this._selfId); }
    get me() { return this.self ? this.self.seat : -1; }
    get isHost() { return !!(this.self && this.self.host); }
    get hostPlayer() { return this.players.find(p => p.host) || null; }

    on(event, fn) {
        (this._handlers[event] = this._handlers[event] || []).push(fn);
        return () => {
            this._handlers[event] = (this._handlers[event] || []).filter(f => f !== fn);
        };
    }

    _emit(event, ...args) {
        (this._handlers[event] || []).forEach(fn => {
            try { fn(...args); } catch (e) { console.error('[LocalRooms]', event, e); }
        });
    }

    send(data, opts = {}) {
        if (this._closed) throw new RoomError('closed');
        let to = opts.to;
        if (to === 'host') to = this.hostPlayer ? this.hostPlayer.id : null;
        // Same delivery rule as Cassette: a send to yourself arrives locally
        if (to === this._selfId) {
            const from = this.self;
            queueMicrotask(() => this._emit('message', data, from));
            return;
        }
        this.rooms._post({ kind: 'msg', code: this.code, from: this._selfId, to: to || null, data });
    }

    async invite() {
        const url = `${location.origin}${location.pathname}?room=${this.code}`;
        try {
            await navigator.clipboard.writeText(url);
            return true;
        } catch (e) {
            return false;
        }
    }

    lock() { if (this.isHost) { this.info.locked = true; this._broadcastRoster(); } }
    unlock() { if (this.isHost) { this.info.locked = false; this._broadcastRoster(); } }

    leave() {
        if (this._closed) return;
        this.rooms._post({ kind: 'leave', code: this.code, id: this._selfId });
        this._close('left');
    }

    _close(reason) {
        if (this._closed) return;
        this._closed = true;
        this.rooms._rooms.delete(this.code);
        this.rooms._roomClosed(this, reason);
        this._emit('close', reason);
    }

    // ---- host side ----
    _broadcastRoster() {
        this.rooms._post({ kind: 'roster', code: this.code, players: this.players, info: this.info });
    }

    _handle(msg) {
        if (this._closed) return;
        switch (msg.kind) {
            case 'msg': {
                if (msg.from === this._selfId) return;
                if (msg.to && msg.to !== this._selfId) return;
                const from = this.players.find(p => p.id === msg.from);
                if (from) this._emit('message', msg.data, from);
                break;
            }
            case 'join-req': {
                if (!this.isHost) return;
                const fail = (error) => this.rooms._post({ kind: 'join-fail', code: this.code, id: msg.player.id, error });
                if (this.info.locked) return fail('locked');
                if (this.players.length >= this.info.maxPlayers) return fail('full');
                const used = new Set(this.players.map(p => p.seat));
                let seat = 0;
                while (used.has(seat)) seat++;
                const player = { ...msg.player, seat, host: false, away: false };
                this.players.push(player);
                this.players.sort((a, b) => a.seat - b.seat);
                this._broadcastRoster();
                this._emit('join', player);
                break;
            }
            case 'roster': {
                if (this.isHost) return;
                const before = new Set(this.players.map(p => p.id));
                const after = new Set(msg.players.map(p => p.id));
                const old = this.players;
                this.players = msg.players;
                this.info = msg.info;
                if (!after.has(this._selfId)) {
                    // A roster sent before ours was accepted (someone else
                    // joined, or the room unlocked) is not a kick
                    if (this._seated) this._close('kicked');
                    return;
                }
                this._seated = true;
                msg.players.forEach(p => { if (!before.has(p.id) && p.id !== this._selfId) this._emit('join', p); });
                old.forEach(p => { if (!after.has(p.id)) this._emit('leave', p); });
                break;
            }
            case 'leave': {
                const p = this.players.find(q => q.id === msg.id);
                if (!p) return;
                if (p.host) {
                    // No migration in the dev stand-in: the room ends
                    this._close('lost');
                    return;
                }
                this.players = this.players.filter(q => q.id !== msg.id);
                if (this.isHost) this._broadcastRoster();
                this._emit('leave', p);
                break;
            }
            case 'probe': {
                if (this.isHost && !this.info.locked && this.players.length < this.info.maxPlayers && this.info.public) {
                    this.rooms._post({ kind: 'probe-ok', code: this.code, id: msg.id });
                }
                break;
            }
        }
    }
}

export class LocalRooms {
    static instance() {
        if (!LocalRooms._instance) LocalRooms._instance = new LocalRooms();
        return LocalRooms._instance;
    }

    /**
     * @param {Object} [opts] for tests: `search` (instead of location.search),
     *   `channel` name, `link` ({ping, jitter, seed}) for a slow network
     */
    constructor(opts = {}) {
        const search = new URLSearchParams(opts.search !== undefined ? opts.search
            : (typeof location !== 'undefined' ? location.search : ''));
        this.available = typeof BroadcastChannel !== 'undefined';
        this.invited = search.get('room');
        this._rooms = new Map();
        this._waiters = [];
        this.selfId = randomId();
        this.username = search.get('name') || `Guest ${randomCode()}`;
        this.link = new DelayLink(opts.link || {
            ping: Number(search.get('ping')) || 0,
            jitter: Number(search.get('jitter')) || 0,
            seed: Number(search.get('seed')) || 1
        });
        if (this._openTransport(opts)) {
            if (typeof window !== 'undefined') {
                window.addEventListener('pagehide', () => {
                    this._rooms.forEach(r => r.leave());
                });
            }
            if (this.link.active) this._pumpTimer = setInterval(() => this.pump(), 4);
        }
    }

    /** Opens the link between games (here a BroadcastChannel); false when there is none. */
    _openTransport(opts) {
        if (!this.available) return false;
        this.channel = new BroadcastChannel(opts.channel || CHANNEL);
        this.channel.onmessage = (e) => this._arrive(e.data);
        return true;
    }

    _post(msg) {
        this.channel.postMessage(msg);
    }

    /** A room of ours closed, for `reason` (RelayRooms tells its relay). */
    _roomClosed(room, reason) {}

    _arrive(msg) {
        if (!this.link.active) {
            this._receive(msg);
            return;
        }
        this.link.push(msg, performance.now());
        this.pump();
    }

    /** Delivers the messages a slow link has made due (the game loop calls this too). */
    pump() {
        for (const msg of this.link.take(performance.now())) this._receive(msg);
    }

    /** Closes the channel (tests). */
    close() {
        clearInterval(this._pumpTimer);
        if (this.channel) this.channel.close();
    }

    _receive(msg) {
        this._waiters.slice().forEach(w => w(msg));
        if (msg.kind === 'probe') {
            this._rooms.forEach(r => r._handle(msg));
            return;
        }
        const room = this._rooms.get(msg.code);
        if (room) room._handle(msg);
    }

    _wait(match, ms) {
        return new Promise((resolve) => {
            const waiter = (msg) => {
                const r = match(msg);
                if (r !== undefined) { done(); resolve(r); }
            };
            const done = () => {
                clearTimeout(timer);
                this._waiters = this._waiters.filter(w => w !== waiter);
            };
            const timer = setTimeout(() => { done(); resolve(null); }, ms);
            this._waiters.push(waiter);
        });
    }

    _selfPlayer(host) {
        return { id: this.selfId, username: this.username, seat: 0, host, away: false };
    }

    async create(opts = {}) {
        if (!this.available) throw new RoomError('rooms_off');
        const code = opts.code || randomCode();
        const room = new LocalRoom(this, code, this._selfPlayer(true), true);
        room.info.maxPlayers = Math.min(opts.maxPlayers || 4, 8);
        room.info.public = !!opts.public;
        this._rooms.set(code, room);
        return room;
    }

    async join(code) {
        if (!this.available) throw new RoomError('rooms_off');
        code = String(code || '').trim().toUpperCase();
        if (!/^[A-Z]{5}$/.test(code)) throw new RoomError('invalid_room');
        const room = new LocalRoom(this, code, this._selfPlayer(false), false);
        this._rooms.set(code, room);
        const reply = this._wait(msg => {
            if (msg.code !== code) return undefined;
            if (msg.kind === 'join-fail' && msg.id === this.selfId) return { error: msg.error };
            if (msg.kind === 'roster' && msg.players.some(p => p.id === this.selfId)) return { ok: true };
            return undefined;
        }, (this.joinWaitMs || 1500) + this.link.ping + this.link.jitter * 2);
        this._post({ kind: 'join-req', code, player: this._selfPlayer(false) });
        const r = await reply;
        if (!r || r.error) {
            this._rooms.delete(code);
            throw new RoomError(r ? r.error : 'not_found');
        }
        return room;
    }

    async quickMatch(opts = {}) {
        if (!this.available) throw new RoomError('rooms_off');
        const probeId = randomId();
        const found = this._wait(msg => (msg.kind === 'probe-ok' && msg.id === probeId) ? msg.code : undefined, 400);
        this._post({ kind: 'probe', code: null, id: probeId });
        const code = await found;
        if (code) {
            try { return await this.join(code); } catch (e) { /* raced: fall through */ }
        }
        return this.create({ ...opts, public: true });
    }
}
