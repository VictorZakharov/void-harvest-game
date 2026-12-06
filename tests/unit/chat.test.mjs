// The party's chat (js/net/chatRules.mjs, js/net/chat.js), after Last
// Stand's: lines are cleaned, held to 5 a sender in 5 s by the game that
// sends and every game that hears, and kept to the newest 50.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT, cleanChat, ChatBurst, chatOnWire } from '../../js/net/chatRules.mjs';
import { ChatLog } from '../../js/net/chat.js';

test('cleanChat: no control or format characters, spaces one, trimmed, 200 whole characters', () => {
    assert.equal(cleanChat('  hi\n\tthere  '), 'hi there');
    assert.equal(cleanChat('a\u202eb\u200bc\u2028d'), 'a b c d', 'bidi override, zero-width space and line separator go');
    assert.equal(cleanChat('<b>x</b>'), '<b>x</b>', 'markup is kept as text (the panel never reads it as markup)');
    assert.equal(cleanChat('   \n '), '');
    assert.equal(cleanChat(42), '');
    assert.equal(cleanChat('x'.repeat(500)).length, CHAT.most);
    const rockets = cleanChat('🚀'.repeat(300));
    assert.equal(Array.from(rockets).length, CHAT.most, 'whole characters: no emoji cut in half');
    assert.ok(!/[\ud800-\udbff]$/.test(rockets));
});

test('ChatBurst: 5 in 5 s a sender, then one more as the oldest falls out', () => {
    const b = new ChatBurst();
    const said = [0, 100, 200, 300, 400, 500].map(t => b.allow('a', t));
    assert.deepEqual(said, [true, true, true, true, true, false]);
    assert.equal(b.allow('b', 500), true, 'each sender counts alone');
    assert.equal(b.allow('a', 4999), false);
    assert.equal(b.allow('a', 5000), true, 'the first fell out of the window');
});

test('chatOnWire: what the relay passes', () => {
    assert.equal(chatOnWire({ t: 'chat', text: 'hi' }), true);
    assert.equal(chatOnWire({ t: 'chat', text: '' }), false);
    assert.equal(chatOnWire({ t: 'chat', text: 1 }), false);
    assert.equal(chatOnWire({ t: 'chat', text: 'x'.repeat(CHAT.wireMost + 1) }), false);
});

test('ChatLog: our lines are checked; a teammate\'s are cleaned and held to the burst again', () => {
    let now = 0;
    const log = new ChatLog(() => now);
    const seen = [];
    log.onLine(l => seen.push(l));
    assert.equal(log.check('   ').result, 'empty');
    const results = [];
    for (let i = 0; i < 7; i++) results.push(log.check(`n${i}`).result);
    assert.deepEqual(results, ['sent', 'sent', 'sent', 'sent', 'sent', 'tooFast', 'tooFast']);
    // A teammate's flood: 5 shown
    const ann = { id: 'a', name: 'Ann', color: '#ff00ff' };
    for (let i = 0; i < 9; i++) log.heard(ann, `flood ${i}\n`);
    assert.equal(log.lines.filter(l => l.id === 'a').length, 5);
    assert.equal(log.lines[0].text, 'flood 0', 'cleaned');
    assert.equal(log.heard(ann, 'x'.repeat(CHAT.wireMost + 1)), null, 'longer than the wire allows: dropped unread');
    assert.equal(log.heard({ id: 'b', name: 'Bo' }, { text: 'not a string' }), null);
    // On Cassette: a second between our own lines
    now = 60000;
    assert.equal(log.check('one', 1000).result, 'sent');
    now += 500;
    assert.equal(log.check('two', 1000).result, 'tooFast');
    now += 600;
    assert.equal(log.check('two', 1000).result, 'sent');
    // The newest 50 kept
    for (let i = 0; i < 80; i++) log.note(`note ${i}`);
    assert.equal(log.lines.length, CHAT.keep);
    assert.equal(log.lines.at(-1).text, 'note 79');
    log.clear();
    assert.equal(log.lines.length, 0);
    assert.equal(seen.at(-1), null, 'listeners hear the clear');
});
