// One authorised call to Cassette's publishing API (https://cassette.gg/v1), for any game of a paired studio.
// It reads the studio's agent key from ~/.cassette/studios/<handle>.json (written at pairing, see
// docs/cassette-publishing.md), gets a fresh one-hour access token, makes the call and prints the status and the
// answer. It never prints the key or the token.
//
//   node scripts/cassette/api.mjs --studio <handle> <METHOD> <path> [body]
//
//   body: a JSON file (sent as JSON), or @file.zip (sent as application/zip)
//   --create   with POST /games: wrap the JSON as {studioId, metadata} with the studio's own id
//   --no-media drop the metadata's `media` block (create the game before its pictures are in a build)
//
// Examples:
//   node scripts/cassette/api.mjs --studio victorzakharov POST /games game.json --create --no-media
//   node scripts/cassette/api.mjs --studio victorzakharov POST /games/void-harvest/builds @game.zip
//   node scripts/cassette/api.mjs --studio victorzakharov PUT /games/void-harvest/metadata game.json
//   node scripts/cassette/api.mjs --studio victorzakharov GET /games/void-harvest/moderation
//
// In Git Bash, prefix MSYS_NO_PATHCONV=1: otherwise it rewrites a `/games/...` argument into a Windows path and the
// call answers Cassette's HTML 404 page.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const API = 'https://cassette.gg/v1';
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const option = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };

const studio = option('--studio') || process.env.CASSETTE_STUDIO;
const create = flag('--create');
const noMedia = flag('--no-media');
const [method, path, bodyArg] = args;
if (!studio || !method || !path || !path.startsWith('/')) {
    console.error('usage: node scripts/cassette/api.mjs --studio <handle> <METHOD> </path> [file.json | @file.zip] [--create] [--no-media]');
    if (path && !path.startsWith('/')) console.error(`"${path}" is not an API path: in Git Bash, set MSYS_NO_PATHCONV=1`);
    process.exit(2);
}

const key = JSON.parse(readFileSync(join(homedir(), '.cassette', 'studios', `${studio}.json`), 'utf8'));
const t = await fetch(`${API}/auth/token`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agentKey: key.agentKey }),
});
const { accessToken } = await t.json().catch(() => ({}));
if (!accessToken) {
    // A refused key was disconnected or lapsed: pair again
    console.error(`no access token (${t.status}): pair the studio again`);
    process.exit(1);
}

const headers = { authorization: `Bearer ${accessToken}` };
let body;
if (bodyArg?.startsWith('@')) {
    body = readFileSync(bodyArg.slice(1));
    headers['content-type'] = 'application/zip';
} else if (bodyArg) {
    let doc = JSON.parse(readFileSync(bodyArg, 'utf8'));
    if (noMedia) delete (doc.metadata || doc).media;
    if (create && !doc.metadata) doc = { studioId: key.studio.id, metadata: doc };
    body = JSON.stringify(doc);
    headers['content-type'] = 'application/json';
}

const r = await fetch(`${API}${path}`, { method, headers, body });
const text = await r.text();
console.log(r.status, text.trimStart().startsWith('<') ? '(an HTML page, not the API: check the path)' : text);
process.exit(r.ok ? 0 : 1);
