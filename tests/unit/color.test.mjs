// Online player colours (js/net/util.js cleanColor): only '#rrggbb' passes, as sent in a lobby hello.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanColor } from '../../js/net/util.js';

test('a chosen colour is kept as lower-case #rrggbb; anything else is no choice', () => {
    assert.equal(cleanColor('#FF55DD'), '#ff55dd');
    assert.equal(cleanColor('#00ffff'), '#00ffff');
    for (const bad of [undefined, null, '', 'red', '#fff', '#12345g', '#1234567', 'url(x)', 0x00ffff, '#00ffff;background:red']) {
        assert.equal(cleanColor(bad), '', String(bad));
    }
});
