// End-to-end online co-op over the game's own server (server/relay.mjs),
// as Dokci deploys it: the online production build (`--env online`)
// served by the relay, real games in iframes of one headless Edge page,
// each with its own WebSocket to the relay. The same harness as
// coop.e2e.mjs (harness.browser.js) steps the games on one fake clock;
// the sockets are real, on localhost.
//
//   npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';
import { startRelay } from '../../server/relay.mjs';
import { Relay } from '../../server/rooms.mjs';
import { encodeFrame } from '../../js/net/relayFrame.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.E2E_RELAY_PORT || 3124);
const BASE = `http://localhost:${PORT}`;
/** a WebSocket frame's own header, server to client (client frames add a 4-byte mask) */
const WS_HEADER = 4;

let server;
let browser;
let page;

// Every frame through the relay, counted by who sent it and who got it
const wire = { up: new Map(), down: new Map() };
const count = (map, id, n) => map.set(id, (map.get(id) || 0) + n);
const receive = Relay.prototype.receive;
Relay.prototype.receive = function (client, head, payload) {
    count(wire.up, client.id, encodeFrame(head, payload).length + WS_HEADER + 4);
    return receive.call(this, client, head, payload);
};
const connect = Relay.prototype.connect;
Relay.prototype.connect = function (send) {
    let client = null;
    client = connect.call(this, (bytes) => {
        if (client) count(wire.down, client.id, bytes.length + WS_HEADER);
        send(bytes);
    });
    return client;
};

before(async () => {
    const cli = join(ROOT, 'node_modules', 'webpack-cli', 'bin', 'cli.js');
    execFileSync(process.execPath, [cli, '--mode', 'production', '--env', 'online'], { cwd: ROOT, stdio: 'pipe' });
    server = await startRelay({ port: PORT, publicDir: join(ROOT, 'dist-online') });
    browser = await chromium.launch({ channel: process.env.E2E_BROWSER || 'msedge', headless: true, args: ['--mute-audio'] });
    page = await browser.newPage({ viewport: { width: 1300, height: 820 } });
    page.setDefaultTimeout(180000);
    await page.goto(`${BASE}/health`); // a page on the game's origin (H.open clears it)
    await page.addScriptTag({ path: join(ROOT, 'tests', 'e2e', 'harness.browser.js') });
}, { timeout: 300000 });

after(async () => {
    try {
        if (browser) await Promise.race([browser.close(), new Promise(r => setTimeout(r, 10000))]);
    } finally {
        if (server) await server.close();
        setTimeout(() => process.exit(process.exitCode || 0), 15000).unref();
    }
});

const run = (fn, arg) => page.evaluate(fn, arg);

async function party(names) {
    await run(async (n) => { await H.open(n); await H.lobby(); await H.start(); }, names);
}

async function noErrors() {
    assert.deepEqual(await run(() => H.errors), [], 'no errors in any game');
}

const T = { timeout: 300000 };

