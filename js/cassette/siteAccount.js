// Trophies off Cassette (the site), with an optional account on the game's server (server/accounts.mjs: Google
// through Dokci), so a player's trophies follow them to any browser. Two stores, never mixed:
//   - this browser's own (vh_trophies, localTrophies.js): earned signed out. No account action ever removes them.
//   - each account's copy (vh_trophies_accounts: { [id]: held }): what the server holds plus what it hasn't taken
//     yet, earned signed in. `id` is the server's id for the account, which names no one. A copy is shown only while
//     its account is signed in, and whatever the server lacks is sent again whenever that account is back: an unlock
//     sent offline, or a server that lost its data, loses nothing. Other accounts here never see or touch it.
//   Every write reads the stored copies first and changes one entry, so two tabs never undo each other; each write to
//   the server names its account, and the server refuses it (409) if another is signed in now (a tab left from before).
// Signing in (the return from Dokci, which the server marks with a two-minute cookie) adds this browser's own
// trophies to the account, the earlier day kept.
// The server also counts each trophy's holders, for the share of players. With no such server (dev, a plain host)
// /api/trophies doesn't answer JSON and all of this stays off: the browser alone.

import PROGRESS from './progress.json';
import { localTrophies, readHeld } from './localTrophies.js';

const IDS = PROGRESS.achievements.map((a) => a.id);
const DECLARED = new Set(IDS);
/** Sign-in sends the player away and back here; this opens the Trophies screen again on the way back. */
export const RETURN_PARAM = 'trophies';
export const ACCOUNTS_KEY = 'vh_trophies_accounts';
const ACCOUNT_COOKIE = '__Host-vh_account';
const SIGNED_IN_COOKIE = '__Host-vh_signed_in';
/** The account last seen signed in here: when the server doesn't answer, the page goes on as that account. */
const LAST_KEY = 'vh_trophies_signed_in';
const RETRY_MS = 20000; // no answer: ask again this often while the page is open
const WAIT_MS = 6000; // the server's first answer: past this the page goes on as signed out

/** Dokci's error codes (the server passes them on), in words; anything else is a plain failure. */
const ERRORS = {
    access_denied: 'You cancelled the sign-in.',
    browser_mismatch: 'Sign-in started in another browser. Try again here.',
    busy: 'Sign-in is busy. Try again in a minute.',
    unavailable: 'Sign-in is unavailable right now.',
    not_hosted: 'Sign-in is unavailable on this address.',
};
const errorWords = (code) => ERRORS[code] || 'Sign-in did not finish. Try again.';

const time = (at) => (typeof at === 'string' ? Date.parse(at) : NaN);
/** a is a day, and earlier than b (or b isn't one). */
const earlier = (a, b) => Number.isFinite(time(a)) && (!Number.isFinite(time(b)) || time(a) < time(b));

/** The ones in `mine` the server lacks, or holds from later. */
function missing(mine, theirs) {
    return Object.fromEntries(Object.entries(mine).filter(([id, at]) => DECLARED.has(id) && Number.isFinite(time(at))
        && (!theirs[id] || earlier(at, theirs[id]))));
}

/** Every account's copy kept here: id -> held. */
function readAccounts(storage) {
    try {
        const v = JSON.parse(storage.getItem(ACCOUNTS_KEY) || 'null');
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            const out = {};
            for (const [id, held] of Object.entries(v)) {
                if (held && typeof held === 'object') {
                    out[id] = Object.fromEntries(Object.entries(held).filter(([t, at]) => DECLARED.has(t) && typeof at === 'string'));
                }
            }
            return out;
        }
    } catch { /* blocked or damaged */ }
    return {};
}
/** Joins `held` into account `id`'s stored copy (the earlier day of each) and returns the joined copy. */
function keepFor(storage, id, held) {
    const all = readAccounts(storage);
    const mine = all[id] || {};
    for (const [t, at] of Object.entries(held)) if (DECLARED.has(t) && (!mine[t] || earlier(at, mine[t]))) mine[t] = at;
    all[id] = mine;
    try { storage.setItem(ACCOUNTS_KEY, JSON.stringify(all)); } catch { /* full or blocked */ }
    return mine;
}

