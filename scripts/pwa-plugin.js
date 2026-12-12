// The site's build as an installable app (PWA): the manifest and icons from
// pwa/, their tags in the page's <head>, and sw.js, a service worker that
// keeps every file of this build so the game starts without a connection.
// Not in the dev server (it would cache what HMR changes) nor in the Cassette
// build (Cassette's page hosts the game). The page side is js/ui/Pwa.js.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');

const PWA_DIR = path.resolve(__dirname, '..', 'pwa');

const HEAD_TAGS = [
    ['link', { rel: 'manifest', href: 'manifest.webmanifest' }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '32x32', href: 'favicon-32.png' }],
    ['link', { rel: 'apple-touch-icon', href: 'apple-touch-icon.png' }],
    ['meta', { name: 'theme-color', content: '#000000' }],
    ['meta', { name: 'mobile-web-app-capable', content: 'yes' }],
    ['meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }],
    ['meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'black' }],
    ['meta', { name: 'apple-mobile-web-app-title', content: 'Void Harvest' }],
];

// The worker. FILES and VERSION are filled in per build.
const workerSource = (version, files) => `// Void Harvest's service worker (built by scripts/pwa-plugin.js)
const VERSION = ${JSON.stringify(version)};
const CACHE = 'void-harvest-' + VERSION;
const FILES = ${JSON.stringify(files)};

self.addEventListener('install', (event) => {
    // cache: 'reload' skips the browser's HTTP cache, so the copy kept is this build's
    event.waitUntil(caches.open(CACHE)
        .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
        .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
    event.waitUntil(caches.keys()
        .then((keys) => Promise.all(keys.filter((k) => k.startsWith('void-harvest-') && k !== CACHE).map((k) => caches.delete(k))))
        .then(() => self.clients.claim()));
});

// A page asks whether its bundle is this build's (js/ui/Pwa.js): only then is it the version this worker keeps
self.addEventListener('message', (event) => {
    const d = event.data;
    if (!d || d.t !== 'has' || !event.ports[0]) return;
    const scope = self.registration.scope;
    event.ports[0].postMessage(FILES.some((f) => new URL(f, scope).href === String(d.url).split('?')[0]));
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    // Only this site's own files: rooms, health checks, sign-in, the trophies' API and other sites go straight through
    if (url.origin !== self.location.origin || url.pathname.startsWith('/rooms') || url.pathname === '/health'
        || url.pathname.startsWith('/auth/') || url.pathname.startsWith('/api/')) return;
    if (req.mode === 'navigate') {
        // The page: the newest from the network, this build's copy when offline
        event.respondWith(fetch(req).catch(() => caches.match('./', { cacheName: CACHE, ignoreSearch: true })));
        return;
    }
    // Files are named by their content, so a kept copy is always right
    event.respondWith(caches.match(req, { cacheName: CACHE, ignoreSearch: true, ignoreVary: true })
        .then((hit) => hit || fetch(req)));
});
`;

class PwaPlugin {
    apply(compiler) {
        compiler.hooks.thisCompilation.tap('PwaPlugin', (compilation) => {
            HtmlWebpackPlugin.getHooks(compilation).alterAssetTagGroups.tap('PwaPlugin', (data) => {
                for (const [tag, attrs] of HEAD_TAGS) {
                    data.headTags.push(HtmlWebpackPlugin.createHtmlTagObject(tag, attrs));
                }
                return data;
            });
            // pwa/'s files next to index.html
            compilation.hooks.processAssets.tap(
                { name: 'PwaPlugin', stage: webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
                () => {
                    for (const name of fs.readdirSync(PWA_DIR)) {
                        const file = path.join(PWA_DIR, name);
                        compilation.fileDependencies.add(file);
                        compilation.emitAsset(name, new webpack.sources.RawSource(fs.readFileSync(file)));
                    }
                }
            );
            // sw.js last, once every other file (index.html included) is known
            compilation.hooks.processAssets.tap(
                { name: 'PwaPlugin', stage: webpack.Compilation.PROCESS_ASSETS_STAGE_REPORT },
                (assets) => {
                    const names = Object.keys(assets)
                        .filter((n) => !/\.(map|LICENSE\.txt)$/.test(n) && n !== 'sw.js' && n !== 'index.html')
                        .sort();
                    const hash = crypto.createHash('sha256');
                    for (const n of [...names, 'index.html']) {
                        hash.update(n);
                        if (assets[n]) hash.update(assets[n].source());
                    }
                    const version = hash.digest('hex').slice(0, 12);
                    const files = ['./', ...names];
                    compilation.emitAsset('sw.js', new webpack.sources.RawSource(workerSource(version, files)));
                }
            );
        });
    }
}

module.exports = { PwaPlugin };
