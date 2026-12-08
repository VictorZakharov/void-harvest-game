import { CANVAS_WIDTH, CANVAS_HEIGHT } from '../constants.js';
import { rng, boundaryRadius } from './obstacles.js';

/**
 * The plains' gentle swells: a height over the field, in world units, for the look only (movement, collisions and
 * shots stay on the flat field, so co-op and the layout are unchanged). Built per run from the run's seed (every
 * peer gets the same), as overlapping round swells and hollows, eased to nothing toward the field's edge so the
 * lake's shore stays level. Sampled from a grid (cheap enough for every enemy, shot and drop each frame).
 * Everything drawn standing on the ground adds groundH at its own spot; off the plains it is 0 everywhere.
 */

const CELL = 25;
const PAD = 300;
const N = Math.ceil((Math.max(CANVAS_WIDTH, CANVAS_HEIGHT) + PAD * 2) / CELL) + 1;
let grid = null;

/** The field span (x and y alike) the swells can reach: groundH is 0 outside it in every run. */
export const TERRAIN_SPAN = { min: -PAD, max: (N - 1) * CELL - PAD };

/** Swells for this biome and run (the plains only), inside this boundary. */
export function setTerrain(biomeId, seed, boundary) {
    grid = null;
    if (biomeId !== 'neutral') return;
    const rand = rng((seed ^ 0x7E44A1C3) >>> 0);
    const bumps = [];
    for (let i = 0; i < 46; i++) {
        bumps.push({
            x: rand() * CANVAS_WIDTH, y: rand() * CANVAS_HEIGHT,
            r: 160 + rand() * 280,
            a: (rand() < 0.55 ? 1 : -1) * (6 + rand() * 9), // (3..8 read as flat even from low down)
        });
    }
    // each swell adds itself only to the cells it covers (in doubles, in the same order as cell by cell,
    // so the heights are the same to the bit): every cell against every swell was most of the Start click's terrain cost
    const sum = new Float64Array(N * N);
    const cell = (v) => (v + PAD) / CELL;
    for (const b of bumps) {
        const i0 = Math.max(0, Math.ceil(cell(b.x - b.r))), i1 = Math.min(N - 1, Math.floor(cell(b.x + b.r)));
        const j0 = Math.max(0, Math.ceil(cell(b.y - b.r))), j1 = Math.min(N - 1, Math.floor(cell(b.y + b.r)));
        for (let j = j0; j <= j1; j++) {
            const dy = j * CELL - PAD - b.y;
            for (let i = i0; i <= i1; i++) {
                const dx = i * CELL - PAD - b.x, q = (dx * dx + dy * dy) / (b.r * b.r);
                if (q < 1) { const u = 1 - q; sum[j * N + i] += b.a * u * u * u; }
            }
        }
    }
    const g = new Float32Array(N * N);
    const ss = (e0, e1, v) => { const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    for (let k = 0; k < N * N; k++) {
        let h = sum[k];
        if (h === 0) continue;
        if (boundary) {
            // level toward the edge: flat for the shore's band, then easing in over 250 units
            const dx = (k % N) * CELL - PAD - boundary.cx, dy = Math.floor(k / N) * CELL - PAD - boundary.cy;
            const left = boundaryRadius(boundary, Math.atan2(dy, dx)) - Math.hypot(dx, dy);
            h *= ss(120, 370, left);
        }
        g[k] = h;
    }
    grid = g;
}

/** The ground's height at field point (x, y) (three.js x, z). */
export function groundH(x, y) {
    if (!grid) return 0;
    let fx = (x + PAD) / CELL, fy = (y + PAD) / CELL;
    if (fx < 0 || fy < 0 || fx >= N - 1 || fy >= N - 1) return 0;
    const i = fx | 0, j = fy | 0, tx = fx - i, ty = fy - j, k = j * N + i;
    const a = grid[k], b = grid[k + 1], c = grid[k + N], d = grid[k + N + 1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

/** Whether this run's ground has any swells (only then do meshes need lifting). */
export function hasTerrain() {
    return grid !== null;
}
