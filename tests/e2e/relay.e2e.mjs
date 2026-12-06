// End-to-end online co-op over the game's own server (server/relay.mjs),
// as Dokci deploys it: the site's production build (`npm run build`)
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
const wire = { up: new Map(), down: new Map(), frames: new Map() };
const count = (map, id, n) => map.set(id, (map.get(id) || 0) + n);
const receive = Relay.prototype.receive;
Relay.prototype.receive = function (client, head, payload) {
    count(wire.up, client.id, encodeFrame(head, payload).length + WS_HEADER + 4);
    count(wire.frames, client.id, 1);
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
    execFileSync(process.execPath, [cli, '--mode', 'production'], { cwd: ROOT, stdio: 'pipe' });
    server = await startRelay({ port: PORT, publicDir: join(ROOT, 'dist') });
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
    wire.frames.clear();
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
    const frames = ids.map(id => (wire.frames.get(id) || 0) / secs);
    console.log(`  relay wire, B/s: up ${up.map(Math.round).join(' / ')}, down ${down.map(Math.round).join(' / ')}; frames/s up ${frames.map(Math.round).join(' / ')}`);
    // The relay drops a connection's frames over 120 a second: every game stays well under half of it
    frames.forEach((f, i) => assert.ok(f < 60, `game ${i} sends ${Math.round(f)} frames a second`));
    assert.equal(server.dropped, 0, 'the relay dropped nothing');
    assert.ok(up[0] > 1000, `the host does send its world (${Math.round(up[0])} B/s)`);
    assert.ok(up[0] < 10000, `host sends under 10 KB/s (${Math.round(up[0])} B/s)`);
    for (let i = 1; i < 4; i++) {
        assert.ok(up[i] > 300 && up[i] < 4000, `peer ${i} sends ${Math.round(up[i])} B/s`);
        assert.ok(down[i] < 12000, `peer ${i} receives under 12 KB/s (${Math.round(down[i])} B/s)`);
    }
    await noErrors();
});

