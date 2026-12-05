// The two production builds: Netlify (dist/) has no Cassette SDK and no
// rooms service, so the Online button never shows; Cassette
// (dist-cassette/) has the SDK as the first script in <head>, the
// cassette.json manifest, and no dev-only LocalRooms; the online build
// (dist-online/, Dokci) uses the game's own relay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'node_modules', 'webpack-cli', 'bin', 'cli.js');
const SDK = 'https://cassette.gg/sdk/v2-shim.js';

function build(args, outDir) {
    execFileSync(process.execPath, [CLI, '--mode', 'production', ...args], { cwd: ROOT, stdio: 'pipe' });
    const dir = join(ROOT, outDir);
    const js = readdirSync(dir).filter(f => /^game\.[0-9a-f]{8}\.js$/.test(f));
    assert.equal(js.length, 1, `one game bundle in ${outDir}`);
    return { dir, html: readFileSync(join(dir, 'index.html'), 'utf8'), bundle: readFileSync(join(dir, js[0]), 'utf8') };
}

test('the Netlify build has no Cassette SDK and no online rooms', { timeout: 180000 }, () => {
    const b = build([], 'dist');
    assert.ok(!b.html.includes('cassette.gg'), 'no SDK tag');
    assert.ok(!existsSync(join(b.dir, 'cassette.json')), 'no Cassette manifest');
    assert.ok(!b.bundle.includes('void-harvest-local-rooms'), 'LocalRooms (dev only) is not bundled');
    assert.ok(!b.bundle.includes('__cassetteClient'), 'the Cassette rooms lookup is compiled out');
    assert.ok(!b.bundle.includes('/rooms'), 'nor the relay rooms');
});

test('the Cassette build loads the SDK first and ships its manifest', { timeout: 180000 }, () => {
    const b = build(['--env', 'cassette'], 'dist-cassette');
    const scripts = [...b.html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
    assert.equal(scripts[0], SDK, `the SDK is the first script: ${scripts}`);
    const head = b.html.slice(0, b.html.indexOf('</head>'));
    assert.ok(head.includes(SDK), 'and it is in <head>');
    const tag = head.indexOf(`<script src="${SDK}"`);
    assert.ok(tag > 0);
    assert.ok(!/<script/.test(head.slice(0, tag)), 'with no script before it');
    const manifest = JSON.parse(readFileSync(join(b.dir, 'cassette.json'), 'utf8'));
    assert.deepEqual(manifest, { entry: 'index.html' });
    assert.ok(existsSync(join(b.dir, 'index.html')));
    assert.ok(!b.bundle.includes('void-harvest-local-rooms'), 'LocalRooms is not bundled');
    assert.ok(b.bundle.includes('__cassetteClient'), 'online play uses the Cassette client');
});

test('the online build (Dokci) opens rooms on its own server, with no Cassette SDK', { timeout: 180000 }, () => {
    const b = build(['--env', 'online'], 'dist-online');
    assert.ok(!b.html.includes('cassette.gg'), 'no SDK tag');
    assert.ok(!existsSync(join(b.dir, 'cassette.json')), 'no Cassette manifest');
    assert.ok(b.bundle.includes('/rooms'), 'rooms over the relay at the page\'s own host');
    assert.ok(!b.bundle.includes('__cassetteClient'), 'the Cassette rooms lookup is compiled out');
});
