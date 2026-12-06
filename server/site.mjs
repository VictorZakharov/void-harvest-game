// The game's static file server: relay.mjs serves the built game (`npm run build`) with serveFile, and this file's
// own CLI serves it with only /health and no rooms. No state on disk.
//
//   node server/site.mjs --port 8787 --public dist
//
// Settings (environment):
//   PORT        the HTTP port (8080 in the image; or --port)
//   PUBLIC_DIR  the built game to serve (or --public); unset, only /health answers
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { resolve, join, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.woff2': 'font/woff2'
};

/**
 * Answers a request for a file of the built game: a directory's index.html, nothing outside `publicDir`.
 * @param {string} publicDir absolute path of the built game
 * @param {string} path the decoded request path
 */
export function serveFile(publicDir, path, req, res) {
    let file = resolve(join(publicDir, path === '/' ? 'index.html' : path));
    if (file !== publicDir && !file.startsWith(publicDir + sep)) {
        res.writeHead(404).end();
        return;
    }
    let stat;
    try {
        stat = statSync(file);
        if (stat.isDirectory()) {
            file = join(file, 'index.html');
            stat = statSync(file);
        }
    } catch (e) {
        res.writeHead(404).end();
        return;
    }
    const name = file.slice(publicDir.length + 1);
    // Bundles are named by their content: kept for a year; the page itself is always checked
    const hashed = /\.[0-9a-f]{8}\.(js|css)(\.map)?$/.test(name);
    res.writeHead(200, {
        'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache'
    });
    if (req.method === 'HEAD') {
        res.end();
        return;
    }
    createReadStream(file).pipe(res);
}

/**
 * Starts the server; resolves to { server, port, close() }.
 * @param {{port?: number, publicDir?: string}} opts
 */
export function startSite(opts = {}) {
    const publicDir = opts.publicDir ? resolve(opts.publicDir) : null;
    const server = createServer((req, res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        let path;
        try {
            path = decodeURIComponent((req.url || '/').split('?')[0]);
        } catch (e) {
            res.writeHead(400).end(); // a malformed address (e.g. /%E0) must not take the server down
            return;
        }
        if (path === '/health') {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ ok: true }));
            return;
        }
        if (!publicDir || (req.method !== 'GET' && req.method !== 'HEAD')) {
            res.writeHead(404).end();
            return;
        }
        serveFile(publicDir, path, req, res);
    });
    return new Promise((done) => {
        server.listen(opts.port ?? 8080, () => done({
            server,
            port: server.address().port,
            close: () => new Promise(r => { server.close(() => r()); server.closeAllConnections(); })
        }));
    });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    const arg = (name) => {
        const i = process.argv.indexOf(`--${name}`);
        return i > 0 ? process.argv[i + 1] : undefined;
    };
    const running = await startSite({
        port: Number(arg('port') || process.env.PORT) || 8080,
        publicDir: arg('public') || process.env.PUBLIC_DIR || null
    });
    console.log(`[site] serving on ${running.port}`);
    const stop = () => running.close().then(() => process.exit(0));
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
}
