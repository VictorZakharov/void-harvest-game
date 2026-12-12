// Players' accounts (server/accounts.mjs) over real HTTP through the relay, with a stand-in Dokci: its keys made
// here, its tokens signed as Dokci signs them. Sign-in, a session, trophies merged with the earlier day kept, the
// counts, sign-out; and canaries: a token for another origin, a reused token, a write from another site.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startRelay } from '../relay.mjs';
import { createAccounts, safeNext, hostAllowed, openDatabase, inTransaction } from '../accounts.mjs';

const DOKCI = 'https://dokci.test';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey; // not Dokci's key
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
const fetcher = async (url) => {
    assert.equal(url, `${DOKCI}/api/v1/app-sign-in/keys`);
    return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** A token as Dokci makes it; `over` changes its claims. */
function token(aud, nonce, over = {}, headOver = {}, key = privateKey) {
    const now = Math.floor(Date.now() / 1000);
    const head = b64({ alg: 'ES256', typ: 'dokci-sign-in+jwt', kid: 'k1', ...headOver });
    const body = b64({ iss: DOKCI, aud, nonce, sub: 'google-123', email: 'player@example.com', email_verified: true,
        idp: 'google', iat: now, exp: now + 120, jti: randomUUID(), ...over });
    const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    return `${head}.${body}.${sig}`;
}

const IDS = ['first-run', 'wave-3', 'kills-100'];
let server, base, accounts;
before(async () => {
    accounts = createAccounts({ SIGN_IN_ORIGIN: DOKCI, DATA_DIR: ':memory:', HOSTS: '127.0.0.1' }, IDS, { fetcher });
    server = await startRelay({ port: 0, accounts });
    base = `http://127.0.0.1:${server.port}`;
});
after(async () => { await server.close(); accounts.close(); });

const jar = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');

/** Signs in through the stand-in Dokci; the session's cookie header. */
async function signIn(over = {}, audience = base, headOver = {}, key = privateKey) {
    const start = await fetch(`${base}/auth/signin?next=/play`, { redirect: 'manual' });
    assert.equal(start.status, 302);
    const to = new URL(start.headers.get('location'));
    assert.equal(to.origin + to.pathname, `${DOKCI}/api/v1/app-sign-in/google`);
    const state = to.searchParams.get('state');
    const back = new URL(to.searchParams.get('return_to'));
    back.searchParams.set('dokci_sign_in', token(audience, state, over, headOver, key));
    back.searchParams.set('state', state);
    const again = () => fetch(`${base}${back.pathname}${back.search}`, { redirect: 'manual', headers: { cookie: jar(start) } });
    const res = await again();
    return { res, cookie: jar(res), again };
}

test('sign in, keep trophies with the earlier day, count them, sign out', async () => {
    const { res, cookie } = await signIn();
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/play', 'back where the player was, without the token');
    assert.match(cookie, /__Host-vh_session=/);
    assert.match(cookie, /__Host-vh_account=player%40example.com/);
    const me = await (await fetch(`${base}/api/trophies`, { headers: { cookie } })).json();
    assert.match(me.account, /^[0-9a-f]{24}$/, 'an id that names no one');
    assert.doesNotMatch(JSON.stringify(me), /google-123|player@/);
    // canary: a write that names another account (a tab left from before) is refused, and changes nothing
    const other = await fetch(`${base}/api/trophies`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' },
        body: JSON.stringify({ account: 'f'.repeat(24), held: { 'kills-100': '2026-12-01T00:00:00.000Z' } }) });
    assert.equal(other.status, 409);
    const same = await fetch(`${base}/api/trophies`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' },
        body: JSON.stringify({ account: me.account, held: {} }) });
    assert.equal(same.status, 200, 'its own account: written');
    assert.match(cookie, /__Host-vh_signed_in=1/, 'the page is told this load is the return from signing in');

    const id = (await (await fetch(`${base}/api/trophies`, { headers: { cookie } })).json()).account;
    const post = (held, c = cookie, origin = base) => fetch(`${base}/api/trophies`, {
        method: 'POST', headers: { cookie: c, origin, 'content-type': 'application/json' }, body: JSON.stringify({ account: id, held }) });
    // canary: a write that names no account is refused
    assert.equal((await fetch(`${base}/api/trophies`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' },
        body: JSON.stringify({ held: { 'wave-3': '2026-12-01T00:00:00.000Z' } }) })).status, 409);
    // canary: another site can't start a sign-in
    const away = await fetch(`${base}/auth/signin?next=/`, { redirect: 'manual', headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(away.status, 303);
    assert.equal(away.headers.get('location'), '/');
    let got = await (await post({ 'wave-3': '2026-12-10T00:00:00.000Z', 'not-a-trophy': '2026-12-01T00:00:00.000Z' })).json();
    assert.deepEqual(got.held, { 'wave-3': '2026-12-10T00:00:00.000Z' }, 'only declared trophies are kept');
    got = await (await post({ 'wave-3': '2026-12-08T00:00:00.000Z', 'kills-100': '2026-12-11T00:00:00.000Z' })).json();
    assert.equal(got.held['wave-3'], '2026-12-08T00:00:00.000Z', 'the earlier day wins');
    got = await (await post({ 'wave-3': '2026-12-12T00:00:00.000Z' })).json();
    assert.equal(got.held['wave-3'], '2026-12-08T00:00:00.000Z', 'a later day changes nothing');
    assert.deepEqual(got.counts, { 'first-run': 0, 'wave-3': 1, 'kills-100': 1 });

    const anon = await (await fetch(`${base}/api/trophies`)).json();
    assert.deepEqual([anon.signIn, anon.signedIn, anon.held], [true, false, {}]);
    assert.equal(anon.counts['wave-3'], 1, 'counts are for anyone');

    // canary: a write from another site is refused, even with the session
    assert.equal((await post({ 'first-run': '2026-12-01T00:00:00.000Z' }, cookie, 'https://evil.test')).status, 403);
    assert.equal((await post({ 'first-run': '2026-12-01T00:00:00.000Z' }, '')).status, 401, 'signed out: no write');
    const seen = await fetch(`${base}/api/trophies`, { headers: { cookie } });
    assert.match(seen.headers.get('set-cookie') || '', /__Host-vh_session=.+Max-Age=15552000/, 'a session in use gets its days again');
    // canary: an account writing without end is held back (the rooms share the process)
    let refused = 0;
    for (let i = 0; i < 35; i++) if ((await post({ 'first-run': `2026-11-${String(28 - (i % 20)).padStart(2, '0')}T00:00:00.000Z` })).status === 429) refused++;
    assert.ok(refused > 0, 'over the minute\'s writes: 429');

    const wrong = await fetch(`${base}/auth/signout`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ account: 'f'.repeat(24) }) });
    assert.equal(wrong.status, 409, 'canary: a tab naming another account signs no one out');
    assert.equal((await fetch(`${base}/auth/signout`, { method: 'POST', headers: { cookie, origin: base } })).status, 409, 'nor one naming none');
    const out = await fetch(`${base}/auth/signout`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ account: id }) });
    assert.equal(out.status, 204);
    const after = await (await fetch(`${base}/api/trophies`, { headers: { cookie } })).json();
    assert.equal(after.signedIn, false, 'the session is gone on the server, not only its cookie');
});

