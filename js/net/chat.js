// ==================== ONLINE CO-OP: CHAT ====================
// The party's text chat (after Last Stand's src/net/chat.ts): the lines a
// room has said, oldest first, and the rules each obeys (chatRules.mjs).
// NetSession carries the lines: over Cassette's own chat where its rooms
// have one (room.chat, which Cassette filters and holds to one a second),
// else as room messages `{ t: 'chat', text }` (RelayRooms, whose relay
// checks them too, and LocalRooms). js/ui/ChatPanel.js draws them.
//
// Every line is cleaned (cleanChat) and its sender held to CHAT.burst
// within CHAT.per s, by the game that sends it and again by every game
// that hears it. A line is text, never markup.
import { CHAT, ChatBurst, cleanChat } from './chatRules.mjs';

export { CHAT, cleanChat };

export class ChatLog {
    /** @param {() => number} [now] ms (performance.now: a test's fake clock drives it) */
    constructor(now) {
        this.now = now || (() => performance.now());
        /** { id, name, color, text, at, self?, note? }, oldest first */
        this.lines = [];
        this.burst = new ChatBurst();
        this.listeners = [];
        this.lastSentAt = -Infinity;
    }

    /** Runs `fn(line)` with each line as it comes, and `fn(null)` when they're all cleared. */
    onLine(fn) {
        this.listeners.push(fn);
        return () => { this.listeners = this.listeners.filter(f => f !== fn); };
    }

    _add(line) {
        this.lines.push(line);
        if (this.lines.length > CHAT.keep) this.lines.splice(0, this.lines.length - CHAT.keep);
        this.listeners.forEach(fn => {
            try { fn(line); } catch (e) { console.error('[chat]', e); }
        });
        return line;
    }

    /**
     * Whether we may say `text` now: 'sent' (counted; the cleaned text in
     * `clean`), 'empty' (nothing left once cleaned) or 'tooFast' (over the
     * burst, or under `gapMs` since our last: Cassette's one a second).
     */
    check(text, gapMs = 0) {
        const clean = cleanChat(text);
        if (!clean) return { result: 'empty', clean };
        const now = this.now();
        if (now - this.lastSentAt < gapMs) return { result: 'tooFast', clean };
        if (!this.burst.allow('self', now)) return { result: 'tooFast', clean };
        this.lastSentAt = now;
        return { result: 'sent', clean };
    }

    /** Our own line, shown at once (check() said 'sent'). */
    mine(who, clean) {
        return this._add({ ...who, text: clean, at: this.now(), self: true });
    }

    /** A teammate's line as it came: checked, cleaned and held to the burst again here. Null when dropped. */
    heard(who, text) {
        if (typeof text !== 'string' || text.length > CHAT.wireMost) return null;
        const clean = cleanChat(text);
        if (!clean || !this.burst.allow(`p:${who.id}`, this.now())) return null;
        return this._add({ ...who, text: clean, at: this.now() });
    }

    /** The game's own word in the chat (someone joined or left, a line refused). */
    note(text) {
        return this._add({ id: '', name: '', color: '', text, at: this.now(), note: true });
    }

    /** Every line gone (a room left). */
    clear() {
        this.lines.length = 0;
        this.burst.clear();
        this.lastSentAt = -Infinity;
        this.listeners.forEach(fn => fn(null));
    }
}
