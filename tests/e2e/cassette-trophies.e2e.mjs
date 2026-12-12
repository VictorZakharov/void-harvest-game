// The start screen's Trophies (js/ui/Trophies.js) in the Cassette build, against the stand-in SDK: the button, the
// list by tier with what the player holds, hidden ones kept secret, and Sign in when signed out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open } from './cassette-setup.mjs';

const rows = (page) => page.$$eval('.tr-row:not(.tr-skeleton)', (els) => els.map((e) => ({
    title: e.querySelector('.tr-title').textContent,
    earned: e.classList.contains('earned'),
    side: (e.querySelector('.tr-side') || {}).textContent || '',
})));

test('signed in: the list shows every trophy by tier, the held ones earned, hidden ones secret', { timeout: 120000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        await page.evaluate(() => { window.__fake.unlocked['wave-3'] = true; window.__fake.unlocked.ghost = true; });
        assert.ok(await page.isVisible('#trophies-btn'), 'the Cassette build shows the button');
        await page.click('#trophies-btn');
        await page.waitForSelector('.tr-row:not(.tr-skeleton)', { timeout: 10000 });
        assert.ok(await page.isHidden('#start-screen'), 'the start screen steps aside');
        const all = await rows(page);
        assert.match(await page.textContent('#trophies-summary'), new RegExp(`2 of ${all.length} earned`, 'i'), 'every trophy listed');
        assert.deepEqual(await page.$$eval('.tr-tier h3 span:first-child', (els) => els.map((e) => e.textContent)),
            ['Getting started', 'Going further', 'The hardest', 'Hidden']);
        assert.ok(all.find((r) => r.title === 'First Steps').earned);
        assert.ok(all.find((r) => r.title === 'Ghost').earned, 'an earned hidden trophy shows its name');
        assert.ok(!all.some((r) => r.title === 'Glass Cannon'), 'an unearned hidden one keeps its name secret');
        assert.equal(all.filter((r) => r.title === 'Hidden trophy').length, 4);
        assert.match(await page.textContent('.tr-hidden .tr-tier-note'), /revealed when you earn them/);
        assert.ok(await page.isHidden('#trophies-signin'), 'signed in: no Sign in offer');
        await page.keyboard.press('Escape');
        assert.ok(await page.isHidden('#trophies-modal'), 'Escape closes it');
        assert.ok(await page.isVisible('#start-screen'));
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('signed out: kept trophies count, and Sign in sends them and fills the list', { timeout: 120000 }, async () => {
    const { ctx, page, errors } = await open({ signedIn: false });
    try {
        await page.evaluate(() => localStorage.setItem('vh_cassette_pending', JSON.stringify({ trophies: ['kills-100'], scores: {} })));
        await page.click('#trophies-btn');
        await page.waitForSelector('.tr-row:not(.tr-skeleton)', { timeout: 10000 });
        const kept = (await rows(page)).find((r) => r.title === 'Thinning the Herd');
        assert.ok(kept.earned && /sign in to send/i.test(kept.side), JSON.stringify(kept));
        assert.ok(await page.isVisible('#trophies-signin-btn'));
        await page.click('#trophies-signin-btn');
        await page.waitForFunction(() => window.__fake.unlocked['kills-100'] === true, null, { timeout: 10000 });
        await page.waitForFunction(() => document.getElementById('trophies-signin').classList.contains('hidden'), null, { timeout: 10000 });
        const sent = (await rows(page)).find((r) => r.title === 'Thinning the Herd');
        assert.ok(sent.earned && !/sign in/i.test(sent.side), 'sent: an earned day, not the pending note');
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});