test('canaries: a token for another origin, a stale one, or a wrong state signs no one in', async () => {
    const old = Math.floor(Date.now() / 1000) - 3600;
    for (const [what, over, aud, head, key] of [['another origin', {}, 'https://vh.wellscoped.dev'], ['expired', { exp: 1 }],
        ['issued an hour ago', { iat: old }], ['wrong state', { nonce: 'not-the-state' }],
        ['unverified email', { email_verified: false }], ['another issuer', { iss: 'https://evil.test' }],
        ['another sign-in provider', { idp: 'github' }], ['signed by another key', {}, undefined, {}, stranger],
        ['an unknown key id', {}, undefined, { kid: 'k2' }], ['another algorithm', {}, undefined, { alg: 'HS256' }],
        ['another token type', {}, undefined, { typ: 'JWT' }]]) {
        const { res, cookie } = await signIn(over, aud ?? base, head, key);
        assert.equal(res.status, 303, what);
        assert.match(res.headers.get('location'), /signin_error=/, what);
        assert.doesNotMatch(cookie, /vh_session/, what);
    }
});

test("Dokci's error comes back as its code, anything else as failed", async () => {
    const start = await fetch(`${base}/auth/signin?next=/play`, { redirect: 'manual' });
    const to = new URL(start.headers.get('location'));
    const back = new URL(to.searchParams.get('return_to'));
    for (const [sent, shown] of [['access_denied', 'access_denied'], ['<b>made up</b>', 'failed']]) {
        back.searchParams.set('dokci_sign_in_error', sent);
        back.searchParams.set('state', to.searchParams.get('state'));
        const res = await fetch(`${base}${back.pathname}${back.search}`, { redirect: 'manual', headers: { cookie: jar(start) } });
        assert.equal(res.headers.get('location'), `/play?signin_error=${shown}`);
    }
});

