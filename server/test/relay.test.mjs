// The online server (server/relay.mjs) over real sockets, with the game's
// own rooms client (js/net/RelayRooms.js) as each player: rooms made,
// joined and left as the game does it, and the page served.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRelay, originAllowed } from '../relay.mjs';
import { RelayRooms, healthUrl } from '../../js/net/RelayRooms.js';

const ORIGIN = 'http://game.test';
let server;
let site;
let url;
const made = [];

/** Node's WebSocket, sending a page's Origin as a browser would. */
const PageSocket = (origin) => class extends WebSocket {
    constructor(u) { super(u, { headers: { origin } }); }
};

/** A player's rooms client, as one game holds it. */
function player(name, origin = ORIGIN) {
    const rooms = new RelayRooms({ search: `?name=${name}`, url, WebSocket: PageSocket(origin) });
    made.push(rooms);
    return rooms;
}

const until = async (cond, what, ms = 3000) => {
    const t0 = Date.now();
    while (!cond()) {
        if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
        await new Promise(r => setTimeout(r, 10));
    }
};

before(async () => {
    site = mkdtempSync(join(tmpdir(), 'vh-relay-'));
    writeFileSync(join(site, 'index.html'), '<!doctype html><title>game</title>');
    writeFileSync(join(site, 'game.0123abcd.js'), 'console.log(1)');
    mkdirSync(join(site, 'sub'));
    writeFileSync(join(site, 'sub', 'index.html'), 'sub');
    server = await startRelay({ port: 0, publicDir: site, origins: [ORIGIN, 'https://pr-*.vh.example'] });
    url = `ws://127.0.0.1:${server.port}/rooms`;
});

after(async () => {
    made.forEach(r => r.close());
    await server.close();
    rmSync(site, { recursive: true, force: true });
});

test('four games fill a room by its code; messages and bytes go where they are sent', async () => {
    const host = player('Host');
    const room = await host.create({ maxPlayers: 4 });
    assert.match(room.code, /^[A-Z]{5}$/);
    const guests = [];
    for (const name of ['Ann', 'Bo', 'Cy']) guests.push(await player(name).join(room.code));
    await until(() => guests.every(g => g.players.length === 4) && room.players.length === 4, 'rosters of four');
    assert.deepEqual(room.players.map(p => p.seat), [0, 1, 2, 3]);
    assert.deepEqual(guests.map(g => g.me), [1, 2, 3]);
    assert.deepEqual(guests[1].players.map(p => p.username), ['Host', 'Ann', 'Bo', 'Cy']);
    assert.equal(guests[0].hostPlayer.id, room.self.id);

    const got = guests.map(() => []);
    guests.forEach((g, i) => g.on('message', (data, from) => got[i].push({ data, from: from.id })));
    const hostGot = [];
    room.on('message', (data, from) => hostGot.push({ data, from: from.id }));
    // A snapshot's bytes from the host to everyone
    room.send(new Uint8Array([1, 2, 3, 254]));
    // A guest's state to the host alone
    guests[1].send({ t: 'st', x: 5 }, { to: 'host' });
    // A reply to one guest
    room.send({ t: 'pong' }, { to: guests[2].self.id });
    await until(() => got.every(g => g.length >= 1) && hostGot.length === 1 && got[2].length === 2, 'messages');
    for (const g of got) {
        assert.ok(g[0].data instanceof ArrayBuffer, 'bytes arrive as an ArrayBuffer');
        assert.deepEqual([...new Uint8Array(g[0].data)], [1, 2, 3, 254]);
        assert.equal(g[0].from, room.self.id);
    }
    assert.deepEqual(hostGot[0], { data: { t: 'st', x: 5 }, from: guests[1].self.id });
    assert.deepEqual(got[2][1].data, { t: 'pong' });
    await new Promise(r => setTimeout(r, 50));
    assert.equal(got[0].length, 1, 'the others never saw the guest\'s state or the reply');
    assert.equal(got[1].length, 1);

    // A fifth is refused by the host's game
    await assert.rejects(player('Dee').join(room.code), { code: 'full' });
    // ...and an unknown code by the relay, at once
    const t0 = Date.now();
    await assert.rejects(player('Eve').join('QQQQQ'), { code: 'not_found' });
    assert.ok(Date.now() - t0 < 1000, 'without waiting out a timeout');
});

