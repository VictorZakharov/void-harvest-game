/**
 * Biome obstacles: a seeded layout of solid props (boulders, trees, crags,
 * mesas, cacti), ground zones (ice, quicksand) and look-only decor, plus the
 * collision field every mover asks. Pure logic, no three.js: the same seed
 * gives the same layout on every peer, and tests run it under Node.
 *
 * Positions are world-space centres (x, y) on the 4500x4500 field; radii are
 * collision radii. Entities anchor top-left, so callers pass centres.
 */

import { CANVAS_WIDTH, CANVAS_HEIGHT } from '../constants.js';

/** Players spawn at the centre: keep this much clear around it. */
export const CENTER_CLEAR = 460;
/** Keep solids this far from the world edge. */
export const EDGE_CLEAR = 90;
/** Minimum walkable gap between two solids (enemies are up to 40 wide). */
export const MIN_GAP = 110;

/** Slide factor on ice: share of last tick's velocity kept. */
export const ICE_GRIP = 0.022;
/** Speed multiplier inside quicksand (players and enemies). */
export const QUICKSAND_SLOW = 0.55;

/** mulberry32: small, fast, good enough for layout. */
export function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** A fresh 32-bit seed for a run. */
export function newSeed() {
    return (Math.random() * 4294967296) >>> 0;
}

const W = CANVAS_WIDTH;
const H = CANVAS_HEIGHT;
const CX = W / 2;
const CY = H / 2;

function farFromCenter(x, y, r, clear = CENTER_CLEAR) {
    const dx = x - CX, dy = y - CY;
    return Math.sqrt(dx * dx + dy * dy) > clear + r;
}

/** Samples round the arena's edge (boundaryOf). */
export const BOUNDARY_SAMPLES = 512;

/**
 * The arena's edge for a run: a wobbly rounded square round the field's centre, its radius sampled at
 * BOUNDARY_SAMPLES even angles, never past the field's square (a lake shore, a forest's edge or a canyon's
 * cliffs in place of a drawn line). The same seed gives the same edge on every peer.
 * @returns {{cx: number, cy: number, radii: Float32Array}}
 */
export function boundaryOf(seed, biomeId = null) {
    const rand = rng((seed ^ 0x51ED270B) >>> 0);
    // Broad lobes, then bays and headlands, then a ragged fringe (a few broad waves left long, nearly straight
    // runs of shore: "straight lines are boring")
    const waves = [[2, 90], [3, 140], [4, 110], [5, 90], [6, 70], [7, 80], [9, 60], [11, 55], [13, 45], [16, 35], [19, 30], [23, 22], [29, 16], [37, 11], [47, 7]]
        .map(([k, amp]) => ({ k, a: amp * (0.4 + rand() * 0.6), p: rand() * 6.283 }));
    const radii = new Float32Array(BOUNDARY_SAMPLES);
    for (let i = 0; i < BOUNDARY_SAMPLES; i++) {
        const th = (i / BOUNDARY_SAMPLES) * Math.PI * 2;
        const c = Math.abs(Math.cos(th)), sn = Math.abs(Math.sin(th));
        const square = 2000 / Math.pow(c ** 4 + sn ** 4, 0.25); // a rounded square, most of the field
        let r = square;
        for (const w of waves) r += w.a * Math.sin(w.k * th + w.p);
        radii[i] = Math.min(r, (W / 2 - 40) / Math.max(c, sn));
    }
    const b = { cx: CX, cy: CY, radii };
    if (biomeId === 'neutral') addSpits(b, seed);
    return b;
}

/**
 * The plains lake's spits: tongues of mud reaching out into the water, in the edge itself so the player walks out
 * on them (drawn only, they stopped him on dry mud at an unseen line). b.spit keeps each sample's share, so the
 * view can keep the grass's edge where it was while the mud and water move out.
 */
