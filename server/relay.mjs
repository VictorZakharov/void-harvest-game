// The game's own online server, as Dokci deploys it (.dokci/project.yaml):
// one small Node process that serves the game
// (PUBLIC_DIR, `npm run build`) and relays its rooms over a
// WebSocket at /rooms (rooms.mjs), so online co-op can be played and
// tested without Cassette. A restart ends its rooms. Players' accounts and their trophies (accounts.mjs) are its
// only state on disk, in DATA_DIR.
//
//   node server/relay.mjs --port 8787 --public dist   (npm run serve)
//
// Settings (environment):
//   PORT        the HTTP port (8080 in the image; or --port)
//   PUBLIC_DIR  the built game to serve (or --public); unset, only /health and /rooms answer
//   SIGN_IN_ORIGIN  Dokci, whose app sign-in signs players in with Google (https://dokci.wellscoped.dev); with
//               DATA_DIR (where accounts.sqlite lives) it turns accounts on. TRUST_PROXY=1 believes X-Forwarded-Proto.
//   ORIGINS     pages (comma-separated, `*` matches a host label) that may
//               open rooms besides the server's own, e.g. http://localhost:3000
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { Relay } from './rooms.mjs';
import { decodeFrame } from '../js/net/relayFrame.mjs';
import { serveFile } from './site.mjs';
import { createAccounts } from './accounts.mjs';
import PROGRESS from '../js/cassette/progress.json' with { type: 'json' };

/** the largest frame a game sends (a snapshot of hundreds of enemies is a few KB) */
const MAX_FRAME = 64 * 1024;
/** frames a connection may send a second (a host sends ~30), and the burst it may save up */
const RATE = 120;
const BURST = 240;
/** a connection that doesn't answer a ping this long is dropped, ms */
const HEARTBEAT = 20000;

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
 *   rate?: number, burst?: number, accounts?: {handle: Function}}} opts (rate/burst: frames a second per
 *   connection, for tests; accounts: players' sign-in and trophies, accounts.mjs)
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
            // A page another host serves (ORIGINS) asks here whether to show
            // its Online button, so it may read the answer: the same pages the rooms admit.
            const origin = req.headers.origin;
            const cors = origin && originAllowed(origin, req.headers.host, origins)
                ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors });
            res.end(JSON.stringify({ ok: true, ...relay.stats(), dropped }));
            return;
        }
        if (opts.accounts) {
            opts.accounts.handle(req, res, path).then((done) => { if (!done) files(req, res, path); }, (e) => {
                log(`accounts: ${e && e.message}`);
                if (!res.headersSent) res.writeHead(500).end();
            });
            return;
        }
        files(req, res, path);
    });

    function files(req, res, path) {
        if (!publicDir || (req.method !== 'GET' && req.method !== 'HEAD')) {
            res.writeHead(404).end();
            return;
        }
        serveFile(publicDir, path, req, res);
    }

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

// Run directly: the server, with its settings from the environment
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    const arg = (name) => {
        const i = process.argv.indexOf(`--${name}`);
        return i > 0 ? process.argv[i + 1] : undefined;
    };
    const origins = (process.env.ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    // Players' accounts: on with SIGN_IN_ORIGIN (Dokci) and DATA_DIR (the volume); off, trophies stay in the browser
    // a setting or database that won't open turns accounts off; the game and its rooms still run
    let accounts;
    try {
        accounts = createAccounts(process.env, PROGRESS.achievements.map((a) => a.id));
    } catch (e) {
        console.error(`[relay] accounts off: ${e && e.message}`);
        accounts = createAccounts({}, []);
    }
    console.log(`[relay] accounts ${accounts.on ? 'on' : 'off'}`);
    const running = await startRelay({
        accounts,
        port: Number(arg('port') || process.env.PORT) || 8080,
        publicDir: arg('public') || process.env.PUBLIC_DIR || null,
        origins,
        log: (s) => console.log(`[relay] ${s}`)
    });
    const stop = () => running.close().then(() => process.exit(0));
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
}