test('a guest that drops leaves the room; a host that drops ends it', async () => {
    const hostRooms = player('Host');
    const room = await hostRooms.create({});
    const annRooms = player('Ann');
    const ann = await annRooms.join(room.code);
    const bo = await player('Bo').join(room.code);
    await until(() => room.players.length === 3 && bo.players.length === 3, 'three seated');
    const left = [];
    room.on('leave', p => left.push(p.username));
    annRooms.ws.close(); // Ann's network drops: no goodbye
    await until(() => left.length === 1, 'the host to see Ann go');
    assert.deepEqual(left, ['Ann']);
    await until(() => bo.players.length === 2, 'the roster without her');
    assert.equal(ann.players.length, 3, '(her own game still lists the room)');

    let closed = null;
    bo.on('close', (reason) => { closed = reason; });
    hostRooms.ws.close();
    await until(() => closed, 'the room to end for Bo');
    assert.equal(closed, 'lost');
    await until(() => !server.relay.rooms.has(room.code), 'the relay to forget it');
});

test('quick match puts two players together; a locked room is passed over', async () => {
    const a = await player('A').quickMatch({ maxPlayers: 4 });
    const b = await player('B').quickMatch({ maxPlayers: 4 });
    assert.equal(b.code, a.code, 'the second joins the first');
    await until(() => a.players.length === 2, 'both seated');
    a.lock();
    await until(() => b.info.locked, 'the lock to reach B');
    const c = await player('C').quickMatch({ maxPlayers: 4 });
    assert.notEqual(c.code, a.code, 'a playing room is not joined');
    assert.equal(c.isHost, true);
});

test('only pages of the game may open rooms', async () => {
    assert.equal(originAllowed('https://pr-12.vh.example', 'x', ['https://pr-*.vh.example']), true);
    assert.equal(originAllowed('https://pr-12.evil.example', 'x', ['https://pr-*.vh.example']), false);
    assert.equal(originAllowed('https://a.b.vh.example', 'x', ['https://*.vh.example']), false, 'one label only');
    assert.equal(originAllowed('https://vh.example', 'vh.example', []), true, 'its own host');
    assert.equal(originAllowed(undefined, 'vh.example', []), false);
    await assert.rejects(player('Mallory', 'https://evil.example').create({}), { code: 'unavailable' });
    // Canary: the same client from the game's page gets in
    const ok = await player('Pat').create({});
    assert.match(ok.code, /^[A-Z]{5}$/);
});

test('the server serves the game, its health, and nothing outside it', async () => {
    const base = `http://127.0.0.1:${server.port}`;
    const index = await fetch(`${base}/`);
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type'), /text\/html/);
    assert.equal(index.headers.get('cache-control'), 'no-cache');
    const js = await fetch(`${base}/game.0123abcd.js`);
    assert.match(js.headers.get('cache-control'), /immutable/);
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.equal(await (await fetch(`${base}/sub/`)).text(), 'sub');
    assert.equal((await fetch(`${base}/nope.js`)).status, 404);
    assert.equal((await fetch(`${base}/..%2f..%2fpackage.json`)).status, 404);
    assert.equal((await fetch(`${base}/%2e%2e/%2e%2e/package.json`)).status, 404);
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(typeof health.rooms, 'number');
    assert.equal(health.dropped, 0);
    // A malformed address is refused, and the server lives on
    assert.equal((await fetch(`${base}/%E0%A4%A`)).status, 400);
    assert.equal((await fetch(`${base}/health`)).status, 200);
});

