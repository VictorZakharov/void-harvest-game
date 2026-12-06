// ==================== ONLINE CO-OP: CHAT RULES ====================
// The rules of the party's text chat, after Last Stand's (src/net/chat.ts
// and CHAT in src/data/balance.ts there): shared by the game (js/net/chat.js)
// and the relay (server/rooms.mjs), so it imports nothing.
//
// A message has no gameplay effect, so every game sends its own straight
// to the room, and every game that hears one cleans it and holds its
// sender to the burst again: a teammate's game is someone else's code, and
// nothing it sends is trusted as it comes. The relay holds each connection
// to the same burst and drops what no game would send (too long, not text,
// to one player), so a modified game can't flood a room through it.

export const CHAT = {
    /** the most characters a message holds (whole characters: an emoji isn't cut in half) */
    most: 200,
    /** the longest text a game reads off the wire before cleaning (a message's spaces collapse as it is cleaned) */
    wireMost: 200 * 8,
    /** the lines kept, and how many show while the chat is shut at level-up */
    keep: 50,
    shownShut: 4,
    /** a player's messages: at most `burst` within `per` s, the rest dropped (by the game that sends, every game that hears, and the relay) */
    burst: 5,
    per: 5
};

/** Cassette's own chat (room.chat): one a second and 300 characters (https://cassette.gg/agents/multiplayer.md) */
export const CASSETTE_CHAT = { gapMs: 1000, most: 300 };

/**
 * A message as it's shown: no control or format characters (a line break,
 * a bidi override), its spaces one, trimmed, at most `CHAT.most`
 * characters (whole ones). '' when nothing is left.
 */
export function cleanChat(text) {
    if (typeof text !== 'string') return '';
    const flat = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
    return Array.from(flat).slice(0, CHAT.most).join('').trim();
}

/**
 * Counts each sender's messages within `per` seconds: `allow(key, now)` says
 * whether `key` may say another now (and if so counts it).
 */
export class ChatBurst {
    constructor(burst = CHAT.burst, perSeconds = CHAT.per) {
        this.burst = burst;
        this.perMs = perSeconds * 1000;
        this.sent = new Map();
    }

    allow(key, now) {
        const times = (this.sent.get(key) || []).filter(at => now - at < this.perMs);
        if (times.length >= this.burst) {
            this.sent.set(key, times);
            return false;
        }
        times.push(now);
        this.sent.set(key, times);
        return true;
    }

    forget(key) {
        this.sent.delete(key);
    }

    clear() {
        this.sent.clear();
    }
}

/** Whether a room message is a chat line the relay passes: `{ t: 'chat', text }`, text a string no longer than the wire allows. */
export function isChatMessage(data) {
    return !!data && typeof data === 'object' && data.t === 'chat';
}

export function chatOnWire(data) {
    return isChatMessage(data) && typeof data.text === 'string' && data.text.length > 0 && data.text.length <= CHAT.wireMost;
}
