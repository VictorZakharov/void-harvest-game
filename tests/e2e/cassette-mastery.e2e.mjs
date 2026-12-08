// Cassette's Mastery trophy end to end: picking one skill on the level-up screen until its top level,
// in the Cassette build with the stand-in SDK of cassette-setup.mjs. In a file of its own only because
// it is the longest Cassette test, so tests/e2e/run.mjs runs it beside the others.
//
//   npm run test:e2e -- cassette           (Edge; E2E_BROWSER=chrome for Chrome)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open, calls } from './cassette-setup.mjs';

test('Mastery: picking one skill on the level-up screen until its top level', { timeout: 300000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        await page.click('#start-btn');
        await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 30000 });
        const picks = [];
        for (let i = 0; i < 30; i++) {
            // A real level-up: the XP to the next level, through the item manager's callback as a gem's pickup does
            await page.evaluate(() => {
                const g = window.game, p = g.player;
                p.addXP(p.xpToLevel - p.xp);
                g.itemManager.callbacks.onLevelUp(p);
            });
            await page.waitForSelector('#levelup-modal:not(.hidden) #skill-choices .skill-option', { state: 'visible', timeout: 15000 });
            await page.waitForTimeout(700); // the cards' entrance
            // The card of the skill furthest up its ladder (one-level Extra Choice is no ladder)
            const cards = await page.$$eval('#skill-choices .skill-option', els => els.map((el, i) => ({
                i, name: el.querySelector('h3').textContent,
                level: Number((el.querySelector('.skill-level') || {}).textContent || 0),
            })));
            const pick = cards.filter(c => c.name !== 'Extra Choice').sort((a, b) => b.level - a.level)[0];
            const before = (await calls(page, 'unlock')).filter(c => c[1] === 'mastery').length;
            assert.equal(before, 0, `no Mastery before a skill is at its top (picks: ${JSON.stringify(picks)})`);
            await page.click(`#skill-choices .skill-option:nth-child(${pick.i + 1})`);
            picks.push(`${pick.name} ${pick.level + 1}`);
            await page.waitForFunction(() => window.game.state === 'playing'
                && window.game.ui.dom.levelupModal.classList.contains('hidden'), null, { timeout: 15000 });
            if (pick.level + 1 === 3) break;
        }
        await page.waitForFunction(() => window.__fake.calls.some(c => c[0] === 'unlock' && c[1] === 'mastery'), null, { timeout: 5000 });
        assert.match(picks.at(-1), / 3$/, picks.join(', '));
        const tracked = (await calls(page, 'track')).filter(c => c[1] === 'skill_pick');
        assert.equal(tracked.length, picks.length, 'each pick is an event');
        assert.equal(tracked.at(-1)[2].level, 3);
        await page.waitForSelector('#trophy-toast.show', { timeout: 5000 });
        assert.match(await page.textContent('#trophy-toast'), /Mastery/);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});
