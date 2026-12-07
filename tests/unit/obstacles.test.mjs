import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateLayout, ObstacleField, CENTER_CLEAR, EDGE_CLEAR, boundaryOf, boundaryRadius, insideBoundary } from '../../js/world/obstacles.js';
import { CANVAS_WIDTH as W, CANVAS_HEIGHT as H } from '../../js/constants.js';

const BIOMES = ['neutral', 'snow', 'desert'];
const SEEDS = [1, 42, 12345, 0xdeadbeef, 987654321];

test('same seed gives the same layout; another seed differs', () => {
    for (const b of BIOMES) {
        const a = generateLayout(b, 777);
        assert.deepEqual(generateLayout(b, 777), a);
        assert.notDeepEqual(generateLayout(b, 778).solids, a.solids);
    }
});

test('each biome has its own props and zones', () => {
    const kinds = b => new Set(generateLayout(b, 42).solids.map(s => s.kind));
    assert.deepEqual([...kinds('neutral')].sort(), ['boulder', 'tree']);
    assert.deepEqual([...kinds('snow')].sort(), ['boulder', 'pine']);
    assert.deepEqual([...kinds('desert')].sort(), ['cactus', 'mesa', 'rock']);
    assert.equal(generateLayout('neutral', 42).zones.length, 0);
    assert.ok(generateLayout('snow', 42).zones.every(z => z.kind === 'ice'));
    assert.ok(generateLayout('desert', 42).zones.every(z => z.kind === 'quicksand'));
    for (const b of BIOMES) assert.ok(generateLayout(b, 42).solids.length >= 25, b);
});

test('nothing stands or lies in a pond or a pit, nor decor under a prop', () => {
    for (const b of BIOMES) for (const seed of SEEDS) {
        const { solids, zones, decor } = generateLayout(b, seed);
        for (const z of zones) {
            for (const s of solids) assert.ok(Math.hypot(z.x - s.x, z.y - s.y) >= z.r + s.r, `${b}/${seed}: a ${s.kind} in a ${z.kind}`);
            for (const d of decor) assert.ok(Math.hypot(z.x - d.x, z.y - d.y) >= z.r, `${b}/${seed}: ${d.kind} in a ${z.kind}`);
        }
        for (const s of solids) for (const d of decor) assert.ok(Math.hypot(s.x - d.x, s.y - d.y) >= s.r, `${b}/${seed}: ${d.kind} under a ${s.kind}`);
    }
});

test('the spawn centre and the edges stay clear', () => {
    for (const b of BIOMES) for (const seed of SEEDS) {
        for (const s of generateLayout(b, seed).solids) {
            assert.ok(Math.hypot(s.x - W / 2, s.y - H / 2) > CENTER_CLEAR + s.r, `${b}/${seed} centre`);
            assert.ok(s.x - s.r > EDGE_CLEAR && s.y - s.r > EDGE_CLEAR && s.x + s.r < W - EDGE_CLEAR && s.y + s.r < H - EDGE_CLEAR, `${b}/${seed} edge`);
        }
    }
});

test('no walkable pocket is sealed off (flood fill for a 40 px enemy)', () => {
    const step = 20, rad = 22;
    const cols = Math.floor(W / step), rows = Math.floor(H / step);
    for (const b of BIOMES) for (const seed of SEEDS) {
        const field = new ObstacleField(generateLayout(b, seed));
        const free = new Uint8Array(cols * rows);
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
            const x = c * step + step / 2, y = r * step + step / 2;
            free[r * cols + c] = field.solidAt(x, y, rad) || !insideBoundary(field.boundary, x, y, rad) ? 0 : 1;
        }
        const start = Math.floor(rows / 2) * cols + Math.floor(cols / 2);
        assert.equal(free[start], 1);
        const seen = new Uint8Array(cols * rows);
        const q = [start];
        seen[start] = 1;
        while (q.length) {
            const k = q.pop();
            const c = k % cols, r = (k / cols) | 0;
            for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const nc = c + dc, nr = r + dr;
                if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
                const n = nr * cols + nc;
                if (free[n] && !seen[n]) { seen[n] = 1; q.push(n); }
            }
        }
        let sealed = 0;
        for (let i = 0; i < free.length; i++) if (free[i] && !seen[i]) sealed++;
        assert.equal(sealed, 0, `${b}/${seed}: ${sealed} cells unreachable`);
    }
});

test('the natural edge: the same per seed, inside the field, most of it, and everything inside it', () => {
    for (const seed of SEEDS) {
        const b = boundaryOf(seed);
        assert.deepEqual(boundaryOf(seed), b);
        let area = 0;
        for (let i = 0; i < b.radii.length; i++) {
            const th = (i / b.radii.length) * Math.PI * 2, r = b.radii[i];
            const x = b.cx + Math.cos(th) * r, y = b.cy + Math.sin(th) * r;
            assert.ok(x >= 0 && x <= W && y >= 0 && y <= H, `${seed}: edge past the field at ${i}`);
            assert.ok(r > CENTER_CLEAR + 900, `${seed}: edge too near the centre`);
            area += (r * r * Math.PI) / b.radii.length;
        }
        const share = area / (W * H);
        assert.ok(share > 0.7 && share < 0.95, `${seed}: ${share.toFixed(2)} of the field`);
        for (const biome of BIOMES) {
            const l = generateLayout(biome, seed), lb = boundaryOf(seed, biome);
            assert.deepEqual(l.boundary, lb);
            // the plains lake's spits only reach out past the shared edge, never in
            for (let i = 0; i < b.radii.length; i++) assert.ok(lb.radii[i] >= b.radii[i] - 1e-3, `${biome}/${seed}: edge pulled in at ${i}`);
            if (biome === 'neutral') assert.ok(Math.max(...lb.spit) > 40, `${seed}: no spits on the lake`);
            const b2 = lb;
            for (const s of l.solids) assert.ok(insideBoundary(b2, s.x, s.y, s.r, EDGE_CLEAR - 1), `${biome}/${seed} solid past the edge`);
            for (const d of l.decor) assert.ok(insideBoundary(b2, d.x, d.y, 0), `${biome}/${seed} decor past the edge`);
        }
    }
    assert.notDeepEqual(boundaryOf(1).radii, boundaryOf(2).radii);
});

