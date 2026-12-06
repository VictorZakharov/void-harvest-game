// The relay's rooms, with no sockets in them (relay.mjs gives each
// connection a `send(bytes)`), so the tests drive them directly.
//
// The relay doesn't run the game or the room: the room's host (a player's
// game, js/net/LocalRooms.js) seats players and lists them in its
// rosters, as it does over the dev build's BroadcastChannel. The relay
// only carries a room's messages between its members, and holds what a
// host must not be trusted with or can't know:
//  - who a message is from: it stamps every message with the sender's id
//  - who may send rosters and refusals: the room's host alone
//  - who left: a dropped connection leaves its rooms as if it said so
//  - which public room a quick match joins: from the rooms' size and lock
//  - what chat it carries (js/net/chatRules.mjs, after Last Stand's): a
//    line is `{ t: 'chat', text }` to the whole room, its text a string no
//    longer than the wire allows, each connection held to the games' own
//    burst; anything else that says it is chat is dropped, and a line goes
//    on with nothing but its text
import { encodeFrame } from '../js/net/relayFrame.mjs';
import { ChatBurst, chatOnWire, isChatMessage } from '../js/net/chatRules.mjs';

export const CODE = /^[A-Z]{5}$/;
/** the most players a room seats (the game's own is 4), and connections it holds while they join */
export const MAX_SEATS = 8;
export const MAX_MEMBERS = MAX_SEATS + 4;
/** the most rooms one connection may be in at once (a game is in one) */
export const ROOMS_EACH = 2;
const NAME_MOST = 32;

let nextId = 1;
const newId = () => `p${(nextId++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export class Relay {
    /** @param {{maxRooms?: number}} [opts] */
    constructor(opts = {}) {
        this.maxRooms = opts.maxRooms || 1000;
        this.rooms = new Map();
        this.clients = new Set();
        /** each connection's chat lines within the burst (`now` is a test's clock) */
        this.chat = new ChatBurst();
        this.now = opts.now || (() => Date.now());
        /** chat lines refused (over the burst, malformed or to one player) */
        this.chatDropped = 0;
    }

    /** A new connection: `send(bytes)` delivers a frame to it. Says hello with its id. */
    connect(send) {
        const client = { id: newId(), send, rooms: new Set() };
        this.clients.add(client);
        this._to(client, { kind: 'hello', id: client.id });
        return client;
    }

    /** The connection dropped: it leaves every room it was in. */
    disconnect(client) {
        if (!this.clients.delete(client)) return;
        this.chat.forget(client.id);
        for (const code of [...client.rooms]) this._leave(client, code);
    }

    /** A frame from `client`: its `head` and binary `payload` (or null). */
    receive(client, head, payload) {
        if (!this.clients.has(client) || !head || typeof head.kind !== 'string') return;
        switch (head.kind) {
            case 'open': return this._open(client, head);
            case 'leave': return this._leave(client, head.code);
            case 'probe': return this._probe(client, head);
            case 'msg': return this._msg(client, head, payload);
            case 'join-req': return this._joinReq(client, head);
            case 'roster': return this._roster(client, head);
            case 'join-fail': return this._fromHost(client, head, { kind: 'join-fail', code: head.code, id: String(head.id), error: String(head.error) });
            default: return; // probe-ok and anything else: the relay answers probes itself
        }
    }

    stats() {
        return { rooms: this.rooms.size, players: this.clients.size, chatDropped: this.chatDropped };
    }

    _to(client, head, payload) {
        client.send(encodeFrame(head, payload));
    }

    /** One frame to every member of `room` but `except` (encoded once). */
    _toRoom(room, head, payload, except) {
        const frame = encodeFrame(head, payload);
        for (const m of room.members) if (m !== except) m.send(frame);
    }

    _member(client, code) {
        const room = typeof code === 'string' ? this.rooms.get(code) : null;
        return room && room.members.has(client) ? room : null;
    }

    _open(client, head) {
        const code = head.code;
        const fail = (error) => this._to(client, { kind: 'open-fail', code, error });
        if (typeof code !== 'string' || !CODE.test(code)) return fail('invalid_room');
        if (client.rooms.has(code)) return this._to(client, { kind: 'opened', code });
        if (client.rooms.size >= ROOMS_EACH) return fail('rate');
        if (head.create) {
            if (this.rooms.has(code)) return fail('taken');
            if (this.rooms.size >= this.maxRooms) return fail('unavailable');
            const max = Math.max(1, Math.min(MAX_SEATS, Number(head.maxPlayers) || 4));
            this.rooms.set(code, {
                code, host: client, members: new Set([client]),
                public: !!head.public, locked: false, maxPlayers: max, seated: 1, opened: Date.now()
            });
        } else {
            const room = this.rooms.get(code);
            if (!room) return fail('not_found');
            if (room.members.size >= MAX_MEMBERS) return fail('full');
            room.members.add(client);
        }
        client.rooms.add(code);
        this._to(client, { kind: 'opened', code });
    }

    _leave(client, code) {
        const room = this._member(client, code);
        if (!room) return;
        room.members.delete(client);
        client.rooms.delete(code);
        this._toRoom(room, { kind: 'leave', code, id: client.id });
        if (room.host === client) {
            // The host's game was the room: it ends for everyone (they close on its leave)
            this.rooms.delete(code);
            for (const m of room.members) m.rooms.delete(code);
        }
    }

    _probe(client, head) {
        const id = String(head.id || '');
        let best = null;
        for (const room of this.rooms.values()) {
            if (!room.public || room.locked || room.host === client) continue;
            if (room.seated >= room.maxPlayers || room.members.size >= MAX_MEMBERS) continue;
            if (!best || room.opened < best.opened) best = room;
        }
        this._to(client, best ? { kind: 'probe-ok', id, code: best.code } : { kind: 'probe-none', id });
    }

    _msg(client, head, payload) {
        const room = this._member(client, head.code);
        if (!room) return;
        const out = { kind: 'msg', code: room.code, from: client.id };
        if (payload) out.bin = 1;
        else if (isChatMessage(head.data)) {
            // Chat: to the whole room, text only, within the burst
            if (head.to != null || !chatOnWire(head.data) || !this.chat.allow(client.id, this.now())) {
                this.chatDropped++;
                return;
            }
            out.data = { t: 'chat', text: head.data.text };
        } else out.data = head.data;
        if (head.to != null) {
            const to = [...room.members].find(m => m.id === head.to);
            if (to && to !== client) this._to(to, out, payload);
            return;
        }
        this._toRoom(room, out, payload, client);
    }

    _joinReq(client, head) {
        const room = this._member(client, head.code);
        if (!room || room.host === client) return;
        const p = head.player || {};
        // Who is joining is the connection's own id, whatever it says
        const player = { id: client.id, username: String(p.username || 'Guest').slice(0, NAME_MOST), seat: 0, host: false, away: false };
        this._to(room.host, { kind: 'join-req', code: room.code, player });
    }

    _roster(client, head) {
        const room = this._member(client, head.code);
        if (!room || room.host !== client || !Array.isArray(head.players)) return;
        const info = head.info && typeof head.info === 'object' ? head.info : {};
        room.locked = !!info.locked;
        room.seated = head.players.length;
        this._toRoom(room, { kind: 'roster', code: room.code, players: head.players, info }, null, client);
    }

    _fromHost(client, head, out) {
        const room = this._member(client, head.code);
        if (!room || room.host !== client) return;
        this._toRoom(room, out, null, client);
    }
}
