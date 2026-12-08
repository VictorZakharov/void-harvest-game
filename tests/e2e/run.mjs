// Runs the browser tests (tests/e2e/*.e2e.mjs): builds the game once, serves it, and runs the files
// side by side, each in its own process with its own headless browser.
//
//   npm run test:e2e                       every file
//   npm run test:e2e -- touch coop-lobby   the files whose names contain these words
//   npm run test:e2e -- --test-name-pattern="pinch"   other node --test flags pass through
//
// Settings (environment): E2E_JOBS (the most files at once; by default as many as the machine has room
// for, measured before each start: see below), E2E_BROWSER=chrome for Chrome.
// Each file's output shows whole when it ends; a table of the files closes the run.
//
// The builds (into out/e2e/, all three side by side, about 8 s):
//   dev       `--mode development`, co-op over LocalRooms between frames  -> E2E_BASE (served here)
//   cassette  `--mode development --env cassette`                         -> E2E_CASSETTE_BASE (served here)
//   site      `--mode production`, as Dokci deploys it                     -> E2E_SITE_DIR (relay.e2e.mjs serves it)
// The two development builds leave out `npm run dev`'s eval source maps (`--no-devtool`): those make the
// bundle 11 MB of eval'd code, about 3x the parse at every game's boot, and a test opens up to four games.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readdirSync, statSync, createReadStream } from 'node:fs';
import { availableParallelism, cpus, freemem } from 'node:os';
import { join, resolve, extname, sep } from 'node:path';
import { ROOT } from './setup.mjs';

const DIR = join(ROOT, 'tests', 'e2e');
const OUT = join(ROOT, 'out', 'e2e');
const args = process.argv.slice(2);
const words = args.filter(a => !a.startsWith('-'));
const flags = args.filter(a => a.startsWith('-'));

const files = readdirSync(DIR).filter(f => f.endsWith('.e2e.mjs'))
    .filter(f => !words.length || words.some(w => f.includes(w)));
if (!files.length) {
    console.error(`no e2e file matches ${words.join(' ')}`);
    process.exit(1);
}

const BUILDS = {
    dev: ['--mode', 'development', '--no-devtool'],
    cassette: ['--mode', 'development', '--env', 'cassette', '--no-devtool'],
    site: ['--mode', 'production']
};

