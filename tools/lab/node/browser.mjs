// The lab's browser: headless and muted, drawing on the machine's own GPU through ANGLE (Direct3D 11 on
// Windows), never SwiftShader, whose frames take about a second and time nothing real. Vsync and the
// frame-rate limit off, so a frame's time is its own cost, not the screen's rate.
import { chromium } from 'playwright-core';
import os from 'node:os';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PAGE_SCRIPT = readFileSync(fileURLToPath(new URL('../page/lab.js', import.meta.url)), 'utf8');

export function gpuArgs() {
    const args = ['--mute-audio', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'];
    if (process.platform === 'win32') args.unshift('--use-angle=d3d11');
    return args;
}

/** Runs the lab and every browser it starts below normal priority: the owner works at this PC meanwhile. */
export function lowerPriority() {
    try { os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed: run as is */ }
}

/** `1920x1080@1` → {width, height, ratio} */
export function parseScreen(text) {
    const m = /^(\d+)x(\d+)(?:@([\d.]+))?$/.exec(text || '');
    if (!m) throw new Error(`--screen wants WxH@ratio, got ${text}`);
    return { width: +m[1], height: +m[2], ratio: m[3] ? +m[3] : 1 };
}

export async function launch() {
    const channel = process.env.LAB_BROWSER || 'msedge';
    return chromium.launch({ channel, headless: true, args: gpuArgs() });
}

/**
 * A page of the game at `url`, booted to its menu, with the lab's page side installed.
 * @returns {Promise<{page, errors: string[], gpu: string}>}
 */
export async function openGame(browser, url, screen) {
    const context = await browser.newContext({
        viewport: { width: screen.width, height: screen.height },
        deviceScaleFactor: screen.ratio,
        serviceWorkers: 'block'
    });
    await context.addInitScript(PAGE_SCRIPT);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
    await page.goto(url);
    try {
        await page.waitForFunction(() => window.game && window.game.ui && window.__lab, null, { timeout: 90000 });
    } catch (e) {
        // a page that never boots says why in its own errors: name them, not just the timeout
        const seen = await page.evaluate(() => ({ game: !!window.game, ui: !!(window.game && window.game.ui), lab: !!window.__lab })).catch(() => null);
        throw new Error(`the game never booted at ${url} (${JSON.stringify(seen)}): ${errors.slice(0, 5).join(' | ') || 'no page errors'}`);
    }
    const gpu = await page.evaluate(() => window.__lab.gpu());
    if (/swiftshader|llvmpipe|software/i.test(gpu)) {
        throw new Error(`the page draws in software (${gpu}): no real GPU, timings would be worthless`);
    }
    // what the game really draws at: the browser may not give the size asked for
    const drawn = await page.evaluate(() => {
        const gl = window.__lab.gl();
        const t = window.game.rendering.composer && window.game.rendering.composer.renderTarget1;
        return { w: gl.drawingBufferWidth, h: gl.drawingBufferHeight, tw: t ? t.width : 0, th: t ? t.height : 0, css: `${innerWidth}x${innerHeight}@${devicePixelRatio}` };
    });
    return { page, context, errors, gpu, drawn };
}
