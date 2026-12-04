// ==================== RELAY ROOMS (ONLINE BUILD) ====================
// The online build's rooms (`npm run build:online`, served by the game's
// own server, server/relay.mjs, as Dokci deploys it): LocalRooms' rooms,
// the host's game seating players and sending rosters, carried over a
// WebSocket to the relay instead of a BroadcastChannel, so games on
// different machines play together without Cassette.
//
// The relay stamps who each message is from, lets only a room's host send
// rosters, answers quick-match probes itself, and leaves a dropped
// connection's rooms for it (server/rooms.mjs). Frames: relayFrame.mjs.
//
// The relay is the page's own host at /rooms (`?server=wss://host/rooms`
// picks another). The connection opens on the first create/join, and
// closing it (a relay restart, a lost network) ends the rooms in it.
import { LocalRooms, RoomError, randomCode } from './LocalRooms.js';
import { encodeFrame, decodeFrame } from './relayFrame.mjs';

/** how long a connection or a relay's answer may take, ms */
const CONNECT_MS = 8000;
const ANSWER_MS = 5000;

/** The relay's address: `?server=`, else the page's own host at /rooms. */
export function relayUrl(search) {
    const asked = search.get('server');
    if (asked) return asked;
    if (typeof location === 'undefined') return null;
    return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/rooms`;
}

export class RelayRooms extends LocalRooms {
    static instance() {
        if (!RelayRooms._instance) RelayRooms._instance = new RelayRooms();
        return RelayRooms._instance;
    }

    /**
     * @param {Object} [opts] LocalRooms' options, and `url` (the relay's
     *   WebSocket address; else relayUrl()), `WebSocket` (tests in Node)
     */
    constructor(opts = {}) {
        super(opts);
        const search = new URLSearchParams(opts.search !== undefined ? opts.search
            : (typeof location !== 'undefined' ? location.search : ''));
        this.WS = opts.WebSocket || (typeof WebSocket !== 'undefined' ? WebSocket : null);
        this.url = opts.url || relayUrl(search);
        this.available = !!(this.WS && this.url);
        this.ws = null;
        this._connecting = null;
        /** a host's roster may take a round trip over the internet */
        this.joinWaitMs = ANSWER_MS;
    }

    /** No link until a room is opened (_connect). */
    _openTransport() {
        return true;
    }

    get connected() {
        return !!this.ws && this.ws.readyState === 1;
    }

    /** Connects to the relay (once), resolving when it has said hello with our id. */
    _connect() {
        if (this.connected && !this._connecting) return Promise.resolve();
        if (this._connecting) return this._connecting;
        this._connecting = new Promise((resolve, reject) => {
            let ws;
            try {
                ws = new this.WS(this.url);
            } catch (e) {
                this._connecting = null;
                reject(new RoomError('unavailable'));
                return;
            }
            ws.binaryType = 'arraybuffer';
            this.ws = ws;
            let ready = false;
            const timer = setTimeout(() => ws.close(), CONNECT_MS);
            ws.onmessage = (e) => {
                const frame = decodeFrame(e.data);
                if (!frame) return;
                if (!ready) {
                    if (frame.head.kind !== 'hello') return;
                    ready = true;
                    clearTimeout(timer);
                    this.selfId = String(frame.head.id);
                    this._connecting = null;
                    resolve();
                    return;
                }
                this._arrive(this._fromFrame(frame));
            };
            ws.onclose = () => {
                clearTimeout(timer);
                if (this.ws === ws) this.ws = null;
                if (!ready) {
                    this._connecting = null;
                    reject(new RoomError('unavailable'));
                    return;
                }
                // The relay is gone (restarted, or the network dropped): so are our rooms
                [...this._rooms.values()].forEach(r => r._close('lost'));
            };
            ws.onerror = () => {}; // a close follows
        });
        return this._connecting;
    }

    /** A relay frame as the message LocalRooms reads. */
    _fromFrame({ head, payload }) {
        if (head.kind === 'msg' && head.bin) {
            const msg = { ...head, data: payload ? payload.slice().buffer : new ArrayBuffer(0) };
            delete msg.bin;
            return msg;
        }
        return head;
    }

    _post(msg) {
        if (!this.connected) return;
        const { data, ...head } = msg;
        let payload = null;
        if (msg.kind === 'msg') {
            // Binary rides as bytes; anything else in the header as JSON
            if (data && typeof data.byteLength === 'number') {
                payload = data;
                head.bin = 1;
            } else {
                head.data = data;
            }
            delete head.from; // the relay says who it's from
        }
        this.ws.send(encodeFrame(head, payload));
    }

    /** Sends `head` and waits for the relay's answer about it (null after ANSWER_MS). */
    async _ask(head, match) {
        const answer = this._wait(match, ANSWER_MS);
        this._post(head);
        return answer;
    }

    /** Opens room `code` at the relay: creates it, or enters it to ask to join. */
    async _open(code, create, opts = {}) {
        const r = await this._ask({ kind: 'open', code, create, public: !!opts.public, maxPlayers: opts.maxPlayers }, (msg) => {
            if (msg.code !== code) return undefined;
            if (msg.kind === 'opened') return { ok: true };
            if (msg.kind === 'open-fail') return { error: msg.error };
            return undefined;
        });
        return r || { error: 'unavailable' };
    }

    _roomClosed(room, reason) {
        // A room we left said so already; one that closed on us (kicked, lost) still holds our place
        if (reason !== 'left') this._post({ kind: 'leave', code: room.code, id: this.selfId });
    }

    async create(opts = {}) {
        if (!this.available) throw new RoomError('rooms_off');
        await this._connect();
        for (let tries = 0; tries < 5; tries++) {
            const code = randomCode();
            const r = await this._open(code, true, { public: opts.public, maxPlayers: Math.min(opts.maxPlayers || 4, 8) });
            if (r.ok) {
                return super.create({ ...opts, code });
            }
            if (r.error !== 'taken') throw new RoomError(r.error);
        }
        throw new RoomError('unavailable');
    }

    async join(code) {
        if (!this.available) throw new RoomError('rooms_off');
        code = String(code || '').trim().toUpperCase();
        if (!/^[A-Z]{5}$/.test(code)) throw new RoomError('invalid_room');
        await this._connect();
        const r = await this._open(code, false);
        if (!r.ok) throw new RoomError(r.error);
        try {
            return await super.join(code);
        } catch (e) {
            this._post({ kind: 'leave', code, id: this.selfId });
            throw e;
        }
    }

    async quickMatch(opts = {}) {
        if (!this.available) throw new RoomError('rooms_off');
        await this._connect();
        const id = Math.random().toString(36).slice(2, 10);
        const code = await this._ask({ kind: 'probe', id }, (msg) => {
            if (msg.id !== id) return undefined;
            if (msg.kind === 'probe-ok') return msg.code;
            if (msg.kind === 'probe-none') return '';
            return undefined;
        });
        if (code) {
            try { return await this.join(code); } catch (e) { /* filled up or closed meanwhile: make one */ }
        }
        return this.create({ ...opts, public: true });
    }

    /** Closes the connection (tests). */
    close() {
        super.close();
        if (this.ws) this.ws.close();
    }
}
