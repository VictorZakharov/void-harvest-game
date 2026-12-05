// The production builds: Netlify (dist/) has no Cassette SDK and plays
// online through Dokci's relay (production's, or PR N's for a Netlify
// deploy preview of PR N); Cassette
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

function build(args, outDir, env = {}) {
    // Netlify's own build settings must not leak in from the shell running the tests
    const clean = { ...process.env };
    delete clean.CONTEXT; delete clean.REVIEW_ID; delete clean.RELAY_URL;
    execFileSync(process.execPath, [CLI, '--mode', 'production', ...args],
        { cwd: ROOT, stdio: 'pipe', env: { ...clean, ...env } });
    const dir = join(ROOT, outDir);
    const js = readdirSync(dir).filter(f => /^game\.[0-9a-f]{8}\.js$/.test(f));
    assert.equal(js.length, 1, `one game bundle in ${outDir}`);
    return { dir, html: readFileSync(join(dir, 'index.html'), 'utf8'), bundle: readFileSync(join(dir, js[0]), 'utf8') };
}

test('the Netlify build has no Cassette SDK and plays online through Dokci\'s relay', { timeout: 180000 }, () => {
    const b = build([], 'dist');
    assert.ok(!b.html.includes('cassette.gg'), 'no SDK tag');
    assert.ok(!existsSync(join(b.dir, 'cassette.json')), 'no Cassette manifest');
    // (LocalRooms' code is in it, as in the online build: RelayRooms extends it, without its tab link)
    assert.ok(!b.bundle.includes('__cassetteClient'), 'the Cassette rooms lookup is compiled out');
    assert.ok(b.bundle.includes('wss://vh.wellscoped.dev/rooms'), 'production\'s relay');
    assert.ok(b.bundle.includes('/health'), 'which it asks before showing the Online button');
});

test('a Netlify deploy preview of PR N plays through PR N\'s Dokci preview', { timeout: 180000 }, () => {
    const b = build([], 'dist', { CONTEXT: 'deploy-preview', REVIEW_ID: '21' });
    assert.ok(b.bundle.includes('wss://pr-21.vh.wellscoped.dev/rooms'), 'PR 21\'s relay');
    assert.ok(!b.bundle.includes('wss://vh.wellscoped.dev/rooms'), 'not production\'s');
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
    assert.deepEqual(manifest, { entry: 'index.html', player: { handle: 'top-left' } }, 'Cassette\'s controls tab is off the minimap');
    assert.ok(existsSync(join(b.dir, 'index.html')));
    assert.ok(!b.bundle.includes('void-harvest-local-rooms'), 'LocalRooms is not bundled');
    assert.ok(b.bundle.includes('__cassetteClient'), 'online play uses the Cassette client');
});

test('the Cassette build ships its own fonts and asks no other host for anything', { timeout: 180000 }, () => {
    const b = build(['--env', 'cassette'], 'dist-cassette');
    // The frame's CSP allows only Cassette's hosts: Google Fonts would fail there
    const urls = [...b.html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]).filter(u => /^(https?:)?\/\//.test(u));
    assert.deepEqual(urls, [SDK], `the SDK is the only outside address: ${urls}`);
    const css = readdirSync(b.dir).filter(f => /^styles\.[0-9a-f]{8}\.css$/.test(f));
    assert.equal(css.length, 1);
    const sheet = readFileSync(join(b.dir, css[0]), 'utf8');
    assert.ok(!sheet.includes('fonts.googleapis') && !sheet.includes('fonts.gstatic'), 'no Google Fonts');
    const fonts = [...sheet.matchAll(/url\(([^)]+\.woff2)\)/g)].map(m => m[1].replace(/["']/g, ''));
    for (const family of ['orbitron', 'rajdhani']) assert.ok(fonts.some(f => f.includes(family)), `${family} is bundled`);
    for (const f of fonts) {
        assert.ok(!f.startsWith('/') && !/^https?:/.test(f), `relative path: ${f}`);
        assert.ok(existsSync(join(b.dir, f)), `${f} is in the build`);
    }
});

test('the online build (Dokci) opens rooms on its own server, with no Cassette SDK', { timeout: 180000 }, () => {
    const b = build(['--env', 'online'], 'dist-online');
    assert.ok(!b.html.includes('cassette.gg'), 'no SDK tag');
    assert.ok(!existsSync(join(b.dir, 'cassette.json')), 'no Cassette manifest');
    assert.ok(b.bundle.includes('/rooms'), 'rooms over the relay at the page\'s own host');
    assert.ok(!b.bundle.includes('vh.wellscoped.dev'), 'not a relay named at build time');
    assert.ok(!b.bundle.includes('__cassetteClient'), 'the Cassette rooms lookup is compiled out');
});