function addSpits(b, seed) {
    const rand = rng((seed ^ 0x2C1B3C6D) >>> 0);
    const field = (ks) => {
        const w = ks.map(k => ({ k, p: rand() * 6.283, a: 0.5 + rand() * 0.5 }));
        const tot = w.reduce((s, x) => s + x.a, 0);
        return th => 0.5 + 0.5 * w.reduce((s, x) => s + x.a * Math.sin(x.k * th + x.p), 0) / tot;
    };
    const big = field([7, 9, 12]), small = field([19, 23, 31]);
    const ss = (x, a, c) => { const t = Math.min(1, Math.max(0, (x - a) / (c - a))); return t * t * (3 - 2 * t); };
    const n = b.radii.length;
    b.spit = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const th = (i / n) * Math.PI * 2, c = Math.abs(Math.cos(th)), sn = Math.abs(Math.sin(th));
        const want = 85 * ss(big(th), 0.55, 0.85) + 35 * ss(small(th), 0.5, 0.8);
        const r = Math.min(b.radii[i] + want, (W / 2 - 40) / Math.max(c, sn));
        b.spit[i] = Math.max(0, r - b.radii[i]);
        b.radii[i] = r;
    }
}

/** The edge's radius at angle `th` (radians), between samples. */
export function boundaryRadius(b, th) {
    const n = b.radii.length;
    let f = (th / (Math.PI * 2)) * n;
    f = ((f % n) + n) % n;
    const i = Math.floor(f), t = f - i;
    return b.radii[i] + (b.radii[(i + 1) % n] - b.radii[i]) * t;
}

/** Whether a circle at (x, y) of radius r lies inside the edge, `pad` in from it. */
export function insideBoundary(b, x, y, r, pad = 0) {
    const dx = x - b.cx, dy = y - b.cy;
    return Math.sqrt(dx * dx + dy * dy) + r + pad < boundaryRadius(b, Math.atan2(dy, dx));
}

/**
 * Builds one biome's layout.
 * @param {string} biomeId 'neutral' | 'snow' | 'desert'
 * @param {number} seed 32-bit run seed
 * @returns {{solids: Array, zones: Array, decor: Array}}
 */