test('relay: four games meet by code through the server and start the same run', T, async () => {
    await party(['Host', 'Ann', 'Bo', 'Cy']);
    const r = await run(() => ({
        rooms: H.W.map(w => w.game.net.rooms.constructor.name),
        relayed: H.W.map(w => w.game.net.rooms.connected),
        states: H.W.map(w => w.game.state),
        mine: H.W.map(w => w.game.player.netName),
        spots: H.players().map(list => list.map(p => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ')),
        hosts: H.W.map(w => w.game.net.isHost)
    }));
    assert.deepEqual(r.relayed, [true, true, true, true], 'every game is on the relay');
    assert.deepEqual(r.states, ['playing', 'playing', 'playing', 'playing']);
    assert.deepEqual(r.mine, ['Host', 'Ann', 'Bo', 'Cy']);
    assert.equal(new Set(r.spots).size, 1, 'everyone agrees where everyone stands');
    assert.deepEqual(r.hosts, [true, false, false, false]);
    assert.equal(server.relay.stats().players, 4);
    await noErrors();
});

test('relay: players walk and everyone sees them arrive', T, async () => {
    await party(['Host', 'Ann', 'Bo']);
    const r = await run(async () => {
        H.godMode();
        const press = (w, key, down) => w.dispatchEvent(new w.KeyboardEvent(down ? 'keydown' : 'keyup', { key, code: `Key${key.toUpperCase()}` }));
        const start = H.players()[0].map(p => [p.x, p.y]);
        press(H.W[0], 'a', true);
        press(H.W[1], 'd', true);
        await H.step(120);
        press(H.W[0], 'a', false);
        press(H.W[1], 'd', false);
        await H.step(60);
        const truth = [H.W[0].game.players[0], H.W[1].game.player, H.W[2].game.player];
        const seen = H.players().map(list => list.map((p, seat) => Math.hypot(p.x - truth[seat].x, p.y - truth[seat].y)));
        return {
            moved: truth.map((p, i) => Math.hypot(p.x - start[i][0], p.y - start[i][1])),
            worstSeen: Math.max(...seen.flat())
        };
    });
    assert.ok(r.moved[0] > 100, `host walked (${r.moved[0]})`);
    assert.ok(r.moved[1] > 100, `Ann walked (${r.moved[1]})`);
    assert.ok(r.moved[2] < 1, 'Bo stood still');
    assert.ok(r.worstSeen < 2, `everyone sees everyone where they are (worst ${r.worstSeen.toFixed(2)})`);
    await noErrors();
});

test('relay: on the wire, headers and all, under 10 KB/s from the host and 4 KB/s from each peer', T, async () => {
    await party(['Host', 'Ann', 'Bo', 'Cy']);
    const ids = await run(() => H.W.map(w => w.game.net.room.self.id));
    await run(async () => {
        H.godMode();
        H.spawnEnemies(400);
        H.W.forEach(w => { w.game.input.mouseDown = true; });
        await H.step(60);
    });
    wire.up.clear();
    wire.down.clear();
    const FRAMES = 600; // 10 s of game time
    await run(async (n) => {
        for (let i = 0; i < n; i++) {
            // Peers keep walking, so they keep reporting
            H.W.slice(1).forEach((w, k) => {
                const p = w.game.player;
                p.x += Math.cos(i / 30 + k) * 2;
                p.y += Math.sin(i / 30 + k) * 2;
            });
            await H.step(1);
        }
    }, FRAMES);
    const secs = FRAMES / 60;
    const up = ids.map(id => (wire.up.get(id) || 0) / secs);
    const down = ids.map(id => (wire.down.get(id) || 0) / secs);
    console.log(`  relay wire, B/s: up ${up.map(Math.round).join(' / ')}, down ${down.map(Math.round).join(' / ')}`);
    assert.ok(up[0] > 1000, `the host does send its world (${Math.round(up[0])} B/s)`);
    assert.ok(up[0] < 10000, `host sends under 10 KB/s (${Math.round(up[0])} B/s)`);
    for (let i = 1; i < 4; i++) {
        assert.ok(up[i] > 300 && up[i] < 4000, `peer ${i} sends ${Math.round(up[i])} B/s`);
        assert.ok(down[i] < 12000, `peer ${i} receives under 12 KB/s (${Math.round(down[i])} B/s)`);
    }
    await noErrors();
});

test('relay: when the host\'s connection drops, the run ends for everyone, saying why', T, async () => {
    await party(['Host', 'Ann', 'Bo']);
    const r = await run(async () => {
        H.W[0].game.net.rooms.ws.close(); // the host's network goes
        const peers = H.W.slice(1);
        H.W = peers;
        await H.stepUntil(() => peers.every(w => w.game.state === 'gameover'), 'game over for the peers', 600);
        return { reason: peers.map(w => H.text(w, '#gameover-modal .go-subtitle')) };
    });
    assert.deepEqual(r.reason, ['The host left the room', 'The host left the room']);
});
