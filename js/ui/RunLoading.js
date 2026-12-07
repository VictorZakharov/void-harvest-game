// The loading bar a run shows while it gets ready (ShaderWarmup.js
// warmUpShaders): the scene can't be drawn until then without stalling, so
// instead of a black screen the player sees what is being done and how far
// along it is.
//
// The warm-up reports its real progress (game.warmupProgress, each stage
// weighted by its usual time) and status (game.warmupStatus). The bar
// glides toward that progress every frame instead of jumping, so a stage
// finishing in a step (several shaders ready at once) or passed over (the
// lobby compiled them) still moves it smoothly: it eases toward the real
// progress but never faster than MAX_SPEED. When the run is ready the bar
// runs on to 100 % at that speed before the screen gives way.
//
// Behind it, the run's biome: its ground tile (TextureGenerator) drawn once
// at the start into two canvases, one dark and one lit, the lit one seen
// through a soft round mask that wanders like the game's cursor light,
// while the ground drifts slowly. With the biome's name and a tip.
//
// Updated from render3D every frame: transforms and text only, no CSS
// animation (a transform transition's first run cost a 50-60 ms frame).

/** How quickly the bar closes on the real progress (s): small, so it never trails far. */
const EASE_S = 0.08;

/** Least time between text changes (s): each one lays out and paints text (~1-2 ms), the bar doesn't. */
const TEXT_EVERY_S = 0.1;

/** Fastest the bar moves (bars per second): 1.7 % a frame at 144 Hz, no visible jump. */
export const MAX_SPEED = 2.5;

/** Tips under the bar (from the Survivor's Guide); `coop` ones only in co-op runs. */
export const LOADING_TIPS = [
    { text: 'Keep moving: circle the arena to bunch enemies up behind you, then turn and fire.' },
    { text: 'Shooters attack from range. Take them out before the melee swarm.' },
    { text: 'Each ice bullet slows you 15%, and the slows stack. Watch the ❄ count by your health.' },
    { text: 'Press SPACE for a Quick Freeze: a tactical pause with the battlefield still in view.' },
    { text: 'Q turns autoshoot on and off.' },
    { text: 'Right-drag to rotate the camera, scroll to zoom.' },
    { text: 'A new wave begins every 15 seconds, and enemies grow 10% stronger with each.' },
    { text: 'Fast enemies are fragile, but worth double XP.' },
    { text: 'XP orbs are pulled in when you get close: lead enemies through them to collect safely.' },
    { text: 'Health pickups are wasted at full health. Leave them for later.' },
    { text: 'Souls from your runs buy permanent upgrades between runs.' },
    { text: 'Rocks, trees and ruins stop shots both ways: duck behind one when shooters take aim.' },
    { text: 'Ice keeps you sliding after you let go; quicksand slows you and enemies alike.' },
    { text: 'Hold E (local P2: Right Ctrl) beside a downed teammate to revive them, before they bleed out.', coop: true },
    { text: 'XP is shared: the whole team levels up together.', coop: true }
];

/** Ground tile size on screen (px): about as large as the run shows it. Drawn at
 * exactly half its 512 px into the half-resolution backdrop: an uneven scale
 * showed a seam where the tile repeats. */
const GROUND_TILE_PX = 512;

/** How bright the lit ground is, on average (0..1), whatever the biome's tile. */
const LIT_LUMA = 0.42;

/** The unlit ground's brightness, relative to the lit one. */
const DARK = 0.22;

/** The backdrop's resolution relative to the screen (it's dark and soft). */
const GROUND_RES = 0.5;

/** How far the ground may drift (px each way) and how fast (px/s). */
const DRIFT_PAD = 60;
const DRIFT_SPEED = { x: 14, y: 6 };

export class RunLoading {
    constructor(doc = globalThis.document) {
        const el = doc ? doc.getElementById('run-loading') : null;
        this.el = el;
        this.fill = el ? el.querySelector('.run-loading-fill') : null;
        this.pct = el ? el.querySelector('.run-loading-pct') : null;
        this.status = el ? el.querySelector('.run-loading-status') : null;
        this.biome = el ? el.querySelector('.run-loading-biome') : null;
        this.tip = el ? el.querySelector('.run-loading-tip-text') : null;
        this.light = el ? el.querySelector('.run-loading-light') : null;
        this.dark = el ? el.querySelector('.run-loading-ground:not(.lit)') : null;
        this.lit = el ? el.querySelector('.run-loading-ground.lit') : null;
        this.shownAt = 0;
        this.phase = 0;
        this.lastTip = -1;
        this.shown = false;
        this.at = 0; // the bar shown, 0..1
        this.last = 0;
        this.drawn = { width: -1, pct: '', status: '', stage: '', textAt: 0 };
    }