export function generateLayout(biomeId, seed) {
    const rand = rng(seed ^ 0x9E3779B9);
    const boundary = boundaryOf(seed, biomeId);
    // A prop keeps a walkable gap to the edge every way round, not only along the line to the centre (a bay of
    // the jagged shore could close behind it into a sealed pocket)
    const insideEdges = (x, y, r) => {
        if (!insideBoundary(boundary, x, y, r, EDGE_CLEAR)) return false;
        for (let k = 0; k < 16; k++) {
            const a = (k / 16) * Math.PI * 2;
            if (!insideBoundary(boundary, x + Math.cos(a) * (r + MIN_GAP), y + Math.sin(a) * (r + MIN_GAP), 0)) return false;
        }
        return true;
    };
    const solids = [];
    const zones = [];
    const decor = [];
    const between = (a, b) => a + rand() * (b - a);

    /** Places a solid if it keeps the gap rule; group members may sit closer. */
    const tryPlace = (s, groupGap = MIN_GAP) => {
        if (!insideEdges(s.x, s.y, s.r) || !farFromCenter(s.x, s.y, s.r)) return false;
        // Nothing stands in a quicksand pit or on a frozen pond (a pine or rock in the middle of a pond made no sense)
        for (const z of zones) {
            if (Math.hypot(z.x - s.x, z.y - s.y) < z.r + s.r + 20) return false;
        }
        for (const o of solids) {
            const gap = (o.group !== undefined && o.group === s.group) ? groupGap : MIN_GAP;
            const dx = o.x - s.x, dy = o.y - s.y;
            const need = o.r + s.r + gap;
            if (dx * dx + dy * dy < need * need) return false;
        }
        solids.push(s);
        return true;
    };

    const scatter = (count, make, tries = 40) => {
        let placed = 0;
        for (let i = 0; i < count; i++) {
            for (let t = 0; t < tries; t++) {
                if (tryPlace(make())) { placed++; break; }
            }
        }
        return placed;
    };

    const point = () => ({ x: between(EDGE_CLEAR, W - EDGE_CLEAR), y: between(EDGE_CLEAR, H - EDGE_CLEAR) });

    const zone = (count, kind, rMin, rMax) => {
        for (let i = 0; i < count; i++) {
            for (let t = 0; t < 30; t++) {
                const p = point();
                const r = between(rMin, rMax);
                if (!insideEdges(p.x, p.y, r * 0.5) || !farFromCenter(p.x, p.y, r, CENTER_CLEAR - 120)) continue;
                if (zones.some(z => Math.hypot(z.x - p.x, z.y - p.y) < z.r + r + 60)) continue;
                zones.push({ x: p.x, y: p.y, r, kind, rot: rand() * Math.PI * 2 });
                break;
            }
        }
    };

    const sprinkle = (count, kinds) => {
        for (let i = 0; i < count; i++) {
            const p = point();
            if (!insideBoundary(boundary, p.x, p.y, 0, 30)) continue; // none in the lake or under the cliffs
            if (zones.some(z => Math.hypot(z.x - p.x, z.y - p.y) < z.r)) continue; // none on a pit or on ice
            // nor under a solid (a mound inside a pine showed when the pine was cut away)
            if (solids.some(o => Math.hypot(o.x - p.x, o.y - p.y) < o.r + 12)) continue;
            const kind = kinds[Math.floor(rand() * kinds.length)];
            const s = between(0.7, 1.4), rot = rand() * Math.PI * 2;
            // logs keep apart (two laid across each other passed through one another)
            if (kind === 'log' && decor.some(d => d.kind === 'log' && Math.hypot(d.x - p.x, d.y - p.y) < 90)) continue;
            decor.push({ x: p.x, y: p.y, kind, s, rot });
        }
    };

    let group = 0;
    if (biomeId === 'snow') {
        // Ice first, so the solids placed after keep off it.
        zone(12, 'ice', 120, 230); // (up to 320 covered half the screen and read as a tiled floor)
        scatter(26, () => ({ ...point(), r: between(42, 80), kind: 'boulder', h: 0, rot: rand() * 6.283, snow: true }));
        // Groves of snowy pines: a few trunks close together.
        for (let gI = 0; gI < 9; gI++) {
            const c = point();
            const n = 3 + Math.floor(rand() * 4);
            group++;
            for (let k = 0; k < n; k++) {
                for (let t = 0; t < 12; t++) {
                    const a = rand() * 6.283, d = between(40, 170);
                    if (tryPlace({ x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d, r: 20, kind: 'pine', h: between(105, 150), rot: rand() * 6.283, group }, 70)) break;
                }
            }
        }
        sprinkle(220, ['mound', 'shard']);
        // what pokes through and lies under the snow, and a few traces of people and animals
        sprinkle(650, ['drygrass', 'drygrass', 'drygrass', 'shrub', 'shrub', 'snowlog', 'stump', 'tracks', 'tracks']);
        sprinkle(24, ['fence', 'campfire']);
    } else if (biomeId === 'desert') {
        zone(10, 'quicksand', 130, 220);
        scatter(10, () => ({ ...point(), r: between(95, 140), kind: 'mesa', h: between(70, 110), rot: rand() * 6.283 }));
        scatter(20, () => ({ ...point(), r: between(40, 68), kind: 'rock', h: 0, rot: rand() * 6.283 }));
        scatter(38, () => ({ ...point(), r: 16, kind: 'cactus', h: between(95, 140), rot: rand() * 6.283 }));
        sprinkle(160, ['bones', 'pebble']);
    } else {
        // Plains: boulders and groves of broad-leaf trees, some felled to stumps (marble columns had no
        // reason to stand in open grassland)
        scatter(32, () => ({ ...point(), r: between(32, 60), kind: 'boulder', h: 0, rot: rand() * 6.283 }));
        for (let gI = 0; gI < 7; gI++) {
            const c = point();
            const n = 4 + Math.floor(rand() * 5);
            group++;
            for (let k = 0; k < n; k++) {
                const a = rand() * 6.283, d = between(30, 200);
                const stump = rand() < 0.3;
                tryPlace({ x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d, r: between(20, 26), kind: 'tree', h: stump ? between(18, 30) : between(95, 135), rot: rand() * 6.283, group }, MIN_GAP);
            }
        }
        // (no tufts: the real grass round the players took their place, and their flat-shaded cones read as black splats)
        sprinkle(380, ['pebble', 'pebble', 'flowers', 'flowers', 'bush', 'log']);
    }

    return { solids, zones, decor, boundary };
}

