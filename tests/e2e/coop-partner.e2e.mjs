// Off-screen partners in online co-op (js/ui/PartnerMarkers.js): an arrow on the screen's edge for each teammate
// out of view, in their colour with their name, and a bigger red one beside the rescue banner when they are down.
// Real games in iframes of one headless page (coop-setup.mjs).
//
//   npm run test:e2e -- coop-partner
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, party, noErrors, T } from './coop-setup.mjs';

test('an off-screen partner gets an edge arrow pointing their way, none on screen; down, it grows red beside the banner', T, async () => {
    await party(['Host', 'Ann'], 'ping=60&jitter=10');
    const r = await run(async () => {
        H.godMode();
        H.noLevelUps();
        const host = H.W[0].game;
        const ann = H.W[1].game;
        const marks = (w) => [...w.document.querySelectorAll('.partner-marker')].map(el => {
            const b = el.getBoundingClientRect();
            const arrow = el.querySelector('.pm-arrow').getBoundingClientRect();
            return {
                player: el.dataset.player, down: el.classList.contains('down'), bannered: el.classList.contains('bannered'),
                name: el.querySelector('.pm-name').textContent, x: b.left, y: b.top, arrow: arrow.width,
                color: getComputedStyle(el.querySelector('.pm-body')).fill,
                vw: w.innerWidth, vh: w.innerHeight
            };
        });
        // Ann stands `dx` from the host, placed after each frame's own movement, on her own game
        const place = (dx) => H.step(40, () => {
            ann.player.x = host.players[0].x + dx;
            ann.player.y = host.players[0].y;
        });
        const out = {};
        await place(60);
        out.near = { host: marks(H.W[0]), ann: marks(H.W[1]) };
        await place(1600);
        out.right = { host: marks(H.W[0]), ann: marks(H.W[1]) };
        await place(-1600);
        out.left = { host: marks(H.W[0]) };

        // the host downs her copy (its blow-proofing lifted for her alone), far off
        const annOnHost = host.players[1];
        delete annOnHost.takeDamage;
        annOnHost.shieldActive = false;
        annOnHost.takeDamage(99999);
        annOnHost.takeDamage = () => false;
        await H.stepUntil(() => host.players[1].isDowned, 'Ann to be down on the host', 200);
        await place(1600);
        out.down = { host: marks(H.W[0]) };
        const banner = H.W[0].document.getElementById('downed-banner');
        const bb = banner.getBoundingClientRect();
        out.banner = { shown: banner.classList.contains('show'), text: banner.textContent.replace(/\s+/g, ' ').trim(),
            left: bb.left, right: bb.right, top: bb.top, bottom: bb.bottom, vw: H.W[0].innerWidth, vh: H.W[0].innerHeight };
        return out;
    });

    // close by: no arrows on either screen
    assert.deepEqual(r.near.host, [], 'no arrow for a partner on screen');
    assert.deepEqual(r.near.ann, []);

    // far off: one arrow each, for the other, on the screen's edge
    assert.equal(r.right.host.length, 1);
    const [h] = r.right.host;
    assert.equal(h.player, '1');
    assert.equal(h.name, 'Ann');
    assert.equal(h.down, false);
    const onEdge = (m) => Math.min(m.x, m.y, m.vw - m.x, m.vh - m.y) < 60;
    assert.ok(onEdge(h), `on the edge (${h.x},${h.y} of ${h.vw}x${h.vh})`);
    assert.equal(r.right.ann.length, 1);
    assert.equal(r.right.ann[0].name, 'Host');
    // Ann on the other side: the arrow moves across the screen
    const [l] = r.left.host;
    assert.ok(Math.hypot(l.x - h.x, l.y - h.y) > h.vw / 3, `the arrow follows her (${h.x},${h.y} → ${l.x},${l.y})`);
    // the host's and Ann's arrows point opposite ways, each at the other
    assert.ok(Math.hypot(r.right.ann[0].x - h.x, r.right.ann[0].y - h.y) > h.vw / 3);

    // down: bigger, red, and the banner beside it, whole on the screen
    const [d] = r.down.host;
    assert.equal(d.down, true);
    assert.equal(d.bannered, true);
    assert.equal(d.color, 'rgb(255, 59, 59)');
    assert.ok(d.arrow > h.arrow * 1.4, `bigger (${d.arrow} vs ${h.arrow})`);
    assert.ok(r.banner.shown);
    assert.match(r.banner.text, /Ann is down/i);
    assert.ok(r.banner.left >= 0 && r.banner.right <= r.banner.vw && r.banner.top >= 0 && r.banner.bottom <= r.banner.vh,
        `the banner is whole on screen (${JSON.stringify(r.banner)})`);
    // beside the arrow: its nearest point within a few arrow lengths
    const nx = Math.max(r.banner.left, Math.min(r.banner.right, d.x)), ny = Math.max(r.banner.top, Math.min(r.banner.bottom, d.y));
    assert.ok(Math.hypot(nx - d.x, ny - d.y) < 160, `the banner sits by the arrow (${Math.round(Math.hypot(nx - d.x, ny - d.y))} px)`);
    await noErrors();
});

test('the arrow points where the minimap does, in all eight directions (a partner behind the camera too)', T, async () => {
    await party(['Host', 'Ann'], 'ping=60&jitter=10');
    const r = await run(async () => {
        H.godMode();
        H.noLevelUps();
        const host = H.W[0].game;
        const ann = H.W[1].game;
        const out = [];
        for (let k = 0; k < 8; k++) {
            const a = k * Math.PI / 4;
            await H.step(40, () => {
                ann.player.x = host.players[0].x + Math.cos(a) * 1500;
                ann.player.y = host.players[0].y + Math.sin(a) * 1500;
            });
            const el = H.W[0].document.querySelector('.partner-marker');
            const arrow = el ? parseFloat(el.style.getPropertyValue('--pm-angle')) : null;
            // the minimap turns with the camera, so its marker for Ann points the way the screen does
            const pip = (host.minimap.pips || []).find(q => q.color === host.players[1].color);
            out.push({ k, arrow, pip: pip ? Math.atan2(pip.uy, pip.ux) : null });
        }
        return out;
    });
    for (const { k, arrow, pip } of r) {
        assert.ok(arrow !== null && pip !== null, `direction ${k}: an arrow (${arrow}) and a minimap marker (${pip})`);
        let d = Math.abs(arrow - pip) % (2 * Math.PI);
        if (d > Math.PI) d = 2 * Math.PI - d;
        assert.ok(d < Math.PI / 5, `direction ${k}: the arrow (${(arrow * 180 / Math.PI).toFixed(0)}°) points with the minimap (${(pip * 180 / Math.PI).toFixed(0)}°)`);
    }
    await noErrors();
});