    /**
     * Each frame: shows the bar while the run warms up, then runs it out.
     * @returns {boolean} whether the loading screen still covers the run
     */
    update(game, now = performance.now()) {
        if (!this.el) return false;
        const warming = !!game.warmingShaders;
        if (!warming && !this.shown) return false;
        if (!this.shown) {
            this.shown = true;
            this.at = 0;
            this.last = now;
            this.shownAt = now;
            this.endWarm();
            this.el.classList.remove('hidden');
        }
        this.moveBackdrop((now - this.shownAt) / 1000);
        const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
        this.last = now;
        const target = warming ? Math.min(1, Math.max(0, game.warmupProgress || 0)) : 1;
        const gap = Math.max(0, target - this.at);
        const step = warming ? gap * (1 - Math.exp(-dt / EASE_S)) : gap;
        this.at = Math.min(1, this.at + Math.min(step, MAX_SPEED * dt));
        this.draw(warming ? game.warmupStatus : null, now);
        if (!warming && this.at >= 1) this.hide();
        return this.shown;
    }

    /**
     * At a run's start, before the screen shows: the biome's name, a tip,
     * and its ground drawn into the backdrop (once: ~2 ms, then only moved).
     * @param {{ground?: HTMLCanvasElement, name?: string, coop?: boolean, random?: () => number}} run
     */
    prepare({ ground = null, name = '', coop = false, random = Math.random } = {}) {
        if (!this.el) return;
        if (this.biome) this.biome.textContent = name;
        if (this.tip) {
            const tips = LOADING_TIPS.filter(t => coop || !t.coop);
            let i = Math.floor(random() * tips.length);
            if (tips.length > 1 && i === this.lastTip) i = (i + 1) % tips.length;
            this.lastTip = i;
            this.tip.textContent = tips[i].text;
        }
        this.phase = random() * Math.PI * 2;
        this.drawGround(ground);
    }

    /** Draws the ground tile, tiled, into the dark and the lit canvas. */
    drawGround(ground) {
        if (!this.dark || !this.lit) return;
        // The screen's size (this one may be hidden: no size of its own)
        const box = this.el.parentElement || this.el;
        const w = box.clientWidth || 1280;
        const h = box.clientHeight || 720;
        const r = Math.round(Math.min(w, h) * 0.34);
        this.size = { w, h, r };
        if (this.light) this.light.style.width = this.light.style.height = `${r * 2}px`;
        const cw = Math.ceil((w + DRIFT_PAD * 2) * GROUND_RES);
        const ch = Math.ceil((h + DRIFT_PAD * 2) * GROUND_RES);
        // The light shows every biome about equally bright (the Plains tile is dark, the Tundra's light)
        const luma = ground ? tileLuma(ground) : LIT_LUMA;
        const gain = Math.min(2.5, Math.max(0.6, LIT_LUMA / Math.max(0.02, luma)));
        for (const [canvas, shade] of [[this.dark, Math.min(1, DARK * gain)], [this.lit, gain]]) {
            if (canvas.width !== cw || canvas.height !== ch) {
                canvas.width = cw;
                canvas.height = ch;
                canvas.style.width = `${w + DRIFT_PAD * 2}px`;
                canvas.style.height = `${h + DRIFT_PAD * 2}px`;
            }
            // On the CPU: drawn once, then shown as an image (a GPU canvas
            // would build GPU programs for the pattern at first draw)
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.fillStyle = '#000';
            ctx.fillRect(0, 0, cw, ch);
            if (ground && ground.width > 0) {
                ctx.fillStyle = ctx.createPattern(mirroredTile(ground, Math.round(GROUND_TILE_PX * GROUND_RES)), 'repeat');
                ctx.fillRect(0, 0, cw, ch);
            }
            if (shade > 1) {
                // Brighter: the ground added over itself
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = Math.min(1, shade - 1);
                ctx.drawImage(canvas, 0, 0);
                if (shade > 2) { ctx.globalAlpha = shade - 2; ctx.drawImage(canvas, 0, 0); }
                ctx.globalAlpha = 1;
                ctx.globalCompositeOperation = 'source-over';
            } else {
                ctx.fillStyle = `rgba(0, 0, 0, ${1 - shade})`;
                ctx.fillRect(0, 0, cw, ch);
            }
        }
    }

    /** The ground drifts; the light wanders over it on a slow loop. */
    moveBackdrop(t) {
        if (!this.light || !this.size) return;
        const { w, h, r } = this.size;
        const gx = -DRIFT_PAD + Math.min(DRIFT_PAD * 2, t * DRIFT_SPEED.x);
        const gy = -DRIFT_PAD + Math.min(DRIFT_PAD * 2, t * DRIFT_SPEED.y);
        const a = this.phase + t * 0.9;
        const lx = w / 2 + Math.cos(a) * w * 0.3 - r;
        const ly = h / 2 + Math.sin(a * 1.3) * h * 0.22 - r;
        const px = (v) => v.toFixed(2);
        this.dark.style.transform = `translate(${px(gx)}px, ${px(gy)}px)`;
        this.light.style.transform = `translate(${px(lx)}px, ${px(ly)}px)`;
        // The lit ground lines up with the dark one under the moving light
        this.lit.style.transform = `translate(${px(gx - lx)}px, ${px(gy - ly)}px)`;
    }

