// The ground's mesh (js/world/GroundMesh.js): two triangles where the ground is flat, within 0.75 of groundH
// at every node where the plains' swells bend (it splits at 0.5 along its halvings; a node inside a big triangle
// can sit a little further off; the lab's look holds the drawn ground to 1), and whole (no cracks), with a canary for each check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groundGeometry, GROUND_SIZE } from '../../js/world/GroundMesh.js';
import { setTerrain, groundH } from '../../js/world/terrain.js';
import { boundaryOf } from '../../js/world/obstacles.js';

const MIN = -300, MAX = GROUND_SIZE / 2;

/** The mesh's height at field (x, y): its triangle under the point, by barycentric weights (local x, y = field x, -y). */
function drawnAt(geo, x, y) {
    const P = geo.attributes.position.array, I = geo.index.array, px = x, py = -y;
    for (let t = 0; t < I.length; t += 3) {
        const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
        const d = (P[b + 1] - P[c + 1]) * (P[a] - P[c]) + (P[c] - P[b]) * (P[a + 1] - P[c + 1]);
        const wa = ((P[b + 1] - P[c + 1]) * (px - P[c]) + (P[c] - P[b]) * (py - P[c + 1])) / d;
        const wb = ((P[c + 1] - P[a + 1]) * (px - P[c]) + (P[a] - P[c]) * (py - P[c + 1])) / d;
        const wc = 1 - wa - wb;
        if (wa >= -1e-9 && wb >= -1e-9 && wc >= -1e-9) return wa * P[a + 2] + wb * P[b + 2] + wc * P[c + 2];
    }
    return NaN;
}

/** Edges used by one triangle only, off the square's outline and off the lines the network meets the flat quads on. */
function cracks(index, P) {
    const count = new Map();
    for (let t = 0; t < index.length; t += 3) {
        for (const [u, v] of [[index[t], index[t + 1]], [index[t + 1], index[t + 2]], [index[t + 2], index[t]]]) {
            const k = u < v ? `${u},${v}` : `${v},${u}`;
            count.set(k, (count.get(k) || 0) + 1);
        }
    }
    const onSeam = (i) => {
        const x = P[i * 3], y = -P[i * 3 + 1], half = GROUND_SIZE / 2;
        return [x, y].some(c => Math.abs(Math.abs(c) - half) < 1e-6 || Math.abs(c - MIN) < 1e-6);
    };
    let n = 0;
    for (const [k, c] of count) {
        if (c !== 1) continue;
        const [u, v] = k.split(',').map(Number);
        const ux = P[u * 3], uy = P[u * 3 + 1], vx = P[v * 3], vy = P[v * 3 + 1];
        // an outline edge lies along one seam line: both ends on it, on the same line
        const same = (Math.abs(ux - vx) < 1e-6 || Math.abs(uy - vy) < 1e-6) && onSeam(u) && onSeam(v);
        if (!same) n++;
    }
    return n;
}

test('flat ground is two triangles and two quads', () => {
    setTerrain('snow', 4242, null);
    const g = groundGeometry();
    assert.equal(g.index.count / 3, 6);
    assert.equal(cracks(g.index.array, g.attributes.position.array), 0);
});

test('the plains: within 0.75 of groundH at the nodes, no cracks', () => {
    for (const seed of [4242, 7, 99]) {
        setTerrain('neutral', seed, boundaryOf(seed, 'neutral'));
        const g = groundGeometry();
        const tris = g.index.count / 3;
        assert.ok(tris > 500 && tris < 20000, `seed ${seed}: ${tris} triangles`);
        let worst = 0;
        const cell = (MAX - MIN) / 256;
        for (let j = 0; j <= 256; j += 3) for (let i = 0; i <= 256; i += 3) {
            const x = MIN + i * cell, y = MIN + j * cell;
            worst = Math.max(worst, Math.abs(drawnAt(g, x, y) - groundH(x, y)));
        }
        assert.ok(worst <= 0.75, `seed ${seed}: ${worst.toFixed(3)} off groundH`);
        assert.equal(cracks(g.index.array, g.attributes.position.array), 0, `seed ${seed}: cracks`);
        // canary: one triangle taken out of the middle opens a crack the check must see
        const holed = Array.from(g.index.array);
        holed.splice(Math.floor(tris / 2) * 3, 3);
        assert.ok(cracks(holed, g.attributes.position.array) > 0, 'canary: a hole went unseen');
    }
    setTerrain('snow', 0, null);
});

test('canary: the height check sees a ground left flat under the swells', () => {
    setTerrain('snow', 4242, null);
    const flat = groundGeometry();
    setTerrain('neutral', 4242, boundaryOf(4242, 'neutral'));
    let worst = 0;
    for (let x = 500; x < 4000; x += 97) for (let y = 500; y < 4000; y += 97) worst = Math.max(worst, Math.abs(drawnAt(flat, x, y) - groundH(x, y)));
    assert.ok(worst > 0.75, 'canary: a flat ground read as on the swells');
    setTerrain('snow', 0, null);
});
