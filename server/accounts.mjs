// Players' accounts on the game's own server, so trophies earned off Cassette follow a player across browsers and
// devices. Sign-in goes through Dokci (dokci-sign-in.mjs: Google, no client of our own). An account is Google's
// stable account id (`sub`) and nothing else: no email or name is stored; the address shown in the game is kept in
// the player's own browser (the vh_account cookie). Data: SQLite at $DATA_DIR/accounts.sqlite (a Dokci volume).
//
// Routes (handle() answers them, or returns false for the rest):
//   GET  /auth/signin?next=/      to Dokci's sign-in, a random state in __Host-vh_signin
//   GET  /auth/dokci              Dokci's answer: the token checked, a session (__Host-vh_session), back to `next`
//   POST /auth/signout            the session ended
//   GET  /api/trophies            { signIn, signedIn, held: {id: ISO}, counts: {id: n} } (counts for anyone)
//   POST /api/trophies {held}     merges the browser's trophies (the earlier day kept), answers as GET
//
// Off (handle() answers { signIn: false } for /api/trophies and 404 for /auth/*) without SIGN_IN_ORIGIN or DATA_DIR.
// HOSTS (comma-separated, `*.` for any one label, e.g. vh.wellscoped.dev,*.vh.wellscoped.dev) limits the hosts these
// routes answer, so the origin a token is checked against never comes from a Host header we don't serve.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { callbackPath, createDokciSignIn, stateCookie, stateLifetimeSeconds } from './dokci-sign-in.mjs';

export const sessionCookie = '__Host-vh_session';
// the signed-in address, for the game to show; never read by the server. __Host-: no other wellscoped.dev site can set it
export const accountCookie = '__Host-vh_account';
/** Dokci's error codes passed on to the page (which words them); anything else is 'failed'. */
export const justSignedInCookie = '__Host-vh_signed_in';
const ERROR_CODES = new Set(['access_denied', 'browser_mismatch', 'busy', 'unavailable', 'not_hosted']);
const WRITES_A_MINUTE = 30; // an account's trophy writes: a game sends a few a run
const sessionDays = 180;
const maxBody = 16 * 1024;
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const COUNTS_FOR_MS = 60_000; // holder counts: one query a minute at most, whoever asks

/** Whether `host` (no port) is one of the patterns: exact, or `*.` for one label. */
export function hostAllowed(host, patterns) {
    return patterns.some((p) => p === host || (p.startsWith('*.') && host.endsWith(p.slice(1)) && !host.slice(0, -p.length + 1).includes('.')));
}

export function cookies(header) {
    const out = {};
    for (const part of (header || '').split(';')) {
        const at = part.indexOf('=');
        if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
    }
    return out;
}

/** HttpOnly unless `readable` (the address cookie, which the page shows). */
export function cookie(name, value, maxAgeSeconds, readable = false) {
    return `${name}=${value}; Path=/; Max-Age=${maxAgeSeconds}; ${readable ? '' : 'HttpOnly; '}Secure; SameSite=Lax`;
}

/** A same-site path to come back to: never another host, never a scheme. */
export function safeNext(value) {
    return typeof value === 'string' && /^\/(?![/\\])[\x21-\x7e]*$/.test(value) && value.length < 512 ? value : '/';
}

export function openDatabase(file) {
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    db.exec(`
        CREATE TABLE IF NOT EXISTS accounts (sub TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, sub TEXT NOT NULL, used_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS trophies (sub TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (sub, id));
        CREATE INDEX IF NOT EXISTS trophies_id ON trophies (id);`);
    return db;
}

/**
 * Runs fn in one write transaction. IMMEDIATE takes the write lock at the start: in a deployment two servers share
 * the database for a few seconds (Dokci's start-first), and a plain BEGIN that read before the other server wrote
 * could not write at all (SQLITE_BUSY, which busy_timeout doesn't wait out); this one waits its turn instead.
 */
export function inTransaction(db, fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const result = fn();
        db.exec('COMMIT');
        return result;
    } catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
}

/**
 * @param {{SIGN_IN_ORIGIN?: string, SIGN_IN_ALLOW_HTTP?: string, DATA_DIR?: string, TRUST_PROXY?: string,
 *   PUBLIC_SCHEME?: string, HOSTS?: string}} settings
 * @param {string[]} trophyIds the declared trophies (js/cassette/progress.json): nothing else is stored
 * @param {{fetcher?: typeof fetch, now?: () => number}} [o]
 */
