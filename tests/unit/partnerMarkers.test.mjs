// Off-screen partner arrows (js/ui/PartnerMarkers.js): where a teammate out of view is pinned on the screen's
// edge, and which way the arrow points.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgePoint, cssColor, covers, layoutSide, sideOf, EDGE_INSET } from '../../js/ui/PartnerMarkers.js';

const rect = { left: 0, top: 0, right: 1280, bottom: 720 };

test('a partner on screen gets no arrow', () => {
    assert.equal(edgePoint(640, 360, rect, EDGE_INSET).offscreen, false);
    assert.equal(edgePoint(100, 100, rect, EDGE_INSET).offscreen, false);
});

test('a partner off to one side is pinned on that side, the arrow pointing at them', () => {
    const right = edgePoint(3000, 360, rect, EDGE_INSET);
    assert.equal(right.offscreen, true);
    assert.ok(Math.abs(right.x - (1280 - EDGE_INSET)) < 1e-6);
    assert.ok(Math.abs(right.y - 360) < 1e-6);
    assert.ok(Math.abs(right.angle) < 1e-9, 'points right');
    const up = edgePoint(640, -900, rect, EDGE_INSET);
    assert.ok(Math.abs(up.y - EDGE_INSET) < 1e-6);
    assert.ok(Math.abs(up.angle + Math.PI / 2) < 1e-9, 'points up');
});

test('a partner off a corner is pinned where the line from the centre leaves the screen, inside the inset', () => {
    for (const [px, py] of [[5000, 5000], [-4000, 300], [700, 9000], [-50, -60], [1500, 700]]) {
        const at = edgePoint(px, py, rect, EDGE_INSET);
        assert.equal(at.offscreen, true, `${px},${py}`);
        assert.ok(at.x >= EDGE_INSET - 1e-6 && at.x <= 1280 - EDGE_INSET + 1e-6, `x ${at.x}`);
        assert.ok(at.y >= EDGE_INSET - 1e-6 && at.y <= 720 - EDGE_INSET + 1e-6, `y ${at.y}`);
        // on the same line from the centre as the partner
        const a = Math.atan2(at.y - 360, at.x - 640);
        assert.ok(Math.abs(a - at.angle) < 1e-9);
        // on the inset box's edge
        const onEdge = Math.abs(at.x - EDGE_INSET) < 1e-6 || Math.abs(at.x - (1280 - EDGE_INSET)) < 1e-6
            || Math.abs(at.y - EDGE_INSET) < 1e-6 || Math.abs(at.y - (720 - EDGE_INSET)) < 1e-6;
        assert.ok(onEdge, `${at.x},${at.y} on the edge`);
    }
});

test('colours stored as numbers read as CSS', () => {
    assert.equal(cssColor(0xff8800), '#ff8800');
    assert.equal(cssColor(0x0000ff), '#0000ff');
    assert.equal(cssColor('#abcdef'), '#abcdef');
    assert.equal(cssColor(undefined), '#44ccff');
});

const box = (it) => ({ left: it.at.x - it.hw, right: it.at.x + it.hw, top: it.at.y - it.hh, bottom: it.at.y + it.hh });
const touch = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const items = (side, xs, half = 22) => xs.map((v, i) => ({
    id: i, hw: half, hh: half,
    at: side === 'right' ? { x: 1280 - EDGE_INSET, y: v } : { x: v, y: side === 'top' ? EDGE_INSET : 720 - EDGE_INSET }
}));

test('arrows on one edge stack side by side in the order they point, centred where they point; canary: one alone stays put', () => {
    const list = items('bottom', [600, 610, 590]);
    layoutSide(list, 'bottom', rect, EDGE_INSET, []);
    const byId = list.slice().sort((a, b) => a.id - b.id);
    // in the order they point: 590 (id 2), 600 (id 0), 610 (id 1)
    assert.ok(byId[2].at.x < byId[0].at.x && byId[0].at.x < byId[1].at.x, list.map(i => i.at.x).join());
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(!touch(box(byId[i]), box(byId[j])), `${i} and ${j} apart`);
    // as a group, tight, around where they point, all on the edge
    assert.ok(Math.abs(byId[0].at.x - 600) < 1, `the middle one where the group points (${byId[0].at.x})`);
    assert.ok(byId[1].at.x - byId[2].at.x < 4 * 22 + 2 * 6 + 1, 'no wider than it must be');
    assert.ok(list.every(i => i.at.y === 720 - EDGE_INSET));
    const alone = items('bottom', [300]);
    layoutSide(alone, 'bottom', rect, EDGE_INSET, []);
    assert.deepEqual(alone[0].at, { x: 300, y: 720 - EDGE_INSET });
});

test('a group over a panel slides a short way along the edge past it; past a wide bar it drops in under it instead', () => {
    const minimap = { left: 1080, top: 10, right: 1270, bottom: 240 };
    const list = items('right', [200, 220]);
    layoutSide(list, 'right', rect, EDGE_INSET, [minimap]);
    for (const it of list) assert.ok(!touch(box(it), minimap), `clear of the minimap (${it.at.x},${it.at.y})`);
    assert.ok(list.every(it => it.at.x === 1280 - EDGE_INSET), 'still on the edge');
    // a top bar much wider than a short slide: the arrows stay where they point, under it
    const bar = { left: 300, top: 0, right: 980, bottom: 60 };
    const top = items('top', [620, 640]);
    layoutSide(top, 'top', rect, EDGE_INSET, [bar]);
    for (const it of top) assert.ok(!touch(box(it), bar), `clear of the bar (${it.at.x},${it.at.y})`);
    assert.ok(top.every(it => it.at.y > bar.bottom && it.at.x > 560 && it.at.x < 700), top.map(i => `${i.at.x},${i.at.y}`).join(' '));
});

test('which side a pinned point is on, and the way in from it', () => {
    assert.deepEqual(sideOf(EDGE_INSET, 300, rect, EDGE_INSET), { side: 'left', inward: [1, 0] });
    assert.deepEqual(sideOf(1280 - EDGE_INSET, 300, rect, EDGE_INSET), { side: 'right', inward: [-1, 0] });
    assert.deepEqual(sideOf(600, EDGE_INSET, rect, EDGE_INSET), { side: 'top', inward: [0, 1] });
    assert.deepEqual(sideOf(600, 720 - EDGE_INSET, rect, EDGE_INSET), { side: 'bottom', inward: [0, -1] });
});
