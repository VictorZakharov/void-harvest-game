// What the lab runs: production builds of this tree and, for --ab, of origin/main, each served on a port of
// its own. Builds go in tools/lab/out/ (git-ignored); main's is kept per commit.
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, rmSync, symlinkSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
export const OUT = join(ROOT, 'tools', 'lab', 'out');

function run(cmd, args, cwd, what, env) {
    const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 << 20, env: env ? { ...process.env, ...env } : process.env });
    if (r.status !== 0) throw new Error(`${what} failed:\n${(r.stdout || '').slice(-3000)}\n${(r.stderr || '').slice(-3000)}`);
    return r.stdout;
}

function webpack(src, dest, log) {
    const t0 = Date.now();
    run('npx', ['webpack', '--mode', 'production', '--output-path', JSON.stringify(dest)], src, `building ${src}`);
    log(`built ${dest.replace(ROOT, '.')} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

/** This tree as it stands, committed or not. */
export function buildTree(log) {
    const dest = join(OUT, 'build-tree');
    webpack(ROOT, dest, log);
    return { name: 'this', dir: dest };
}

/** origin/main (fetched first), built once per commit. */
export function buildMain(log) {
    run('git', ['fetch', '-q', 'origin', 'main'], ROOT, 'git fetch');
    const sha = run('git', ['rev-parse', '--short', 'origin/main'], ROOT, 'git rev-parse').trim();
    const dest = join(OUT, `build-main-${sha}`);
    if (existsSync(join(dest, 'index.html'))) {
        log(`main ${sha}: built already`);
        return { name: `main ${sha}`, dir: dest };
    }
    const src = join(OUT, `src-main-${sha}`);
    rmSync(src, { recursive: true, force: true });
    mkdirSync(src, { recursive: true });
    // the commit's files alone (no worktree to register), its dependencies this tree's
    // through an index of its own (`git archive | tar` met Windows' own tar, which can't read git's)
    const index = { GIT_INDEX_FILE: join(OUT, `index-main-${sha}`) };
    run('git', ['read-tree', 'origin/main'], ROOT, 'git read-tree', index);
    run('git', ['checkout-index', '-a', '-f', `--prefix=${src.replace(/\\/g, '/')}/`], ROOT, 'git checkout-index', index);
    rmSync(index.GIT_INDEX_FILE, { force: true });
    symlinkSync(join(ROOT, 'node_modules'), join(src, 'node_modules'), 'junction');
    webpack(src, dest, log);
    return { name: `main ${sha}`, dir: dest };
}

const TYPES = {
    '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
    '.ico': 'image/x-icon', '.map': 'application/json'
};

/** Serves a build on a free port. @returns {Promise<{url: string, close: () => void}>} */
export function serve(dir) {
    dir = resolve(dir); // a mixed-slash path never prefixed its own files, so every script was answered with index.html
    const server = createServer((req, res) => {
        let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
        let file = join(dir, path);
        if (!file.startsWith(dir) || !existsSync(file) || statSync(file).isDirectory()) file = join(dir, 'index.html');
        res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
        res.end(readFileSync(file));
    });
    return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({
        url: `http://127.0.0.1:${server.address().port}/`,
        close: () => server.close()
    })));
}
