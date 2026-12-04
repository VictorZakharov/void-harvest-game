// The game's own online server, as Dokci deploys it (.dokci/project.yaml):
// one small Node process that serves the online build of the game
// (PUBLIC_DIR, `npm run build:online`) and relays its rooms over a
// WebSocket at /rooms (rooms.mjs), so online co-op can be played and
// tested without Cassette. No state on disk: a restart ends its rooms.
//
//   node server/relay.mjs --port 8787 --public dist-online   (npm run serve:online)
//
// Settings (environment):
//   PORT        the HTTP port (8080 in the image; or --port)
//   PUBLIC_DIR  the built game to serve (or --public); unset, only /health and /rooms answer
//   ORIGINS     pages (comma-separated, `*` matches a host label) that may
//               open rooms besides the server's own, e.g. http://localhost:3000
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { resolve, join, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { Relay } from './rooms.mjs';
import { decodeFrame } from '../js/net/relayFrame.mjs';

/** the largest frame a game sends (a snapshot of hundreds of enemies is a few KB) */
const MAX_FRAME = 64 * 1024;
/** frames a connection may send a second (a host sends ~30), and the burst it may save up */
const RATE = 120;
const BURST = 240;
/** a connection that doesn't answer a ping this long is dropped, ms */
const HEARTBEAT = 20000;

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.woff2': 'font/woff2'
};

/** Whether `origin` may open rooms: the server's own host, or one ORIGINS lists. */
export function originAllowed(origin, host, allowed) {
    if (!origin) return false;
    let url;
    try { url = new URL(origin); } catch (e) { return false; }
    if (url.host === host) return true;
    return allowed.some(pattern => {
        const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[a-z0-9-]+') + '$', 'i');
        return re.test(origin);
    });
}

/**
 * Starts the server; resolves to { server, relay, port, close() }.
 * @param {{port?: number, publicDir?: string, origins?: string[], log?: (s: string) => void,
 *   rate?: number, burst?: number}} opts (rate/burst: frames a second per connection, for tests)
 */
export function startRelay(opts = {}) {
    const relay = new Relay();
    const rate = opts.rate || RATE;
    const burst = opts.burst || BURST;
    /** frames refused for going over the rate (a game never should: /health shows it) */
    let dropped = 0;
    const publicDir = opts.publicDir ? resolve(opts.publicDir) : null;
    const origins = opts.origins || [];
    const log = opts.log || (() => {});

    const server = createServer((req, res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        let path;
        try {
            path = decodeURIComponent((req.url || '/').split('?')[0]);
        } catch (e) {
            res.writeHead(400).end(); // a malformed address (e.g. /%E0) must not take the relay down
            return;
        }
        if (path === '/health') {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ ok: true, ...relay.stats(), dropped }));
            return;
        }
        if (!publicDir || (req.method !== 'GET' && req.method !== 'HEAD')) {
            res.writeHead(404).end();
            return;
        }
        serveFile(publicDir, path, req, res);
    });

    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false });
    server.on('upgrade', (req, socket, head) => {
        const path = (req.url || '').split('?')[0];
        if (path !== '/rooms' || !originAllowed(req.headers.origin, req.headers.host, origins)) {
            socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
            socket.destroy();
            return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => connection(ws));
    });

    function connection(ws) {
        const client = relay.connect((bytes) => {
            if (ws.readyState === ws.OPEN) ws.send(bytes);
        });
        let tokens = burst;
        let filledAt = Date.now();
        ws.alive = true;
        ws.on('pong', () => { ws.alive = true; });
        ws.on('message', (data, isBinary) => {
            const now = Date.now();
            tokens = Math.min(burst, tokens + (now - filledAt) * rate / 1000);
            filledAt = now;
            if (tokens < 1) { dropped++; return; } // over the rate: dropped, as a lossy link would
            tokens--;
            if (!isBinary) return;
            const frame = decodeFrame(data);
            if (frame) relay.receive(client, frame.head, frame.payload);
        });
        ws.on('close', () => relay.disconnect(client));
        ws.on('error', () => {});
    }

    const beat = setInterval(() => {
        for (const ws of wss.clients) {
            if (!ws.alive) { ws.terminate(); continue; }
            ws.alive = false;
            ws.ping();
        }
    }, HEARTBEAT);

    return new Promise((done) => {
        server.listen(opts.port ?? 8080, () => {
            const port = server.address().port;
            log(`relay on :${port}${publicDir ? `, serving ${publicDir}` : ''}`);
            done({
                server, relay, port,
                get dropped() { return dropped; },
                close: () => new Promise((r) => {
                    clearInterval(beat);
                    for (const ws of wss.clients) ws.terminate();
                    wss.close();
                    server.close(() => r());
                    server.closeAllConnections();
                })
            });
        });
    });
}

function serveFile(publicDir, path, req, res) {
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

// Run directly: the server, with its settings from the environment
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    const arg = (name) => {
        const i = process.argv.indexOf(`--${name}`);
        return i > 0 ? process.argv[i + 1] : undefined;
    };
    const origins = (process.env.ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const running = await startRelay({
        port: Number(arg('port') || process.env.PORT) || 8080,
        publicDir: arg('public') || process.env.PUBLIC_DIR || null,
        origins,
        log: (s) => console.log(`[relay] ${s}`)
    });
    const stop = () => running.close().then(() => process.exit(0));
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
}