test('behind the proxy: its https, the last in a list (what our proxy added)', async () => {
    const a = createAccounts({ SIGN_IN_ORIGIN: DOKCI, DATA_DIR: ':memory:', TRUST_PROXY: '1', HOSTS: 'game.test' }, IDS, { fetcher });
    const s = await startRelay({ port: 0, accounts: a });
    try {
        for (const [proto, scheme] of [['https', 'https'], ['http, https', 'https'], ['https, http', 'http'], [undefined, 'http'], ['http', 'http']]) {
            const res = await new Promise((done) => request({ port: s.port, path: '/auth/signin', headers: { host: 'game.test', ...(proto ? { 'x-forwarded-proto': proto } : {}) } }, done).end());
            res.resume();
            const back = new URL(new URL(res.headers.location).searchParams.get('return_to'));
            assert.equal(back.origin, `${scheme}://game.test`, String(proto));
        }
    } finally { await s.close(); a.close(); }
});

test('canary: a good token with no state cookie, or another browser\'s, signs no one in', async () => {
    const start = await fetch(`${base}/auth/signin?next=/`, { redirect: 'manual' });
    const to = new URL(start.headers.get('location'));
    const state = to.searchParams.get('state');
    const back = new URL(to.searchParams.get('return_to'));
    back.searchParams.set('state', state);
    for (const c of ['', '__Host-vh_signin=someone-elses-state-0123456789']) {
        back.searchParams.set('dokci_sign_in', token(base, state));
        const res = await fetch(`${base}${back.pathname}${back.search}`, { redirect: 'manual', headers: { cookie: c } });
        assert.match(res.headers.get('location'), /signin_error=failed/, c || 'no cookie');
        assert.doesNotMatch(jar(res), /vh_session/);
    }
});

test('a token that is not JSON, or JSON null, is refused, not thrown', async () => {
    const { res } = await signIn({}, base, {});
    assert.equal(res.status, 303);
    const start = await fetch(`${base}/auth/signin?next=/`, { redirect: 'manual' });
    const to = new URL(start.headers.get('location'));
    const back = new URL(to.searchParams.get('return_to'));
    back.searchParams.set('state', to.searchParams.get('state'));
    // a state of other characters but the same length (é is two bytes): refused, not a 500
    const odd = await fetch(`${base}${back.pathname}${back.search.replace(/state=[^&]+/, 'state=' + encodeURIComponent('é'.repeat(to.searchParams.get('state').length)))}`, { redirect: 'manual', headers: { cookie: jar(start) } });
    assert.equal(odd.status, 303);
    for (const bad of [`${b64(null)}.${b64(null)}.x`, 'a.b.c', 'nonsense']) {
        back.searchParams.set('dokci_sign_in', bad);
        const r = await fetch(`${base}${back.pathname}${back.search}`, { redirect: 'manual', headers: { cookie: jar(start) } });
        assert.match(r.headers.get('location'), /signin_error=failed/, bad);
    }
});

test('canary: a token works once', async () => {
    const { res, again } = await signIn();
    assert.match(jar(res), /vh_session/);
    const replay = await again();
    assert.match(replay.headers.get('location'), /signin_error=/);
    assert.doesNotMatch(jar(replay), /vh_session/);
});

/** GET with a Host header of our choosing (fetch won't send one); resolves to { status, body }. */
const get = (port, path, host, headers = {}) => new Promise((done, fail) => {
    request({ port, path, headers: { host, ...headers } }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => done({ status: res.statusCode, body, cookies: res.headers['set-cookie'] || [] }));
    }).on('error', fail).end();
});

