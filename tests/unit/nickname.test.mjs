// Online nicknames (js/net/nickname.js): cleaned, kept for the tab's session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanNickname, loadNickname, saveNickname, NICKNAME_MAX } from '../../js/net/nickname.js';

const memoryStore = () => {
    const m = new Map();
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
};

test('names are trimmed, folded, stripped of control and direction characters, and capped', () => {
    assert.equal(cleanNickname('  Ann   Lee  '), 'Ann Lee');
    assert.equal(cleanNickname('a\u0000b\u202ec\u200bd'), 'abcd');
    assert.equal(cleanNickname('x'.repeat(40)).length, NICKNAME_MAX);
    assert.equal(cleanNickname(null), '');
    assert.equal(cleanNickname(42), '42');
    assert.equal(cleanNickname('Zoë 🚀'), 'Zoë 🚀', 'letters and emoji stay');
    assert.equal(cleanNickname('a'.repeat(15) + '🚀🚀'), 'a'.repeat(15) + '🚀', 'an emoji at the cap is kept whole');
});

test('a saved name comes back in the same session; an empty one forgets it', () => {
    const store = memoryStore();
    assert.equal(loadNickname(store), '');
    assert.equal(saveNickname('  Bo ', store), 'Bo');
    assert.equal(loadNickname(store), 'Bo');
    assert.equal(saveNickname('   ', store), '');
    assert.equal(loadNickname(store), '');
});

test('storage that throws (blocked) does not break naming', () => {
    const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {} };
    assert.equal(loadNickname(broken), '');
    assert.equal(saveNickname('Cy', broken), 'Cy');
});
