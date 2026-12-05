// Draws a game's title as lettering over its box-art background, the way Cassette's box-art guide asks
// (https://cassette.gg/agents/box-art.md): heavy letters with a glow, a drop shadow, a thick outline and a vertical
// gradient face, every line the same capital height, the widest line filling `--width` of the picture, in the top band.
// The output keeps the background's own size (never upscaled). It prints the numbers the guide checks:
// capShare (capital height / picture height, needs >= 0.10) and bottomShare (where the title ends).
//
//   node scripts/cassette/box-title.mjs <background.png> <out.png> --line "TEXT=font.woff2@weight" [--line ...]
//        [--width 0.91] [--top 0.022] [--spacing 0.04]
//        [--face "#f2ffff,#9ff6f6,#1fc8d6"] [--outline "#03161d"] [--glow "#00e5ff"]
//
// Void Harvest's box (Orbitron 900 for VOID, as on its menu; Rajdhani 700 for HARVEST, which Orbitron is too wide
// to set at a tenth of the height):
//   node scripts/cassette/box-title.mjs art.png box.png
//        --line "VOID=node_modules/@fontsource/orbitron/files/orbitron-latin-900-normal.woff2@900"
//        --line "HARVEST=node_modules/@fontsource/rajdhani/files/rajdhani-latin-700-normal.woff2@700"
//
// Needs playwright-core and Edge (or set BROWSER_CHANNEL=chrome).
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';

const args = process.argv.slice(2);
const lines = [];
const opts = { width: 0.91, top: 0.022, spacing: 0.04, face: '#f2ffff,#9ff6f6,#1fc8d6', outline: '#03161d', glow: '#00e5ff' };
const files = [];
for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--line') {
        const m = /^(.+?)=(.+?)@(\d+)$/.exec(args[++i] || '');
        if (!m) { console.error(`--line wants "TEXT=font.woff2@weight", got "${args[i]}"`); process.exit(2); }
        lines.push({ text: m[1], file: m[2], weight: Number(m[3]) });
    } else if (a.startsWith('--')) {
        const k = a.slice(2);
        if (!(k in opts)) { console.error(`unknown option ${a}`); process.exit(2); }
        opts[k] = typeof opts[k] === 'number' ? Number(args[++i]) : args[++i];
    } else files.push(a);
}
const [bgPath, outPath] = files;
if (!bgPath || !outPath || !lines.length) {
    console.error('usage: node scripts/cassette/box-title.mjs <background.png> <out.png> --line "TEXT=font.woff2@weight" [--line ...]');
    process.exit(2);
}

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const data = (p, type) => `data:${type};base64,${readFileSync(p).toString('base64')}`;
lines.forEach((l, i) => { l.family = `L${i}`; });
const faces = lines.map(l =>
    `@font-face { font-family: ${l.family}; src: url(${data(l.file, 'font/woff2')}) format('woff2'); font-weight: ${l.weight}; }`).join('\n');
const [c0, c1, c2] = opts.face.split(',');

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
try {
    const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
    const bg = data(bgPath, MIME[extname(bgPath).toLowerCase()] || 'image/png');
    const { W, H } = await page.evaluate(async (src) => {
        const img = new Image(); img.src = src; await img.decode();
        return { W: img.naturalWidth, H: img.naturalHeight };
    }, bg);
    if (Math.abs(W / H - 2 / 3) > 0.02 * (2 / 3)) console.warn(`warning: ${W}x${H} is not 2:3; Cassette refuses a box of another shape`);
    await page.setViewportSize({ width: W, height: H });
    await page.setContent(`<!DOCTYPE html><html><head><style>${faces}
html, body { margin: 0; background: #000; }</style></head><body>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="face" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${c0}"/><stop offset="0.45" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
    </linearGradient>
    <filter id="glow" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="${Math.round(W / 57)}"/></filter>
  </defs>
  <image href="${bg}" x="0" y="0" width="${W}" height="${H}"/>
  <g id="title" text-anchor="middle"></g>
</svg></body></html>`);
    // A font is fetched only when text uses it: load each before measuring, or the measure is the fallback font's
    await page.evaluate(async (ls) => { for (const l of ls) await document.fonts.load(`${l.weight} 100px ${l.family}`); }, lines);
    const report = await page.evaluate(({ W, H, lines, opts }) => {
        const NS = 'http://www.w3.org/2000/svg';
        const g = document.getElementById('title');
        const ctx = document.createElement('canvas').getContext('2d');
        const maxW = W * opts.width;
        for (const l of lines) {
            ctx.font = `${l.weight} 100px ${l.family}`;
            l.w100 = ctx.measureText(l.text).width + opts.spacing * 100 * (l.text.length - 1);
            l.cap100 = ctx.measureText('H').actualBoundingBoxAscent;
        }
        // One capital height for every line: the largest that lets the widest line fit
        const cap = Math.min(...lines.map(l => l.cap100 * maxW / l.w100));
        for (const l of lines) l.size = 100 * cap / l.cap100;
        const gap = cap * 0.3, stroke = cap * 0.16, top = H * opts.top;
        const base = lines.map((_, i) => top + stroke / 2 + cap * (i + 1) + gap * i);
        const layers = [
            { fill: opts.glow, opacity: 0.4, filter: 'url(#glow)' },                                        // glow
            { fill: '#000', stroke: '#000', sw: stroke, dx: cap * 0.06, dy: cap * 0.09, opacity: 0.85 },     // shadow
            { fill: 'url(#face)', stroke: opts.outline, sw: stroke },                                        // outline
            { fill: 'url(#face)' },                                                                          // face
        ];
        for (const L of layers) lines.forEach((l, i) => {
            const el = document.createElementNS(NS, 'text');
            el.textContent = l.text;
            const set = (k, v) => el.setAttribute(k, v);
            set('x', W / 2 + (L.dx || 0)); set('y', base[i] + (L.dy || 0));
            set('font-family', l.family); set('font-weight', l.weight); set('font-size', l.size);
            set('letter-spacing', opts.spacing * l.size); set('fill', L.fill);
            if (L.stroke) { set('stroke', L.stroke); set('stroke-width', L.sw); set('stroke-linejoin', 'round'); set('paint-order', 'stroke'); }
            if (L.filter) set('filter', L.filter);
            if (L.opacity) set('opacity', L.opacity);
            g.appendChild(el);
        });
        const bb = g.getBBox();
        const bottom = base[base.length - 1] + stroke / 2 + cap * 0.09;
        return { size: `${W}x${H}`, cap: Math.round(cap), capShare: +(cap / H).toFixed(3), bottomShare: +(bottom / H).toFixed(3),
            left: Math.round(bb.x), right: Math.round(bb.x + bb.width), widthShare: +(bb.width / W).toFixed(2) };
    }, { W, H, lines, opts });
    console.log(JSON.stringify(report));
    if (report.capShare < 0.1) console.warn('warning: capitals under a tenth of the height; raise --width or use a narrower font');
    if (report.left < 0 || report.right > W) console.warn('warning: the title runs off the picture');
    await page.screenshot({ path: outPath, clip: { x: 0, y: 0, width: W, height: H } });
    console.log('saved', outPath);
} finally {
    // A headless Edge can hang on close: don't wait for it
    await Promise.race([browser.close(), new Promise(r => setTimeout(r, 3000))]);
}
process.exit(0);
