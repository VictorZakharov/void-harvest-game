// Whether a script drives the page (js/automation.js), asked of a navigator the test hands in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAutomated } from '../../js/automation.js';

test('a browser that says webdriver is automated', () => {
    assert.equal(isAutomated({ webdriver: true }), true);
});

test('a player\'s browser is not', () => {
    assert.equal(isAutomated({ webdriver: false }), false);
    assert.equal(isAutomated({}), false, 'an engine without the property');
});

test('only a real true counts, and no navigator is not automated', () => {
    for (const webdriver of [1, 'true', {}, null, undefined]) assert.equal(isAutomated({ webdriver }), false, String(webdriver));
    assert.equal(isAutomated(null), false);
    assert.equal(isAutomated(undefined), isAutomated(globalThis.navigator), 'the page\'s own navigator by default');
});
