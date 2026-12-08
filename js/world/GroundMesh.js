import * as THREE from 'three';
import { groundH, hasTerrain } from './terrain.js';

/**
 * The ground: a square of GROUND_SIZE units centred on the field's corner, in the plane's own frame (x, y,
 * facing +z; the mesh lies down by a turn of -90 degrees round x, so local (x, y) is field (x, -y)).
 *
 * Where the swells can reach (field -300 to 5000, both ways) it is a right-triangulated irregular network:
 * the square halved into right triangles again and again, each split only where the plain triangle would sit
 * more than MAX_ERROR off groundH (a triangle's error counts its children's, so the halves on either side of
 * an edge split together and no cracks open). The plains' swells get small triangles where they bend and big
 * ones where they don't; the flat biomes get two. The rest of the square is two flat quads (their edges meet
 * the network's at height 0, where the swells have eased to nothing). A grid of 75-unit cells drew 9.3k
 * triangles in every biome and stood the plains 2.5 units off groundH; one of 31 drew 205k.
 *
 * UVs are those of a plane of GROUND_SIZE: u = (x + size/2) / size, the same as the field's edge band uses
 * (ObstacleView). Made again for each run's swells (game.applyTerrain).
 */
export const GROUND_SIZE = 10000;
const MAX_ERROR = 0.5; // world units off groundH along the halvings (a node inside a big triangle can sit up to about 0.6 off)
const SPLITS = 8; // the network's finest cells: 2^SPLITS across the square
const MIN = -300, MAX = GROUND_SIZE / 2; // the square the swells can reach, in field units

export function groundGeometry() {
    const S = 1 << SPLITS, size = S + 1, cell = (MAX - MIN) / S;
    const h = new Float32Array(size * size);
    if (hasTerrain()) for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) h[j * size + i] = groundH(MIN + i * cell, MIN + j * cell);

    // every triangle with a midpoint on its long side, a level at a time (a = hypotenuse's start, b its end,
    // c the right angle; a triangle's children are (c, a, m) and (b, c, m), m the hypotenuse's middle)
    const levels = [new Int16Array([0, 0, S, S, S, 0, S, S, 0, 0, 0, S])];
    for (;;) {
        const up = levels[levels.length - 1], n = up.length / 6;
        if (Math.abs(up[0] - up[2]) <= 1 && Math.abs(up[1] - up[3]) <= 1) { levels.pop(); break; } // a cell's diagonal: no midpoint
        const next = new Int16Array(n * 12);
        for (let t = 0, o = 0, q = 0; t < n; t++, o += 6, q += 12) {
            const ax = up[o], ay = up[o + 1], bx = up[o + 2], by = up[o + 3], cx = up[o + 4], cy = up[o + 5];
            const mx = (ax + bx) >> 1, my = (ay + by) >> 1;
            next[q] = cx; next[q + 1] = cy; next[q + 2] = ax; next[q + 3] = ay; next[q + 4] = mx; next[q + 5] = my;
            next[q + 6] = bx; next[q + 7] = by; next[q + 8] = cx; next[q + 9] = cy; next[q + 10] = mx; next[q + 11] = my;
        }
        levels.push(next);
    }
    // each midpoint's error: its own, and its children's (finest first)
    const err = new Float32Array(size * size);
    for (let L = levels.length - 1; L >= 0; L--) {
        const tri = levels[L], last = L === levels.length - 1;
        for (let o = 0; o < tri.length; o += 6) {
            const ax = tri[o], ay = tri[o + 1], bx = tri[o + 2], by = tri[o + 3], cx = tri[o + 4], cy = tri[o + 5];
            const mx = (ax + bx) >> 1, my = (ay + by) >> 1, m = my * size + mx;
            let e = Math.abs((h[ay * size + ax] + h[by * size + bx]) / 2 - h[m]);
            if (!last) e = Math.max(e, err[((cy + ay) >> 1) * size + ((cx + ax) >> 1)], err[((by + cy) >> 1) * size + ((bx + cx) >> 1)]);
            if (e > err[m]) err[m] = e;
        }
    }

    // the triangles drawn: split while the midpoint's error is too much
    const pos = [], index = [], vertexOf = new Map();
    const vertex = (i, j) => {
        const k = j * size + i;
        let v = vertexOf.get(k);
        if (v === undefined) { v = pos.length / 3; pos.push(MIN + i * cell, -(MIN + j * cell), h[k]); vertexOf.set(k, v); }
        return v;
    };
    const emit = (a, b, c) => {
        // facing up (local +z): the z of (b - a) x (c - a)
        const z = (pos[b * 3] - pos[a * 3]) * (pos[c * 3 + 1] - pos[a * 3 + 1]) - (pos[b * 3 + 1] - pos[a * 3 + 1]) * (pos[c * 3] - pos[a * 3]);
        if (z >= 0) index.push(a, b, c); else index.push(a, c, b);
    };
    const stack = [[0, 0, S, S, S, 0, 0], [S, S, 0, 0, 0, S, 0]];
    while (stack.length) {
        const [ax, ay, bx, by, cx, cy, L] = stack.pop();
        const mx = (ax + bx) >> 1, my = (ay + by) >> 1;
        if (L < levels.length && err[my * size + mx] > MAX_ERROR) {
            stack.push([cx, cy, ax, ay, mx, my, L + 1], [bx, by, cx, cy, mx, my, L + 1]);
        } else emit(vertex(ax, ay), vertex(bx, by), vertex(cx, cy));
    }
    // the flat rest of the square: past field y = MIN (the whole width), and left of the network
    const half = GROUND_SIZE / 2;
    const quad = (x0, x1, y0, y1) => { // a field rectangle, flat
        const v = pos.length / 3;
        pos.push(x0, -y0, 0, x1, -y0, 0, x1, -y1, 0, x0, -y1, 0);
        emit(v, v + 1, v + 2); emit(v, v + 2, v + 3);
    };
    quad(-half, half, -half, MIN);
    quad(-half, MIN, MIN, MAX);

    // normals from groundH's slopes (the network's own faces would facet the light), UVs as one plane
    const n = pos.length / 3, nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    for (let v = 0; v < n; v++) {
        const x = pos[v * 3], y = -pos[v * 3 + 1];
        const dx = (groundH(x + cell, y) - groundH(x - cell, y)) / (2 * cell);
        const dy = (groundH(x, y - cell) - groundH(x, y + cell)) / (2 * cell); // along local y, against field y
        const l = Math.hypot(dx, dy, 1);
        nor[v * 3] = -dx / l; nor[v * 3 + 1] = -dy / l; nor[v * 3 + 2] = 1 / l;
        uv[v * 2] = (pos[v * 3] + half) / GROUND_SIZE; uv[v * 2 + 1] = (pos[v * 3 + 1] + half) / GROUND_SIZE;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(index);
    geo.computeBoundingSphere();
    return geo;
}
