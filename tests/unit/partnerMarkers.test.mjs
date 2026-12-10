// Off-screen partner arrows (js/ui/PartnerMarkers.js): where a teammate out of view is pinned on the screen's
// edge, and which way the arrow points.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgePoint, cssColor, covers, slideClear, sideOf, EDGE_INSET } from '../../js/ui/PartnerMarkers.js';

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

test('an arrow over a HUD panel slides along the screen edge past it, staying on the edge; canary: clear, it stays', () => {
    const minimap = { left: 1080, top: 10, right: 1270, bottom: 240 };
    const at = edgePoint(5000, -400, rect, EDGE_INSET); // up and to the right: on the right edge, by the minimap
    assert.ok(covers(at.x, at.y, 22, 22, [minimap]), 'the edge point lies on the minimap');
    const moved = slideClear(at.x, at.y, rect, EDGE_INSET, 22, 22, [minimap]);
    assert.ok(!covers(moved.x, moved.y, 22, 22, [minimap]), `clear of it (${moved.x.toFixed(0)},${moved.y.toFixed(0)})`);
    // still on the screen's edge (the inset box's outline), not out in the middle
    const onEdge = Math.abs(moved.x - EDGE_INSET) < 1e-6 || Math.abs(moved.x - (1280 - EDGE_INSET)) < 1e-6
        || Math.abs(moved.y - EDGE_INSET) < 1e-6 || Math.abs(moved.y - (720 - EDGE_INSET)) < 1e-6;
    assert.ok(onEdge, `on the edge (${moved.x.toFixed(0)},${moved.y.toFixed(0)})`);
    // and the nearest such place: just past the panel, on the right side
    assert.equal(sideOf(moved.x, moved.y, rect, EDGE_INSET).side, 'right');
    assert.ok(moved.y > minimap.bottom && moved.y < minimap.bottom + 40, `just under the minimap (${moved.y})`);
    const free = edgePoint(-5000, 360, rect, EDGE_INSET);
    assert.deepEqual(slideClear(free.x, free.y, rect, EDGE_INSET, 22, 22, [minimap]), { x: free.x, y: free.y });
});

test('which side a pinned point is on, and the way in from it', () => {
    assert.deepEqual(sideOf(EDGE_INSET, 300, rect, EDGE_INSET), { side: 'left', inward: [1, 0] });
    assert.deepEqual(sideOf(1280 - EDGE_INSET, 300, rect, EDGE_INSET), { side: 'right', inward: [-1, 0] });
    assert.deepEqual(sideOf(600, EDGE_INSET, rect, EDGE_INSET), { side: 'top', inward: [0, 1] });
    assert.deepEqual(sideOf(600, 720 - EDGE_INSET, rect, EDGE_INSET), { side: 'bottom', inward: [0, -1] });
});
