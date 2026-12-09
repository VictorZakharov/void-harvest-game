export class GameInputSystem {
    constructor(game) {
        this.game = game;
        this.input = game.input;
        this.ui = game.ui;

        // Freeze State Tracking
        this.manualFreeze = false;
        this.ignoreKeys = new Set();
        this.ignoreMouse = false;
    }

    update(dt) {
        // A level-up owns the screen from its first animation until the last
        // pick of the queue: swallow pause/freeze toggles. The pick screen
        // holds the game at state 'paused' — Esc read that as an ordinary
        // pause and resumed play behind the open choice — and between two
        // players' turns (local co-op) no animation is playing at all, so
        // the queue's own flag covers those gaps too
        const levelUpAnimating =
            (this.ui && this.ui.isLevelUpActive) ||
            (this.game.levelUpEffect && this.game.levelUpEffect.isPlaying()) ||
            (this.game.skillCardEffect && this.game.skillCardEffect.isPlaying()) ||
            (this.game.downedLevelUpDust && this.game.downedLevelUpDust.isPlaying());

        // 1. Toggle Pause (ESC)
        if (this.input.escapePressed) {
            this.input.escapePressed = false;
            if (!levelUpAnimating) this.togglePause();
        }

        // 2. Toggle Freeze (SPACE)
        if (this.input.spacePressed) {
            this.input.spacePressed = false;
            if (!levelUpAnimating) this.toggleFreeze();
        }

        // 3. Handle Frozen Logic
        if (this.game.state === 'frozen') {
            this.handleFrozenState();
        }

        // 4. Toggle Autoshoot (Q)
        if (!this.game.trainingMode && (this.input.keys['q'] || this.input.keys['Q'])) {
            if (!this.game.lastQ) {
                this.game.autoshootEnabled = !this.game.autoshootEnabled;
                this.game.metaProgress.autoshootEnabled = this.game.autoshootEnabled;
                this.game.saveMetaProgress();

                const msg = this.game.autoshootEnabled ? "[Q] Autoshoot: ON" : "[Q] Autoshoot: OFF";
                if (this.ui.showStatusMessage) this.ui.showStatusMessage(msg, 2000);
            }
            this.game.lastQ = true;
        } else {
            this.game.lastQ = false;
        }

        // 5. Manual Override Timer (Mouse Down)
        if (this.input.mouseDown) {
            this.game.autoshootOverrideTimer = 2.0;
        } else if (this.game.autoshootOverrideTimer > 0) {
            this.game.autoshootOverrideTimer -= dt / 1000;
        }
    }

    togglePause() {
        // Profile this spot: Esc stops it, or closes its report
        const profiler = this.game.spotProfiler;
        if (profiler && profiler.active) { profiler.stop(); return; }
        if (profiler && profiler.showingResult()) { profiler.close(); return; }
        // Game over with the menu hidden: Esc brings the menu back
        const worldView = this.ui.gameoverWorldView;
        if (worldView && worldView.active) {
            worldView.show();
            return;
        }
        // Online co-op: ESC opens/closes the menu, the world keeps going
        if (this.game.net) {
            if (this.ui.dom.pauseModal.classList.contains('hidden')) {
                this.ui.showPauseScreen();
                if (this.game.resurrectionSystem) this.game.resurrectionSystem.hidePrompt();
            } else {
                this.ui.resumeGame();
            }
            return;
        }
        if (this.game.state === 'playing') {
            this.game.state = 'paused';
            this.ui.showPauseScreen();
            // Hide Revive Prompt
            if (this.game.resurrectionSystem) this.game.resurrectionSystem.hidePrompt();
            // Hide Weather Warning
            if (this.game.weather) this.game.weather.hideWarning();
        } else if (this.game.state === 'paused') {
            this.game.state = 'playing';
            this.ui.hidePauseScreen();
        } else if (this.game.state === 'frozen') {
            this.game.state = 'paused';
            this.ui.showPauseScreen();
            this.ui.showFrozenMessage(false);
            // Hide Weather Warning
            if (this.game.weather) this.game.weather.hideWarning();
        }
    }

    toggleFreeze() {
        if (this.game.net) return; // one player can't freeze a shared world
        if (this.game.state === 'playing') {
            this.setFrozen(true);
            this.manualFreeze = true;
            this.ignoreKeys = new Set();
            ['w', 'a', 's', 'd'].forEach(k => {
                if (this.input.keys[k]) this.ignoreKeys.add(k);
            });
            this.ignoreMouse = this.input.mouseDown;
        } else if (this.game.state === 'frozen') {
            this.setFrozen(false);
            this.manualFreeze = false;
        }
    }

    setFrozen(frozen) {
        if (frozen) {
            // Hide Revive Prompt when frozen
            if (this.game.resurrectionSystem) this.game.resurrectionSystem.hidePrompt();
            // Hide Weather Warning
            if (this.game.weather) this.game.weather.hideWarning();
            this.game.state = 'frozen';
            this.ui.showFrozenMessage(true);
            this.game.lastTime = performance.now();
        } else {
            this.unfreeze();
        }
    }

    unfreeze() {
        this.game.state = 'playing';
        this.manualFreeze = false;
        this.ui.showFrozenMessage(false);
        this.game.lastTime = performance.now();
    }

    handleFrozenState() {
        let hasResumeInput = false;
        ['w', 'a', 's', 'd'].forEach(k => {
            if (this.input.keys[k]) {
                const ignored = this.manualFreeze && this.ignoreKeys && this.ignoreKeys.has(k);
                if (!ignored) hasResumeInput = true;
            } else {
                if (this.manualFreeze && this.ignoreKeys) this.ignoreKeys.delete(k);
            }
        });

        // the touch move stick resumes as WASD does
        if (this.input.stick && (this.input.stick.x || this.input.stick.y)) hasResumeInput = true;

        if (this.input.mouseDown) {
            const ignored = this.manualFreeze && this.ignoreMouse;
            if (!ignored) hasResumeInput = true;
        } else {
            if (this.manualFreeze) this.ignoreMouse = false;
        }

        if (hasResumeInput) {
            this.unfreeze();
        } else {
            if (this.ui) this.ui.showFrozenMessage(true);
        }
    }

    reset() {
        this.manualFreeze = false;
        this.ignoreKeys = new Set();
        this.ignoreMouse = false;
        if (this.input) this.input.mouseDown = false;
    }
}
