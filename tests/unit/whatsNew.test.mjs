// The What's new list (js/whatsNew.js): every line in its shape and sorted place, grouped by day, the count of unseen
// lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WHATS_NEW, parseLine, byDay, unseenCount, dayHeading } from '../../js/whatsNew.js';

/** What's wrong with a list, one message a problem: what CI's test reads. */
function problems(lines) {
    const out = [];
    const prs = new Set();
    let prev = null;
    for (const line of lines) {
        const e = parseLine(line);
        if (!e) { out.push(`not 'YYYY-MM-DD PR text': ${line}`); continue; }
        if (Number.isNaN(Date.parse(e.day))) out.push(`no such day: ${line}`);
        if (e.text.length > 80) out.push(`longer than 80 characters: ${line}`);
        if (/[<>]/.test(e.text)) out.push(`markup: ${line}`);
        if (prs.has(e.pr)) out.push(`PR ${e.pr} twice`);
        prs.add(e.pr);
        if (prev && (e.day < prev.day || (e.day === prev.day && e.pr < prev.pr))) out.push(`out of order: ${line}`);
        prev = e;
    }
    return out;
}

test('every line is in its shape, short, plain, once, and in its sorted place', () => {
    assert.deepEqual(problems(WHATS_NEW), []);
    assert.ok(WHATS_NEW.length > 0);
});

test('canary: the check fails a list with a line out of place or out of shape', () => {
    assert.equal(problems(['2026-12-10 70 b', '2026-12-09 71 a']).length, 1, 'an older day after a newer one');
    assert.equal(problems(['2026-12-10 71 b', '2026-12-10 70 a']).length, 1, 'a lower PR after a higher one, same day');
    assert.equal(problems(['2026-12-10 70 a', '2026-12-11 70 b']).length, 1, 'a PR twice');
    assert.equal(problems(['12/10 70 a']).length, 1, 'not the shape');
    assert.equal(problems(['2026-12-10 70 <b>bold</b>']).length, 1, 'markup');
});

test('days come newest first, and each day\'s lines newest PR first', () => {
    const days = byDay(['2026-12-09 61 a', '2026-12-10 69 b', '2026-12-10 71 c']);
    assert.deepEqual(days.map((d) => d.day), ['2026-12-10', '2026-12-09']);
    assert.deepEqual(days[0].items.map((i) => i.pr), [71, 69]);
});

test('the count is the lines whose PR wasn\'t seen', () => {
    const lines = ['2026-12-09 61 a', '2026-12-10 69 b', '2026-12-10 71 c'];
    assert.equal(unseenCount(lines, new Set()), 3, 'a first visit sees them all as new');
    assert.equal(unseenCount(lines, new Set([61, 69])), 1);
    assert.equal(unseenCount(lines, new Set([61, 69, 71, 5])), 0, 'a seen PR since cleared out of the list counts nothing');
});

test('a day reads as its calendar day in any time zone', () => {
    assert.equal(dayHeading('2026-12-12'), 'Saturday, December 12');
    assert.equal(dayHeading('2026-01-01'), 'Thursday, January 1');
});