const CELL = 256;

/**
 * Spatial lookup over a layout's solids and zones. One active field at a
 * time (setActiveField); movers read it through activeField().
 */
export class ObstacleField {
    constructor(layout) {
        this.solids = layout.solids;
        this.zones = layout.zones;
        this.decor = layout.decor;
        this.boundary = layout.boundary || null;
        this.cols = Math.ceil(W / CELL);
        this.rows = Math.ceil(H / CELL);
        this.grid = new Array(this.cols * this.rows);
        this.zoneGrid = new Array(this.cols * this.rows);
        this.maxR = 0;
        for (const s of this.solids) {
            this._insert(this.grid, s, s.r + 40);
            if (s.r > this.maxR) this.maxR = s.r;
        }
        for (const z of this.zones) this._insert(this.zoneGrid, z, z.r);
        // Reused results: these run for every mover every tick, so no garbage
        this._hit = { x: 0, y: 0, hit: false };
        this._dir = { dx: 0, dy: 0 };
        this._stamp = 0;
        this.ice = this.zones.filter(z => z.kind === 'ice');
        this.quicksand = this.zones.filter(z => z.kind === 'quicksand');
    }

    _insert(grid, o, reach) {
        const c0 = Math.max(0, Math.floor((o.x - reach) / CELL));
        const c1 = Math.min(this.cols - 1, Math.floor((o.x + reach) / CELL));
        const r0 = Math.max(0, Math.floor((o.y - reach) / CELL));
        const r1 = Math.min(this.rows - 1, Math.floor((o.y + reach) / CELL));
        for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
                const k = r * this.cols + c;
                (grid[k] || (grid[k] = [])).push(o);
            }
        }
    }

    _cell(grid, x, y) {
        const c = Math.floor(x / CELL), r = Math.floor(y / CELL);
        if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return null;
        return grid[r * this.cols + c] || null;
    }

    /**
     * Pushes a circle out of every solid it overlaps.
     * @returns {{x:number, y:number, hit:boolean}} the corrected centre (a
     *   reused object: read it before the next call)
     */
    resolveCircle(x, y, rad) {
        const out = this._hit;
        let hit = false;
        // the arena's edge first: back in along the line to the centre
        const b = this.boundary;
        if (b) {
            const dx = x - b.cx, dy = y - b.cy;
            const d = Math.sqrt(dx * dx + dy * dy);
            const lim = boundaryRadius(b, Math.atan2(dy, dx)) - rad;
            if (d > lim && d > 1e-6) {
                x = b.cx + (dx / d) * lim;
                y = b.cy + (dy / d) * lim;
                hit = true;
            }
        }
        const list = this._cell(this.grid, x, y);
        if (!list) { out.x = x; out.y = y; out.hit = hit; return out; }
        for (let pass = 0; pass < 2; pass++) {
            for (const s of list) {
                const dx = x - s.x, dy = y - s.y;
                const min = s.r + rad;
                const d2 = dx * dx + dy * dy;
                if (d2 >= min * min) continue;
                const d = Math.sqrt(d2);
                if (d > 1e-6) {
                    x = s.x + (dx / d) * min;
                    y = s.y + (dy / d) * min;
                } else {
                    x = s.x + min; // dead centre: push east
                }
                hit = true;
            }
        }
        out.x = x; out.y = y; out.hit = hit;
        return out;
    }

    /** The solid a point (shot) is inside, or null. */
    solidAt(x, y, pad = 0) {
        const list = this._cell(this.grid, x, y);
        if (!list) return null;
        for (const s of list) {
            const dx = x - s.x, dy = y - s.y;
            const r = s.r + pad;
            if (dx * dx + dy * dy < r * r) return s;
        }
        return null;
    }

    /**
     * The first solid a shot's path from (x0, y0) to (x1, y1) enters, or
     * null: sampled every 10 units so fast shots don't skip thin cacti.
     * @returns {{x:number, y:number, solid:Object}|null}
     */
    segmentHit(x0, y0, x1, y1) {
        const dx = x1 - x0, dy = y1 - y0;
        const n = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy) / 10));
        for (let i = 1; i <= n; i++) {
            const x = x0 + (dx * i) / n, y = y0 + (dy * i) / n;
            const s = this.solidAt(x, y);
            if (s) return { x, y, solid: s };
        }
        return null;
    }

    /** The ground zone kind under a point ('ice' | 'quicksand'), or null. */
    zoneAt(x, y) {
        const list = this._cell(this.zoneGrid, x, y);
        if (!list) return null;
        for (const z of list) {
            const dx = x - z.x, dy = y - z.y;
            if (dx * dx + dy * dy < z.r * z.r) return z.kind;
        }
        return null;
    }

    /**
     * Turns a chase direction around the nearest solid in the way.
     * Deterministic: same inputs, same answer on every peer.
     * @param {number} x mover centre
     * @param {number} y
     * @param {number} dx unit direction to the target
     * @param {number} dy
     * @param {number} rad mover radius
     * @param {number} targetDist distance to the target (ignore solids past it)
     * @returns {{dx:number, dy:number}} unit direction (a reused object)
     */
    steer(x, y, dx, dy, rad, targetDist = Infinity) {
        const look = 150;
        let best = null;
        let bestAlong = Infinity;
        let bestLat = 0;
        // Look in the cells the probe passes through (start, middle, end);
        // a stamp marks solids already weighed this call
        const stamp = ++this._stamp;
        const out = this._dir;
        for (let f = 0; f <= 1; f += 0.5) {
            const list = this._cell(this.grid, x + dx * look * f, y + dy * look * f);
            if (!list) continue;
            for (const s of list) {
                if (s._seen === stamp) continue;
                s._seen = stamp;
                const ox = s.x - x, oy = s.y - y;
                const along = ox * dx + oy * dy;
                if (along <= -s.r || along > look + s.r || along > targetDist) continue;
                const lat = ox * -dy + oy * dx; // + means the solid is to the left
                const clear = s.r + rad + 14;
                if (Math.abs(lat) >= clear) continue;
                if (along < bestAlong) {
                    bestAlong = along;
                    best = s;
                    bestLat = lat;
                }
            }
        }
        out.dx = dx; out.dy = dy;
        if (!best) return out;
        // Turn away from the side the solid is on; harder the closer it is.
        const clear = best.r + rad + 14;
        const away = bestLat >= 0 ? -1 : 1; // solid on the left: veer right
        const near = 1 - Math.max(0, bestAlong) / (look + best.r);
        const push = Math.min(1, (1 - Math.abs(bestLat) / clear) * 0.6 + near * 0.9);
        // Left of travel is (-dy, dx); away flips it to the free side.
        const px = -dy * away, py = dx * away;
        let nx = dx * (1 - push) + px * push;
        let ny = dy * (1 - push) + py * push;
        const len = Math.sqrt(nx * nx + ny * ny) || 1;
        out.dx = nx / len;
        out.dy = ny / len;
        return out;
    }

    /** Moves a point out of solids (spawn points, landing drops). */
    clearPoint(x, y, rad) {
        const r = this.resolveCircle(x, y, rad);
        return { x: r.x, y: r.y };
    }
}

let active = null;

/** The field movers collide with, or null when no run is on. */
export function activeField() {
    return active;
}

export function setActiveField(field) {
    active = field;
}