test('resolveCircle keeps a mover inside the edge', () => {
    const b = boundaryOf(42);
    const field = new ObstacleField({ solids: [], zones: [], decor: [], boundary: b });
    for (const th of [0, 1, 2.5, 4, 5.5]) {
        const R = boundaryRadius(b, th);
        const r = field.resolveCircle(b.cx + Math.cos(th) * (R + 300), b.cy + Math.sin(th) * (R + 300), 20);
        assert.ok(r.hit);
        assert.ok(Math.abs(Math.hypot(r.x - b.cx, r.y - b.cy) - (R - 20)) < 1, `at ${th}`);
        const inside = field.resolveCircle(b.cx + Math.cos(th) * (R - 100), b.cy + Math.sin(th) * (R - 100), 20);
        assert.ok(!inside.hit);
    }
});

test('resolveCircle pushes a mover out of a solid', () => {
    const field = new ObstacleField({ solids: [{ x: 1000, y: 1000, r: 60, kind: 'boulder' }], zones: [], decor: [] });
    const r = field.resolveCircle(1030, 1000, 15);
    assert.ok(r.hit);
    assert.ok(Math.abs(Math.hypot(r.x - 1000, r.y - 1000) - 75) < 1e-6);
    assert.equal(field.resolveCircle(1200, 1000, 15).hit, false);
});

test('zones and shots are found by point', () => {
    const field = new ObstacleField({ solids: [{ x: 500, y: 500, r: 40, kind: 'rock' }], zones: [{ x: 900, y: 900, r: 150, kind: 'ice' }], decor: [] });
    assert.equal(field.zoneAt(950, 950), 'ice');
    assert.equal(field.zoneAt(1100, 1100), null);
    assert.ok(field.solidAt(520, 500));
    assert.equal(field.solidAt(560, 500), null);
});

/** Walks a chaser toward a target with steer + resolve, as Enemy.update does. */
function chase(field, from, to, rad, speed = 2, ticks = 3000) {
    let x = from.x, y = from.y;
    for (let t = 0; t < ticks; t++) {
        const dx = to.x - x, dy = to.y - y;
        const d = Math.hypot(dx, dy);
        if (d < rad + 10) return t;
        const s = field.steer(x, y, dx / d, dy / d, rad, d);
        x += s.dx * speed; y += s.dy * speed;
        const r = field.resolveCircle(x, y, rad);
        x = r.x; y = r.y;
    }
    return -1;
}

test('a chaser steers round a boulder straight in its way', () => {
    const field = new ObstacleField({ solids: [{ x: 1000, y: 1000, r: 85, kind: 'boulder' }], zones: [], decor: [] });
    const t = chase(field, { x: 700, y: 1000 }, { x: 1300, y: 1000 }, 18);
    assert.ok(t > 0 && t < 450, `took ${t} ticks`);
});

test('a chaser reaches the centre from anywhere in real layouts', () => {
    for (const b of BIOMES) {
        const field = new ObstacleField(generateLayout(b, 4242));
        let stuck = 0;
        for (let i = 0; i < 24; i++) {
            const a = (i / 24) * Math.PI * 2;
            const from = field.clearPoint(W / 2 + Math.cos(a) * 1900, H / 2 + Math.sin(a) * 1900, 18);
            if (chase(field, from, { x: W / 2, y: H / 2 }, 18, 2, 4000) < 0) stuck++;
        }
        assert.ok(stuck <= 1, `${b}: ${stuck}/24 chasers stuck`);
    }
});

test('a fast shot cannot skip a thin cactus', () => {
    const field = new ObstacleField({ solids: [{ x: 1000, y: 1000, r: 16, kind: 'cactus' }], zones: [], decor: [] });
    // 40 units a tick: neither end point is inside the cactus
    assert.equal(field.solidAt(980, 1000), null);
    assert.equal(field.solidAt(1020, 1000), null);
    const hit = field.segmentHit(980, 1000, 1020, 1000);
    assert.ok(hit && hit.solid.kind === 'cactus');
    assert.ok(hit.x < 1000, 'stops on the near side');
    assert.equal(field.segmentHit(980, 1040, 1020, 1040), null);
});

test('nothing stands or lies in a quicksand pit', () => {
    for (const seed of SEEDS) {
        const { solids, zones, decor } = generateLayout('desert', seed);
        for (const z of zones) {
            for (const s of solids) assert.ok(Math.hypot(z.x - s.x, z.y - s.y) >= z.r + s.r, `${seed}: ${s.kind} in a pit`);
            for (const d of decor) assert.ok(Math.hypot(z.x - d.x, z.y - d.y) >= z.r, `${seed}: ${d.kind} in a pit`);
        }
    }
});