/** Whether this load is the return from signing in (the server's two-minute cookie). */
function signedInMark() {
    return !!globalThis.document && new RegExp(`(?:^|;\\s*)${SIGNED_IN_COOKIE}=1`).test(document.cookie);
}
/** The mark used up: once the browser's trophies reached the account. */
function clearSignedInMark() {
    if (globalThis.document) document.cookie = `${SIGNED_IN_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;
}

function remember(storage, id) {
    try { if (id) storage.setItem(LAST_KEY, id); else storage.removeItem(LAST_KEY); } catch { /* blocked */ }
}
function remembered(storage) {
    try { return storage.getItem(LAST_KEY); } catch { return null; }
}

/** The signed-in address the server left for the page (its cookie), or null; kept as long as the session is. */
function readEmail() {
    if (!globalThis.document) return null;
    const m = /(?:^|;\s*)__Host-vh_account=([^;]+)/.exec(document.cookie);
    if (!m) return null;
    document.cookie = `${ACCOUNT_COOKIE}=${m[1]}; Path=/; Max-Age=${180 * 86400}; Secure; SameSite=Lax`;
    try { return decodeURIComponent(m[1]); } catch { return null; }
}

export function siteAccount({ fetcher = (...a) => fetch(...a), storage = globalThis.localStorage, href = () => location.href } = {}) {
    const local = localTrophies(storage);
    // error: why signing in failed (shown signed out); leaveError: why signing out failed (shown signed in)
    // offline: signed in as far as this browser knows, the server not answering
    const state = { available: false, signedIn: false, offline: false, email: null, counts: null, error: null, leaveError: null };
    /** The signed-in account's id, or null signed out. */
    let account = null;
    let leaving = null;
    /** The page's own copy of the account's trophies (the stored one, with what this page joined). */
    const shown = () => readAccounts(storage)[account] || {};

    async function call(method, body) {
        try {
            const res = await fetcher('/api/trophies', {
                method, credentials: 'same-origin', signal: AbortSignal.timeout(WAIT_MS),
                headers: body ? { 'Content-Type': 'application/json' } : undefined,
                body: body ? JSON.stringify(body) : undefined,
            });
            if (res.status === 409) return { conflict: true };
            if (res.status === 404 || res.status === 405) return undefined; // no accounts on this host
            if (!res.ok) return null;
            try { return await res.json(); } catch { return undefined; } // a page, not an answer: no accounts here
        } catch { return null; } // no answer (offline, too slow): null, asked again later
    }

    /**
     * What the server said: who is signed in, the counts, and the account's trophies joined to its copy here.
     * (`call` answers null for no answer, undefined for a host with no accounts.)
     */
    function absorb(got) {
        if (!got || got.signIn !== true) return false;
        state.available = true;
        state.counts = got.counts && typeof got.counts === 'object' ? got.counts : state.counts;
        state.signedIn = !!got.signedIn && typeof got.account === 'string';
        const was = account;
        account = state.signedIn ? got.account : null;
        state.offline = false;
        state.leaveError = null;
        remember(storage, account);
        if (account) keepFor(storage, account, got.held || {});
        if (account !== was) state.email = account ? readEmail() : null;
        return true;
    }

    /** Sends what the account's copy (and, on signing in, this browser) has that the server lacks. */
    async function sync(got, withBrowser) {
        const theirs = got.held || {};
        // the account's copy takes the browser's first, so a failed send is tried again next time
        const mine = keepFor(storage, account, withBrowser ? readHeld(storage) : {});
        const send = missing(mine, theirs);
        if (!Object.keys(send).length) return true;
        const r = await call('POST', { account, held: send });
        if (r && r.conflict) { refresh().then(changed); return false; }
        if (r) absorb(r);
        return !!r;
    }

    let retry = null;
    /** Moves on at each sign-out: an answer to a request from before it is not applied. */
    let generation = 0;
    /**
     * Asks the server who is signed in and sends what it lacks. With no answer, a page whose browser was last signed
     * in goes on as that account (its trophies kept in that account's copy, sent once the server answers), and asks
     * again every RETRY_MS. The sending runs on after the answer: the page waits for one request at most.
     */
    async function refresh() {
        clearTimeout(retry);
        const asked = generation;
        const got = await call('GET');
        if (asked !== generation) return; // signed out meanwhile: this answer is from before
        if (got === undefined || (got && got.signIn === false)) { // no accounts on this host: the browser alone
            account = null;
            state.available = state.signedIn = state.offline = false;
            return;
        }
        if (!absorb(got)) {
            // no answer: go on as the account last signed in here, but only while its session cookie's companion
            // (the address) is still here: cookies cleared means the session is gone, and so is the account
            const last = remembered(storage);
            if (last && !state.available && readEmail()) {
                account = last;
                state.available = state.signedIn = state.offline = true;
                state.email = readEmail();
            }
            if (got === null) retry = setTimeout(() => refresh().then(changed), RETRY_MS);
            return;
        }
        if (state.signedIn) {
            const withBrowser = signedInMark();
            sync(got, withBrowser).then((sent) => { if (sent && withBrowser) clearSignedInMark(); changed(); });
        }
    }
    const listeners = new Set();
    const changed = () => { for (const fn of listeners) fn(); };

    const ready = refresh();
    // another tab signed in or out, or the page came back to the front: ask again
    if (globalThis.window) {
        window.addEventListener('storage', (e) => { if (e.key === LAST_KEY) refresh().then(changed); });
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh().then(changed); });
    }

    async function leave() {
        let ok = false, status = 0;
        try {
            const res = await fetcher('/auth/signout', {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ account }), signal: AbortSignal.timeout(WAIT_MS),
            });
            ok = res.ok;
            status = res.status;
        } catch { /* offline */ }
        if (status === 409) { await refresh(); changed(); return false; } // another account is signed in now
        if (!ok) { state.leaveError = 'Could not sign out. Check the connection and try again.'; return false; }
        generation++;
        remember(storage, null);
        // the account's copy stays here under its id (sent again when it is back); this browser shows its own again
        account = null;
        state.signedIn = false;
        state.email = null;
        state.error = null;
        state.leaveError = null;
        return true;
    }

    return {
        state,
        ready,
        /** Calls `fn` when who is signed in, or what the account holds, changed after the page loaded. */
        onChange(fn) { listeners.add(fn); },
        store: {
            async unlock(id) {
                await ready;
                if (!account) return local.unlock(id); // signed out: the server counts only accounts' trophies
                if (!DECLARED.has(id)) return null;
                if (shown()[id]) return { unlocked: true, new: false };
                const mine = account, at = new Date().toISOString(), asked = generation;
                keepFor(storage, mine, { [id]: at }); // kept before it is sent: a failed send is sent again
                if (state.counts) state.counts[id] = (state.counts[id] || 0) + 1;
                call('POST', { account: mine, held: { [id]: at } }).then(async (r) => {
                    // another account is signed in now (this tab was left from before): the trophy stays in its
                    // own account's copy, and this page learns who is signed in
                    if (r && r.conflict) { await refresh(); changed(); return; }
                    if (r && !r.conflict && asked === generation) absorb(r);
                });
                return { unlocked: true, new: true };
            },
            /** As Cassette lists them; with the server's counts, every trophy (unearned too) with its holders. */
            async list() {
                await ready;
                const held = account ? shown() : readHeld(storage);
                if (!state.counts) return Object.entries(held).map(([id, at]) => ({ id, unlockedAt: at, unlocks: null }));
                return IDS.map((id) => ({ id, unlockedAt: held[id] || null, unlocks: Number.isFinite(state.counts[id]) ? state.counts[id] : 0 }));
            },
        },
        /** To Dokci's sign-in and back to the Trophies screen. */
        signIn() {
            const url = new URL(href());
            url.searchParams.set(RETURN_PARAM, '1');
            location.assign(`/auth/signin?next=${encodeURIComponent(url.pathname + url.search)}`);
        },
        /** Ends the session; true when it ended. A second press waits for the first. */
        signOut() {
            leaving ??= leave().finally(() => { leaving = null; });
            return leaving;
        },
        /** Back from sign-in: whether to open the Trophies screen, and the error to show; the address is cleaned. */
        takeReturn() {
            const url = new URL(href());
            const back = url.searchParams.has(RETURN_PARAM) || url.searchParams.has('signin_error');
            state.error = url.searchParams.has('signin_error') ? errorWords(url.searchParams.get('signin_error')) : null;
            if (!back) return false;
            url.searchParams.delete(RETURN_PARAM);
            url.searchParams.delete('signin_error');
            history.replaceState(history.state, '', url.pathname + (url.search || '') + url.hash);
            return true;
        },
    };
}
