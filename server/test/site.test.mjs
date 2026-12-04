// The game's web server (server/site.mjs) over real HTTP: the game served with the right caching, its health, and
// nothing outside the built game.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSite } from '../site.mjs';

let server;
let site;
let base;

before(async () => {
    site = mkdtempSync(join(tmpdir(), 'vh-site-'));
    writeFileSync(join(site, 'index.html'), '<!doctype html><title>game</title>');
    writeFileSync(join(site, 'game.0123abcd.js'), 'console.log(1)');
    mkdirSync(join(site, 'sub'));
    writeFileSync(join(site, 'sub', 'index.html'), 'sub');
    server = await startSite({ port: 0, publicDir: site });
    base = `http://127.0.0.1:${server.port}`;
});

after(async () => {
    await server.close();
    rmSync(site, { recursive: true, force: true });
});

test('the server serves the game, its health, and nothing outside it', async () => {
    const index = await fetch(`${base}/`);
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type'), /text\/html/);
    assert.equal(index.headers.get('cache-control'), 'no-cache');
    assert.equal(await index.text(), '<!doctype html><title>game</title>');
    const js = await fetch(`${base}/game.0123abcd.js`);
    assert.match(js.headers.get('cache-control'), /immutable/);
    assert.match(js.headers.get('content-type'), /javascript/);
    const head = await fetch(`${base}/game.0123abcd.js`, { method: 'HEAD' });
    assert.equal(head.headers.get('content-length'), '14');
    assert.equal(await (await fetch(`${base}/sub/`)).text(), 'sub');
    assert.equal((await fetch(`${base}/nope.js`)).status, 404);
    assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 404);
    assert.equal((await fetch(`${base}/..%2f..%2fpackage.json`)).status, 404);
    assert.equal((await fetch(`${base}/%2e%2e/%2e%2e/package.json`)).status, 404);
    const health = await fetch(`${base}/health`);
    assert.equal(health.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await health.json(), { ok: true });
    // A malformed address is refused, and the server lives on
    assert.equal((await fetch(`${base}/%E0%A4%A`)).status, 400);
    assert.equal((await fetch(`${base}/health`)).status, 200);
});
