// Trophies kept in this browser, for the builds without Cassette (the site, dev): the same shape as
// Cassette's `achievements` (unlock, list), so CassetteProgress earns them the same way. There is no
// account, so they stay with this browser; Cassette's own count of players who hold each isn't known here.

import PROGRESS from './progress.json';

export const LOCAL_TROPHIES_KEY = 'vh_trophies';
const DECLARED = new Set(PROGRESS.achievements.map(a => a.id));

/** The held trophies: id -> when earned (ISO). A damaged entry reads as none. */
export function readHeld(storage = globalThis.localStorage) {
    try {
        const v = JSON.parse(storage.getItem(LOCAL_TROPHIES_KEY) || 'null');
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            return Object.fromEntries(Object.entries(v).filter(([id, at]) => DECLARED.has(id) && typeof at === 'string'));
        }
    } catch { /* storage blocked or damaged */ }
    return {};
}

export function localTrophies(storage = globalThis.localStorage, now = () => new Date()) {
    return {
        /** Like Cassette's: `{ unlocked, new }`, or null for an id not declared. */
        async unlock(id) {
            if (!DECLARED.has(id)) return null;
            const held = readHeld(storage);
            if (held[id]) return { unlocked: true, new: false };
            held[id] = now().toISOString();
            try { storage.setItem(LOCAL_TROPHIES_KEY, JSON.stringify(held)); } catch { /* storage full or blocked */ }
            return { unlocked: true, new: true };
        },
        /** The held ones, as Cassette lists them (no counts of players here). */
        async list() {
            return Object.entries(readHeld(storage)).map(([id, unlockedAt]) => ({ id, unlockedAt, unlocks: null }));
        },
    };
}