function build(name) {
    const cli = join(ROOT, 'node_modules', 'webpack-cli', 'bin', 'cli.js');
    const out = join(OUT, name);
    return new Promise((done, fail) => {
        const p = spawn(process.execPath, [cli, ...BUILDS[name], '--output-path', out],
            { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
        let log = '';
        p.stdout.on('data', d => { log += d; });
        p.stderr.on('data', d => { log += d; });
        p.on('exit', code => code === 0 ? done(out) : fail(new Error(`the ${name} build failed (${code}):\n${log.slice(-3000)}`)));
    });
}

const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'
};

/**
 * Serves a build on a free port, never cached: four frames loading the same bundle at once into Edge's
 * cache failed now and then (ERR_CACHE_WRITE_FAILURE), and that game never booted. Caching saved under 1 s
 * per four games.
 */
function serve(dir) {
    const server = createServer((req, res) => {
        let path;
        try { path = decodeURIComponent((req.url || '/').split('?')[0]); } catch { res.writeHead(400).end(); return; }
        if (path === '/__e2e') { // a blank page on the game's origin, for the harness (coop-setup.mjs)
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>e2e</title>');
            return;
        }
        const file = resolve(join(dir, path === '/' ? 'index.html' : path));
        let stat = null;
        try { if (file.startsWith(dir + sep)) stat = statSync(file); } catch { /* not there */ }
        if (!stat || !stat.isFile()) { res.writeHead(404).end(); return; }
        res.writeHead(200, {
            'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
            'Content-Length': stat.size,
            'Cache-Control': 'no-store'
        });
        createReadStream(file).pipe(res);
    });
    return new Promise(done => server.listen(0, () =>done(server)));
}

// A file at work: its browser and test process keep about this many cores and this much memory busy
const CORES_PER_JOB = 3;
const MEMORY_PER_JOB = 1.5 * 2 ** 30;
/** Cores always left to whatever else this machine does (the owner at work) */
const SPARE_CORES = 2;
/** A file started this long ago shows in the load: its browser and first games are up */
const RAMP_MS = 4000;
/** The files slowest first (measured), so the run doesn't end waiting on one started last; others after */
const SLOWEST = ['coop-rounds', 'relay', 'coop-judged', 'coop-world', 'coop-bandwidth', 'cassette.', 'coop-lobby',
    'touch.', 'death-screen', 'cassette-mastery', 'fullscreen'];

/** Share of all cores idle over `ms`, from the OS's own counters (loadavg is always 0 on Windows). */
async function idleShare(ms) {
    const sum = () => cpus().reduce((a, c) => {
        const t = c.times;
        a.idle += t.idle;
        a.all += t.user + t.nice + t.sys + t.idle + t.irq;
        return a;
    }, { idle: 0, all: 0 });
    const a = sum();
    await new Promise(r => setTimeout(r, ms));
    const b = sum();
    return b.all > a.all ? (b.idle - a.idle) / (b.all - a.all) : 1;
}

/** Runs one file in its own process; its output is kept and shown when it ends, whole. */
function runFile(file, env) {
    const started = Date.now();
    const p = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--test', '--test-force-exit', '--test-reporter=spec',
        ...flags, join(DIR, file)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    return new Promise(done => p.on('exit', (code, sig) => {
        const n = (k) => Number((out.match(new RegExp(`^ℹ ${k} (\\d+)`, 'm')) || [])[1] || 0);
        console.log(`\n[e2e] ---- ${file}\n${out.trimEnd()}`);
        done({ file, code: code ?? (sig ? 1 : 0), pass: n('pass'), fail: n('fail'), s: (Date.now() - started) / 1000 });
    }));
}

const t0 = Date.now();
const wanted = Object.keys(BUILDS);
const built = Object.fromEntries(await Promise.all(wanted.map(async b => [b, await build(b)])));
console.log(`[e2e] built ${wanted.join(', ')} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

const servers = [];
const env = { ...process.env };
for (const [name, key] of [['dev', 'E2E_BASE'], ['cassette', 'E2E_CASSETTE_BASE']]) {
    if (!built[name]) continue;
    const s = await serve(built[name]);
    servers.push(s);
    env[key] = `http://localhost:${s.address().port}`;
}
if (built.site) env.E2E_SITE_DIR = built.site;

// Files start one at a time. The next starts only when the machine, with the files already running,
// still has room for one more (cores idle over 2 s, memory free), so the run takes what this machine can
// spare now (an owner at work, another session's build) and never crowds it; starts are spread out too, so
// the games' boots (the heaviest part) don't all land at once. E2E_JOBS caps how many run at once.
const rank = (f) => { const i = SLOWEST.findIndex(s => f.startsWith(s)); return i < 0 ? SLOWEST.length : i; };
const queue = [...files].sort((a, b) => rank(a) - rank(b));
const cap = Number(process.env.E2E_JOBS) || files.length;
const running = new Map();
const results = [];
let lastStart = 0;
let most = 0;
while (queue.length || running.size) {
    if (queue.length && running.size < cap) {
        let room = true;
        let why = 'first';
        if (running.size) {
            const wait = lastStart + RAMP_MS - 2000 - Date.now();
            if (wait > 0) await new Promise(r => setTimeout(r, wait));
            const free = availableParallelism() * await idleShare(2000);
            room = free >= CORES_PER_JOB + SPARE_CORES && freemem() >= MEMORY_PER_JOB;
            why = `${free.toFixed(1)} of ${availableParallelism()} cores idle, ${(freemem() / 2 ** 30).toFixed(1)} GB free`;
        }
        if (room) {
            const file = queue.shift();
            console.log(`[e2e] start ${file} (${running.size + 1} running; ${why})`);
            const job = runFile(file, env).then((r) => { running.delete(file); results.push(r); });
            running.set(file, job);
            most = Math.max(most, running.size);
            lastStart = Date.now();
            continue;
        }
    }
    await Promise.race([...running.values(), new Promise(r => setTimeout(r, 1000))]);
}
for (const s of servers) { s.closeAllConnections(); s.close(); }

console.log('\n[e2e] file                          pass fail     s');
for (const r of results.sort((a, b) => b.s - a.s)) {
    console.log(`[e2e] ${r.file.padEnd(30)}${String(r.pass).padStart(4)} ${String(r.fail).padStart(4)} ${r.s.toFixed(0).padStart(5)}${r.code ? '  FAILED' : ''}`);
}
const failed = results.filter(r => r.code);
console.log(`[e2e] ${results.reduce((a, r) => a + r.pass, 0)} passed, ${results.reduce((a, r) => a + r.fail, 0)} failed; ` +
    `${files.length} files, at most ${most} at once, ${((Date.now() - t0) / 1000).toFixed(1)} s in all`);
process.exit(failed.length ? 1 : 0);