test('the Netlify site and its deploy previews are the origins Dokci lists, and nothing like them', () => {
    const compose = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'compose.yaml'), 'utf8');
    const listed = compose.match(/ORIGINS:\s*"([^"]+)"/);
    assert.ok(listed, 'compose.yaml sets ORIGINS');
    const origins = listed[1].split(',');
    assert.equal(originAllowed('https://vhgame.netlify.app', 'vh.wellscoped.dev', origins), true);
    assert.equal(originAllowed('https://deploy-preview-21--vhgame.netlify.app', 'vh.wellscoped.dev', origins), true);
    assert.equal(originAllowed('https://evil.netlify.app', 'vh.wellscoped.dev', origins), false);
    assert.equal(originAllowed('https://vhgame.netlify.app.evil.example', 'vh.wellscoped.dev', origins), false);
    assert.equal(originAllowed('http://vhgame.netlify.app', 'vh.wellscoped.dev', origins), false, 'https only');
});

test('healthUrl is the relay\'s /health over http(s)', () => {
    assert.equal(healthUrl('wss://vh.wellscoped.dev/rooms'), 'https://vh.wellscoped.dev/health');
    assert.equal(healthUrl('wss://pr-21.vh.wellscoped.dev/rooms'), 'https://pr-21.vh.wellscoped.dev/health');
    assert.equal(healthUrl('ws://localhost:8787/rooms?x=1'), 'http://localhost:8787/health');
    assert.equal(healthUrl('not a url'), null);
});

/** fetch as a browser page at `origin` does it: the answer is unreadable without CORS for that origin */
const pageFetch = (origin) => async (url, opts = {}) => {
    const res = await fetch(url, { ...opts, headers: { origin } });
    if (res.headers.get('access-control-allow-origin') !== origin) throw new TypeError('Failed to fetch (CORS)');
    return res;
};

test('the Online button\'s probe: up for a listed page, down for others and for a stopped relay', async () => {
    const base = `http://127.0.0.1:${server.port}`;
    const cors = await fetch(`${base}/health`, { headers: { origin: ORIGIN } });
    assert.equal(cors.headers.get('access-control-allow-origin'), ORIGIN);
    const other = await fetch(`${base}/health`, { headers: { origin: 'https://evil.example' } });
    assert.equal(other.headers.get('access-control-allow-origin'), null, 'no CORS for a page the rooms refuse');

    const probe = (origin, u = url) => new RelayRooms({ search: '', url: u, WebSocket: PageSocket(origin), fetch: pageFetch(origin) }).probe();
    assert.equal(await probe(ORIGIN), true);
    assert.equal(await probe('https://evil.example'), false);

    const gone = await startRelay({ port: 0, origins: [ORIGIN] });
    const goneUrl = `ws://127.0.0.1:${gone.port}/rooms`;
    assert.equal(await probe(ORIGIN, goneUrl), true, 'canary: up while running');
    await gone.close();
    assert.equal(await probe(ORIGIN, goneUrl), false, 'down once stopped');
});

test('a connection over the frame rate has the excess dropped and counted; the others are untouched', async () => {
    const tight = await startRelay({ port: 0, origins: [ORIGIN], rate: 20, burst: 20 });
    try {
        const u = `ws://127.0.0.1:${tight.port}/rooms`;
        const mk = (name) => {
            const r = new RelayRooms({ search: `?name=${name}`, url: u, WebSocket: PageSocket(ORIGIN) });
            made.push(r);
            return r;
        };
        const room = await mk('Host').create({});
        const guest = await mk('Ann').join(room.code);
        await until(() => room.players.length === 2, 'seated');
        const got = [];
        guest.on('message', (d) => got.push(d.n));
        // 100 frames at once: the burst gets through, the rest is dropped
        for (let n = 0; n < 100; n++) room.send({ n });
        await until(() => tight.dropped > 0 && got.length >= 15, 'the burst to arrive and the rest to be dropped');
        await new Promise(r => setTimeout(r, 100));
        assert.ok(got.length < 40, `${got.length} of 100 got through`);
        assert.equal(got.length + tight.dropped, 100, 'every frame either relayed or counted');
        // Ann's own messages still flow
        const back = [];
        room.on('message', (d) => back.push(d));
        guest.send({ hi: 1 }, { to: 'host' });
        await until(() => back.length === 1, 'the guest still heard');
    } finally {
        await tight.close();
    }
});
