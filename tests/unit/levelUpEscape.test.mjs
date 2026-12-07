// Esc / Space while a level-up choice is open (js/systems/GameInputSystem.js).
// The pick screen holds the game at state 'paused'; Esc used to read that
// as an ordinary pause and set the game back to 'playing' behind the open
// choice, so enemies moved (and killed) while the player was still picking.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.performance = globalThis.performance || { now: () => 0 };

const { GameInputSystem } = await import('../../js/systems/GameInputSystem.js');

function makeGame({ levelUpActive }) {
    const calls = [];
    const pauseModal = { hidden: true, classList: { contains: (c) => c === 'hidden' && pauseModal.hidden } };
    const game = {
        state: 'paused', // what showLevelUpScreen sets
        input: { escapePressed: false, spacePressed: false, keys: {}, mouseDown: false },
        ui: {
            isLevelUpActive: levelUpActive,
            dom: { pauseModal },
            showPauseScreen: () => { pauseModal.hidden = false; calls.push('showPause'); },
            hidePauseScreen: () => { pauseModal.hidden = true; calls.push('hidePause'); },
            showFrozenMessage: () => {},
            showStatusMessage: () => {}
        },
        metaProgress: {},
        saveMetaProgress: () => {},
        trainingMode: true
    };
    return { game, calls, sys: new GameInputSystem(game) };
}

test('Esc while the level-up pick screen is open keeps the game paused', () => {
    const { game, calls, sys } = makeGame({ levelUpActive: true });
    game.input.escapePressed = true;
    sys.update(7);
    assert.equal(game.state, 'paused');
    assert.equal(game.input.escapePressed, false, 'the press is consumed, not left latched');
    assert.deepEqual(calls, []);
});

test('Esc pressed repeatedly during a level-up never resumes play', () => {
    const { game, sys } = makeGame({ levelUpActive: true });
    for (let i = 0; i < 4; i++) {
        game.input.escapePressed = true;
        sys.update(7);
        assert.equal(game.state, 'paused');
    }
});

test('Space while the level-up pick screen is open does not freeze or resume', () => {
    const { game, sys } = makeGame({ levelUpActive: true });
    game.input.spacePressed = true;
    sys.update(7);
    assert.equal(game.state, 'paused');
});

test('without a level-up, Esc still toggles the pause menu', () => {
    const { game, calls, sys } = makeGame({ levelUpActive: false });
    game.state = 'playing';
    game.input.escapePressed = true;
    sys.update(7);
    assert.equal(game.state, 'paused');
    game.input.escapePressed = true;
    sys.update(7);
    assert.equal(game.state, 'playing');
    assert.deepEqual(calls, ['showPause', 'hidePause']);
});