export function createAccounts(settings, trophyIds, o = {}) {
    const now = o.now || Date.now;
    const declared = new Set(trophyIds);
    const dokci = createDokciSignIn(settings, o.fetcher);
    let db = null;
    if (dokci && settings.DATA_DIR) {
        if (settings.DATA_DIR !== ':memory:') mkdirSync(settings.DATA_DIR, { recursive: true });
        db = openDatabase(settings.DATA_DIR === ':memory:' ? ':memory:' : join(settings.DATA_DIR, 'accounts.sqlite'));
    }
    const hosts = (settings.HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    // without HOSTS the origin a token is checked against would come from any Host header: off
    const on = !!(dokci && db && hosts.length);
    // the daily prune never takes the process down: the rooms share it
    const prune = () => {
        try { db?.prepare('DELETE FROM sessions WHERE used_at < ?').run(now() - sessionDays * 86_400_000); } catch (e) { console.error(`[accounts] prune: ${e.message}`); }
    };
    prune();
    const pruning = db ? setInterval(prune, 86_400_000) : null;
    pruning?.unref?.();

    const sessions = {
        create(sub) {
            const token = randomBytes(32).toString('base64url');
            db.prepare('INSERT OR IGNORE INTO accounts (sub, created_at) VALUES (?, ?)').run(sub, now());
            db.prepare('INSERT INTO sessions (token_hash, sub, used_at) VALUES (?, ?, ?)').run(sha256(token), sub, now());
            return token;
        },
        /** The account of a live session (its last use moved on), or null. */
        find(token) {
            if (!token) return null;
            const hash = sha256(token);
            const row = db.prepare('SELECT sub, used_at FROM sessions WHERE token_hash = ?').get(hash);
            if (!row) return null;
            if (now() - row.used_at > sessionDays * 86_400_000) {
                db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
                return null;
            }
            if (now() - row.used_at > 3_600_000) db.prepare('UPDATE sessions SET used_at = ? WHERE token_hash = ?').run(now(), hash);
            return row.sub;
        },
        remove(token) {
            if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
        },
    };

    function held(sub) {
        const out = {};
        for (const r of db.prepare('SELECT id, at FROM trophies WHERE sub = ?').all(sub)) out[r.id] = r.at;
        return out;
    }

    const accountId = (sub) => sha256(`vh-account:${sub}`).slice(0, 24);
    let counted = null, countedAt = 0;
    function counts() {
        if (counted && now() - countedAt < COUNTS_FOR_MS) return counted;
        const out = {};
        for (const r of db.prepare('SELECT id, COUNT(*) AS n FROM trophies GROUP BY id').all()) if (declared.has(r.id)) out[r.id] = r.n;
        for (const id of declared) out[id] ??= 0;
        counted = out;
        countedAt = now();
        return out;
    }

    /** An account's writes in the last minute: over WRITES_A_MINUTE, refused (the rooms share this process). */
    const writes = new Map();
    function tooMany(sub) {
        const t = now();
        const recent = (writes.get(sub) || []).filter((at) => t - at < 60_000);
        recent.push(t);
        writes.set(sub, recent);
        if (writes.size > 10_000) writes.clear();
        return recent.length > WRITES_A_MINUTE;
    }

    /** Keeps each declared trophy once, with the earlier day of the two: one transaction. */
    function merge(sub, incoming) {
        const added = [];
        inTransaction(db, () => mergeRows(sub, incoming, added));
        // new holders, counted without a new query (only once they are written)
        if (counted) for (const id of added) counted[id] = (counted[id] || 0) + 1;
    }

    function mergeRows(sub, incoming, added) {
        const put = db.prepare(`INSERT INTO trophies (sub, id, at) VALUES (?, ?, ?)
            ON CONFLICT (sub, id) DO UPDATE SET at = excluded.at WHERE excluded.at < trophies.at`);
        const has = db.prepare('SELECT 1 FROM trophies WHERE sub = ? AND id = ?');
        for (const [id, at] of Object.entries(incoming || {})) {
            if (!declared.has(id) || typeof at !== 'string') continue;
            const t = Date.parse(at);
            if (!Number.isFinite(t)) continue;
            // a day from the future is today: a wrong clock can't claim the earliest day
            if (!has.get(sub, id)) added.push(id);
            put.run(sub, id, new Date(Math.min(t, now())).toISOString());
        }
    }

    function json(res, status, body, headers = {}) {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
        res.end(JSON.stringify(body));
    }

    function redirect(res, status, location, setCookies) {
        res.writeHead(status, { Location: location, 'Cache-Control': 'no-store', ...(setCookies ? { 'Set-Cookie': setCookies } : {}) });
        res.end();
    }

    async function readJson(req) {
        let text = '';
        for await (const chunk of req) {
            text += chunk;
            if (text.length > maxBody) return null;
        }
        try { return JSON.parse(text); } catch { return null; }
    }

    function originOf(req) {
        // a proxy that appends puts its own last (Traefik, in front of this, sets it whole)
        const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',').pop().trim().toLowerCase();
        const proto = settings.TRUST_PROXY === '1' && forwarded === 'https'
            ? 'https' : (settings.PUBLIC_SCHEME || 'http');
        return `${proto}://${req.headers.host}`;
    }

    /** Answers the account routes; false for any other path. */
    async function handle(req, res, path) {
        if (path !== '/api/trophies' && !path.startsWith('/auth/')) return false;
        const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
        if (on && !hostAllowed(host, hosts)) { res.writeHead(421).end(); return true; }
        const origin = originOf(req);
        const url = new URL(req.url, origin);
        const jar = cookies(req.headers.cookie);
        const method = req.method;

        if (path === '/api/trophies') {
            if (!on) return json(res, 200, { signIn: false }), true;
            const sub = sessions.find(jar[sessionCookie]);
            if (method === 'POST') {
                // A write only from the game's own pages (the session cookie is SameSite=Lax; this closes the rest)
                if (req.headers.origin !== origin) return json(res, 403, { error: 'origin' }), true;
                if (!sub) return json(res, 401, { error: 'signed out' }), true;
                const body = await readJson(req);
                if (!body || typeof body.held !== 'object' || Array.isArray(body.held)) return json(res, 400, { error: 'body' }), true;
                if (tooMany(sub)) return json(res, 429, { error: 'slow down' }), true;
                // every write names its account: a page that thinks another is signed in (a tab left from before)
                // writes nothing here
                if (body.account !== accountId(sub)) return json(res, 409, { error: 'another account' }), true;
                merge(sub, body.held);
            } else if (method !== 'GET') return json(res, 405, { error: 'method' }), true;
            // a session in use stays: its cookie starts its 180 days again, as the server's record does
            const renew = sub ? { 'Set-Cookie': cookie(sessionCookie, jar[sessionCookie], sessionDays * 86_400) } : {};
            // `account`: an id for this account that names no one (the page keeps its trophies under it)
            const account = sub ? accountId(sub) : null;
            return json(res, 200, { signIn: true, signedIn: !!sub, account, held: sub ? held(sub) : {}, counts: counts() }, renew), true;
        }

        if (!on) { res.writeHead(404).end(); return true; }
        if (path === '/auth/signin' && method === 'GET') {
            // only from the game's own page (or typed): another site can't sign a visitor in
            const site = req.headers['sec-fetch-site'];
            if (site && site !== 'same-origin' && site !== 'none') { redirect(res, 303, '/'); return true; }
            const { location, state } = dokci.start(origin, safeNext(url.searchParams.get('next')));
            redirect(res, 302, location, cookie(stateCookie, state, stateLifetimeSeconds));
            return true;
        }
        if (path === callbackPath && method === 'GET') {
            const clear = cookie(stateCookie, '', 0);
            const next = safeNext(url.searchParams.get('next'));
            const result = await dokci.finish(origin, url.searchParams, jar[stateCookie]);
            const sep = next.includes('?') ? '&' : '?';
            if (result.error) {
                const code = url.searchParams.get('dokci_sign_in_error');
                redirect(res, 303, `${next}${sep}signin_error=${ERROR_CODES.has(code) ? code : 'failed'}`, clear);
                return true;
            }
            // One more redirect, so the token leaves the address bar and the history
            redirect(res, 303, next, [clear,
                cookie(sessionCookie, sessions.create(result.sub), sessionDays * 86_400),
                cookie(accountCookie, encodeURIComponent(result.email), sessionDays * 86_400, true),
                // for the page: this load is the return from signing in (it adds the browser's trophies), once
                cookie(justSignedInCookie, '1', 600, true)]);
            return true;
        }
        if (path === '/auth/signout' && method === 'POST') {
            if (req.headers.origin !== origin) return json(res, 403, { error: 'origin' }), true;
            // a tab that names another account (left from before) signs no one out
            const body = await readJson(req);
            const sub = sessions.find(jar[sessionCookie]);
            if (sub && (!body || body.account !== accountId(sub))) return json(res, 409, { error: 'another account' }), true;
            sessions.remove(jar[sessionCookie]);
            res.writeHead(204, { 'Cache-Control': 'no-store', 'Set-Cookie': [cookie(sessionCookie, '', 0), cookie(accountCookie, '', 0, true)] });
            res.end();
            return true;
        }
        res.writeHead(404).end();
        return true;
    }

    return { on, handle, close: () => { if (pruning) clearInterval(pruning); if (db) db.close(); } };
}