test('relay at 200±60 ms: guests join from the invite link, walk, and play a level-up round to the same builds', T, async () => {
    const q = 'ping=200&jitter=60';
    const r = await run(async (q) => {
        await H.open(['Host'], q);
        const host = H.W[0];
        host.game.ui.online.open();
        await host.game.ui.online.act('create');
        const code = await H.wait(() => host.game.ui.online.session && host.game.ui.online.session.room && host.game.ui.online.session.room.code, 'room code');
        // Ann and Bo open the invite link (it carries ?room=): straight into the lobby
        for (const name of ['Ann', 'Bo']) {
            const f = document.createElement('iframe');
            f.src = `/?name=${name}&room=${code}&${q}`;
            f.style.cssText = 'width:640px;height:400px;border:0;';
            document.body.appendChild(f);
            H.frames.push(f);
        }
        await H.wait(() => H.frames.every(f => {
            const g = f.contentWindow.game;
            return g && g.ui && g.ui.online && g.ui.online.session && g.ui.online.session.lobbyPlayers.length === 3;
        }), 'the invited players in the lobby', 90000);
        H.W = H.frames.map(f => f.contentWindow);
        H.W.slice(1).forEach((w, i) => {
            const name = ['Ann', 'Bo'][i];
            w.addEventListener('error', (e) => H.errors.push(`[${name}] ${e.message}`));
            w.addEventListener('unhandledrejection', (e) => H.errors.push(`[${name}] ${e.reason}`));
            w.game.rendering.render = () => {};
        });
        // Every lobby lists all three, in whichever order they got in (the roster is drawn a moment after the session counts them)
        const rosters = await H.wait(() => {
            const all = H.W.map(w => H.text(w, '#online-roster') || '');
            return all.every(t => ['Host', 'Ann', 'Bo'].every(name => t.includes(name))) ? all : null;
        }, 'every lobby to list Host, Ann and Bo', 20000).catch(() => H.W.map(w => H.text(w, '#online-roster')));
        // Chat over the relay: Ann says hi; Bo's game, modified, floods 10 lines (the relay passes 5)
        const chatLog = (w) => [...w.document.querySelectorAll('#chat .chat-line')].map(l => l.textContent.replace(/\s+/g, ' ').trim());
        const annSaid = H.W[1].game.ui.online.session.say('hi over the relay');
        const boRoom = H.W[2].game.ui.online.session.room;
        for (let i = 0; i < 10; i++) boRoom.send({ t: 'chat', text: `flood ${i}` });
        await H.wait(() => [0, 2].every(i => chatLog(H.W[i]).includes('Ann: hi over the relay')), 'Ann\'s line over the relay', 20000);
        await H.wait(() => chatLog(H.W[0]).includes('Bo: flood 4'), 'Bo\'s lines over the relay', 20000);
        await new Promise(res => setTimeout(res, 800));
        const chat = { annSaid, flood: [0, 1].map(i => chatLog(H.W[i]).filter(l => l.startsWith('Bo: flood')).length) };
        // The guests press Ready; then the host can start
        H.W.slice(1).forEach(w => w.document.getElementById('online-ready-btn').click());
        await H.wait(() => host.game.ui.online.session.canStart(), 'host able to start');
        await H.start();
        H.godMode();

        // Ann walks; everyone sees her arrive
        const ann = H.W[1];
        const press = (down) => ann.dispatchEvent(new ann.KeyboardEvent(down ? 'keydown' : 'keyup', { key: 'd', code: 'KeyD' }));
        const x0 = ann.game.player.x;
        press(true);
        await H.step(90);
        press(false);
        await H.step(60);
        const truth = ann.game.player;
        const seen = H.W.map(w => {
            const copy = w.game.players.find(p => p.netSeat === truth.netSeat);
            return Math.hypot(copy.x - truth.x, copy.y - truth.y);
        });

        // A level-up round: everyone levels, everyone picks
        const hg = host.game;
        hg.players.forEach(p => { if (p.addXP(p.xpToLevel)) hg.net.levelUp.hostOnLevelUp(p); });
        await H.stepUntil(() => H.W.every(w => w.document.querySelectorAll('.skill-option').length >= 3), 'cards everywhere', 900);
        const paused = H.W.map(w => w.game.state);
        H.W.forEach((w, i) => w.document.querySelectorAll('.skill-option')[i].click());
        await H.stepUntil(() => H.W.every(w => w.game.state === 'playing'), 'play to resume', 900);
        await H.step(150);
        const builds = H.W.map(w => JSON.stringify([...w.game.players].sort((a, b) => a.netSeat - b.netSeat).map(p => p.skills)));
        return { code, rosters, chat, walked: truth.x - x0, seen, paused, builds, relayed: H.W.map(w => w.game.net.rooms.connected) };
    }, q);
    assert.deepEqual(r.relayed, [true, true, true]);
    r.rosters.forEach(t => ['Host', 'Ann', 'Bo'].forEach(name => assert.ok((t || '').includes(name), `both joined from the link (roster: ${t})`)));
    assert.equal(r.chat.annSaid, 'sent');
    assert.deepEqual(r.chat.flood, [5, 5], 'a flood shows 5 lines');
    assert.equal(server.relay.stats().chatDropped, 5, 'the relay itself dropped the 5 over the burst');
    assert.ok(r.walked > 100, `Ann walked (${Math.round(r.walked)})`);
    r.seen.forEach((d, i) => assert.ok(d < 2, `game ${i} sees Ann where she is (${d.toFixed(2)} off)`));
    assert.deepEqual(r.paused, ['paused', 'paused', 'paused'], 'the round pauses everyone');
    assert.equal(new Set(r.builds).size, 1, 'every game agrees on every build');
    const builds = JSON.parse(r.builds[0]);
    assert.equal(builds.filter(b => Object.keys(b).length === 1).length, 3, 'three picks made');
    assert.equal(server.dropped, 0, 'the relay dropped nothing');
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
