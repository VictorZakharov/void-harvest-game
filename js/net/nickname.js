// The name a player goes by online, set in the lobby before a run. It is
// kept for this browser tab's session (sessionStorage), so two tabs of one
// browser can play as two different people; unset, the rooms service's
// name is used (Cassette's username, or ?name= on the game's own relay).

export const NICKNAME_MAX = 16;
const KEY = 'vh_nickname';

/** Trims, folds whitespace, drops control characters, and caps the length. */
export function cleanNickname(name) {
    const folded = String(name == null ? '' : name)
        .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    // Cut by characters, not UTF-16 units, so an emoji is never split in half
    return Array.from(folded).slice(0, NICKNAME_MAX).join('').trim();
}

/** This session's chosen name, or '' when none was set. */
export function loadNickname(store = globalThis.sessionStorage) {
    try { return cleanNickname(store && store.getItem(KEY)); } catch (e) { return ''; }
}

/** Keeps the name for this session (an empty name forgets it); returns it cleaned. */
export function saveNickname(name, store = globalThis.sessionStorage) {
    const clean = cleanNickname(name);
    try {
        if (!store) return clean;
        if (clean) store.setItem(KEY, clean);
        else store.removeItem(KEY);
    } catch (e) { /* storage off: the name lasts until reload */ }
    return clean;
}