test('only the listed hosts answer, and holder counts are kept a minute', async () => {
    assert.ok(hostAllowed('vh.wellscoped.dev', ['vh.wellscoped.dev', '*.vh.wellscoped.dev']));
    assert.ok(hostAllowed('pr-78.vh.wellscoped.dev', ['vh.wellscoped.dev', '*.vh.wellscoped.dev']));
    for (const bad of ['evil.test', 'a.b.vh.wellscoped.dev', 'evilvh.wellscoped.dev']) assert.ok(!hostAllowed(bad, ['*.vh.wellscoped.dev']), bad);
    let t = Date.now();
    const dir = mkdtempSync(join(tmpdir(), 'vh-accounts-'));
    const a = createAccounts({ SIGN_IN_ORIGIN: DOKCI, DATA_DIR: dir, HOSTS: 'game.test' }, IDS, { fetcher, now: () => t });
    const s = await startRelay({ port: 0, accounts: a });
    const counts = async () => JSON.parse((await get(s.port, '/api/trophies', 'game.test')).body).counts['wave-3'];
    try {
        assert.equal((await get(s.port, '/api/trophies', 'evil.test')).status, 421, 'canary: a host not listed');
        assert.equal((await get(s.port, '/auth/signin', 'evil.test')).status, 421, 'no sign-in for a host not listed');
        assert.equal(await counts(), 0);
        // another player's trophy, written straight into the table: the minute's counts don't query again
        const db = new DatabaseSync(join(dir, 'accounts.sqlite'));
        db.prepare("INSERT INTO trophies (sub, id, at) VALUES ('other', 'wave-3', '2026-12-01T00:00:00.000Z')").run();
        db.close();
        assert.equal(await counts(), 0, 'within the minute: the kept counts');
        t += 61_000;
        assert.equal(await counts(), 1, 'a minute on: counted again');
    } finally { await s.close(); a.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('off without Dokci or a data folder: the game is told, and /auth answers nothing', async () => {
    // a database and Dokci but no HOSTS: off too (the token's origin would come from any Host header)
    const noHosts = createAccounts({ SIGN_IN_ORIGIN: DOKCI, DATA_DIR: ':memory:' }, IDS, { fetcher });
    assert.equal(noHosts.on, false);
    noHosts.close();
    const off = createAccounts({}, IDS);
    const s = await startRelay({ port: 0, accounts: off });
    try {
        const b = `http://127.0.0.1:${s.port}`;
        assert.deepEqual(await (await fetch(`${b}/api/trophies`)).json(), { signIn: false });
        assert.equal((await fetch(`${b}/auth/signin`, { redirect: 'manual' })).status, 404);
    } finally { await s.close(); }
});

test('the way back stays on this site', () => {
    assert.equal(safeNext('/play?x=1'), '/play?x=1');
    assert.equal(safeNext('/игра'), '/', 'only what an HTTP header can carry');
    for (const bad of ['//evil.test', 'https://evil.test', '/\\evil.test', 'javascript:alert(1)', '', null]) assert.equal(safeNext(bad), '/', String(bad));
});

test('two servers on one database (a start-first deployment): a write that read first still writes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vh-two-'));
    const file = join(dir, 'accounts.sqlite');
    const a = openDatabase(file), b = openDatabase(file);
    b.exec('PRAGMA busy_timeout = 50'); // the other server, here unable to wait for a in one thread
    const read = (db) => db.prepare('SELECT COUNT(*) AS n FROM trophies').get().n;
    const add = (db, sub) => db.prepare("INSERT INTO trophies (sub, id, at) VALUES (?, 'wave-3', '2026-12-12')").run(sub);
    try {
        // canary: a plain BEGIN reads, the other server writes, and this one can no longer write
        a.exec('BEGIN');
        read(a);
        add(b, 'other-1');
        assert.throws(() => add(a, 'mine-1'), /locked|busy/i, 'canary: a deferred transaction loses its write');
        a.exec('ROLLBACK');
        // the server's own: the lock is taken first, so the other server waits its turn and this write lands
        inTransaction(a, () => {
            read(a);
            assert.throws(() => add(b, 'other-2'), /locked|busy/i, 'the other server waits');
            add(a, 'mine-2');
        });
        add(b, 'other-2'); // its turn
        assert.equal(read(a), 3);
    } finally { a.close(); b.close(); rmSync(dir, { recursive: true, force: true }); }
});