    draw(status, now) {
        const width = Math.round(this.at * 1000) / 1000;
        if (width !== this.drawn.width) {
            this.drawn.width = width;
            this.fill.style.transform = `scaleX(${width})`;
        }
        // The text a few times a second (the stage's name at once), and 100 % when it gets there
        const stage = status ? status.stage : 'ready';
        if (stage === this.drawn.stage && now - this.drawn.textAt < TEXT_EVERY_S * 1000 && this.at < 1) return;
        this.drawn.stage = stage;
        this.drawn.textAt = now;
        const pct = `${Math.floor(this.at * 100)}%`;
        if (pct !== this.drawn.pct) this.pct.textContent = this.drawn.pct = pct;
        let text = 'Ready';
        if (status) {
            text = status.label;
            if (status.count && status.total > 0) text += `  ${Math.min(status.done, status.total)} / ${status.total} ${status.count}`;
        }
        if (text !== this.drawn.status) this.status.textContent = this.drawn.status = text;
    }

    /**
     * In the menu: fades the loading screen in to 1 % and out, once, with
     * its bar part-filled, through a real opacity transition (the
     * browser runs it on the compositor, drawing the screen at full
     * opacity). The browser builds the GPU programs for its text, track and
     * bar layer then; the first run built them as its loading began (a
     * 37-50 ms frame, traced: Graphite "PerEdgeAAQuad + SolidColor").
     */
    warm() {
        const el = this.el;
        const win = el && el.ownerDocument && el.ownerDocument.defaultView;
        if (!win || this.shown || this.warming) return;
        this.warming = true;
        el.style.opacity = '0';
        el.classList.remove('hidden');
        // A width off the pixel grid, as while loading: its edge is drawn
        // antialiased (a whole-pixel edge is another GPU program)
        this.fill.style.transform = 'scaleX(0.4637)';
        this.pct.textContent = '50%';
        this.status.textContent = 'Building shaders  230 / 459 objects';
        // The backdrop too: its two images, the masked light, off-grid positions
        this.prepare({ name: 'Plains' });
        this.moveBackdrop(0.3137);
        win.requestAnimationFrame(() => win.requestAnimationFrame(() => {
            if (!this.warming) return;
            el.style.transition = 'opacity 0.3s linear';
            el.style.opacity = '0.01';
            this.warmTimer = win.setTimeout(() => this.endWarm(), 700);
        }));
    }

    endWarm() {
        if (!this.warming) return;
        this.warming = false;
        clearTimeout(this.warmTimer);
        this.el.style.transition = '';
        this.el.style.opacity = '';
        if (!this.shown) {
            this.el.classList.add('hidden');
            this.fill.style.transform = 'scaleX(0)';
        }
    }

    hide() {
        if (!this.shown) return;
        this.shown = false;
        this.el.classList.add('hidden');
        this.drawn = { width: -1, pct: '', status: '', stage: '', textAt: 0 };
        this.fill.style.transform = 'scaleX(0)';
    }
}

const mirrored = new WeakMap();

/**
 * The tile at `size` px, in a 2x2 block with its mirror images: seamless
 * whatever the tile (the ground tiles don't wrap cleanly, which the run's
 * lighting hides and a flat backdrop showed as lines). Kept per tile.
 */
function mirroredTile(tile, size) {
    const kept = mirrored.get(tile);
    if (kept && kept.width === size * 2) return kept;
    const c = tile.ownerDocument ? tile.ownerDocument.createElement('canvas') : document.createElement('canvas');
    c.width = c.height = size * 2;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    for (const [fx, fy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        ctx.setTransform(fx, 0, 0, fy, fx < 0 ? size * 2 : 0, fy < 0 ? size * 2 : 0);
        ctx.drawImage(tile, 0, 0, size, size);
    }
    mirrored.set(tile, c);
    return c;
}

const lumas = new WeakMap();

/** A tile's average brightness (0..1), from a sparse sample of its pixels (kept per tile). */
function tileLuma(canvas) {
    if (lumas.has(canvas)) return lumas.get(canvas);
    const luma = measureLuma(canvas);
    lumas.set(canvas, luma);
    return luma;
}

function measureLuma(canvas) {
    try {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let sum = 0;
        let n = 0;
        for (let i = 0; i < data.length; i += 4 * 97) {
            sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
            n++;
        }
        return n ? sum / n / 255 : LIT_LUMA;
    } catch (e) {
        return LIT_LUMA;
    }
}
