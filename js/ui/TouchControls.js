// Touch controls for phones and tablets, after Last Stand's (src/ui/touch.ts): they drive the same InputHandler the
// keyboard and mouse do, so single player, local co-op and online co-op need no touch code of their own.
//
//   Left half:  a floating move stick, where the thumb lands. Analog: InputHandler.stick, read by Player as WASD is.
//   Right half: the light. It starts centred on the player; a thumb held there drags it from where it is, as Last
//               Stand's touch drag places the mage's teleport. Where it sits is kept relative to the way the player
//               heads, so a light put a little ahead stays ahead as the player turns (the virtual mouse is the light).
//               Let go near the player, it snaps back to the centre. Shooting is autoshoot's alone.
//   Two fingers: pinch to zoom, twist to turn the camera (the mouse wheel and right drag). Two fingers on one half,
//               or two put down together anywhere (a pinch across the middle).
//   Buttons: full screen, freeze and pause (Space and Esc). In co-op the revive prompt is a button to hold (E).
//
// The mode follows the last input used: a touch turns it on (body.touch), a mouse move or a key turns it off, so a
// touch laptop works both ways.

const STICK_R = 56;       // stick travel (css px) at full speed
const DEAD = 0.12;        // share of travel that's no movement
const LIGHT_GAIN = 1.5;   // light moved per px of drag
const LIGHT_MAX = 0.4;    // how far from the player the light goes, as a share of the screen's short side
const LIGHT_SNAP = 0.04;  // let go this near the player, the light goes back to its centre
const AIM_AHEAD = 0.25;   // with no enemy to shoot, the player faces this far ahead the way it heads
const PINCH_MS = 250;     // a second finger this soon after the first...
const PINCH_STILL = 14;   // ...with the first moved no further (px) makes the two a pinch
const TWIST_WAY = -1;     // the world turns with the fingers, as a map under them would
const ZOOM_PER_PX = 0.02; // wheel steps per px of pinch

export class TouchControls {
    /** @param {import('../game.js').Game} game */
    constructor(game) {
        this.game = game;
        this.input = game.input;
        this.active = false;      // touch mode: the last input was a touch
        this.move = null;         // { id, x0, y0, x, y }
        this.aim = null;          // { id, x0, y0, x, y }: the light's finger
        this.gesture = null;      // { a, b, dist, angle }: two fingers pinching
        this.lookX = 0;           // the way the player last moved, on the screen (unit; up until it moves)
        this.lookY = -1;
        this.lightF = 0;          // the light from the player: ahead (+) or behind, and to the side,
        this.lightS = 0;          // in shares of the screen's short side
        this.lightAt = { x: 0, y: 0 }; // where that puts it on the page this frame
        this.build();
        this.listen();
    }

    build() {
        const layer = document.createElement('div');
        layer.id = 'touch-layer';
        layer.innerHTML = `
            <div class="touch-stick move"><div class="touch-knob"></div></div>
            <div class="touch-stick aim"><div class="touch-knob"></div></div>
            <div class="touch-buttons">
                <button type="button" class="touch-btn touch-full" data-act="full" data-fullscreen aria-label="Full screen">
                    <svg class="go-in" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
                    <svg class="go-out" viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg>
                </button>
                <button type="button" class="touch-btn" data-act="freeze" aria-label="Freeze time">
                    <svg viewBox="0 0 24 24"><path d="M12 2v20M4 6l16 12M20 6L4 18" /></svg>
                </button>
                <button type="button" class="touch-btn" data-act="pause" aria-label="Pause">
                    <svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14" /></svg>
                </button>
            </div>`;
        const turn = document.createElement('div');
        turn.id = 'turn-notice';
        turn.innerHTML = `
            <svg viewBox="0 0 64 64" aria-hidden="true">
                <rect class="phone" x="22" y="10" width="20" height="36" rx="3" />
                <path class="arrow" d="M14 50a22 22 0 0 0 36 0M46 44l4 6-7 1" />
            </svg>
            <div class="turn-title">Turn your device sideways</div>
            <div class="turn-sub">The run waits for you</div>`;
        document.getElementById('game-container')?.appendChild(turn);
        this.turnSub = turn.querySelector('.turn-sub');

        // under the HUD and the modals (#ui-overlay takes no touches of its own, so they come through to here)
        const overlay = document.getElementById('ui-overlay');
        if (overlay) overlay.before(layer); else document.body.appendChild(layer);
        this.layer = layer;
        this.moveEl = layer.querySelector('.touch-stick.move');
        this.aimEl = layer.querySelector('.touch-stick.aim');
        layer.querySelector('[data-act="pause"]').addEventListener('click', () => { this.input.escapePressed = true; });
        layer.querySelector('[data-act="freeze"]').addEventListener('click', () => { this.input.spacePressed = true; });
        // A button's touch is its own: it never starts a stick under it
        for (const b of layer.querySelectorAll('.touch-btn')) b.addEventListener('pointerdown', e => e.stopPropagation());

        // Co-op revive: hold the prompt as the E key is held
        const revive = document.getElementById('revive-prompt');
        if (revive) {
            const hold = (on) => (e) => { if (this.active) { this.input.keys.e = on; if (on) e.preventDefault(); } };
            revive.addEventListener('pointerdown', hold(true));
            for (const t of ['pointerup', 'pointercancel', 'pointerleave']) revive.addEventListener(t, hold(false));
        }
    }

    // A phone held upright plays the menus as they are, but a run asks to be
    // turned sideways: the notice covers it and, off line, holds it still
    // until the phone turns (game.turnHold; online the run can't wait).
    holdForTurn(playing) {
        const hold = this.active && playing && window.innerHeight > window.innerWidth;
        if (hold === !!this.game.turnHold) return;
        this.game.turnHold = hold;
        document.body.classList.toggle('turn-hold', hold);
        if (hold) {
            this.releaseAll();
            this.turnSub.textContent = this.game.net ? 'The others play on' : 'The run waits for you';
            // Allowed only in full screen, and never on iPhones: a bonus where it works
            screen.orientation?.lock?.('landscape').catch(() => {});
        }
    }

    listen() {
        // The mode follows the last input
        window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this.setActive(true); }, true);
        window.addEventListener('mousemove', (e) => {
            // (a touch also sends compatibility mouse events, without movement)
            if (e.movementX || e.movementY) this.setActive(false);
        });
        window.addEventListener('keydown', (e) => {
            // (typing a name on a phone's own keyboard is still touch play)
            if (!e.target.closest?.('input, textarea')) this.setActive(false);
        });

        const layer = this.layer;
        layer.addEventListener('pointerdown', (e) => this.down(e));
        layer.addEventListener('pointermove', (e) => this.moved(e));
        for (const t of ['pointerup', 'pointercancel']) layer.addEventListener(t, (e) => this.up(e));
        // no long-press menu, text selection or double-tap zoom on the play area
        layer.addEventListener('contextmenu', (e) => e.preventDefault());

        // A phone or tablet starts in touch mode, so its first screen shows touch controls
        if (matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches) this.setActive(true);
    }

    setActive(on) {
        if (this.active === on) return;
        this.active = on;
        document.body.classList.toggle('touch', on);
        if (on) {
            // Touch play always aims and fires by itself (it isn't saved: the desktop choice stays)
            this.savedAutoshoot = this.game.autoshootEnabled;
            this.game.autoshootEnabled = true;
            // Local 2P needs a keyboard or a pad each: the custom game's box (hidden on touch) goes off
            const twoP = document.getElementById('custom-2p-check');
            if (twoP && twoP.checked) { twoP.checked = false; twoP.dispatchEvent(new Event('change')); }
        } else {
            this.releaseAll();
            this.input.touchAim = null;
            if (this.savedAutoshoot !== undefined) this.game.autoshootEnabled = this.savedAutoshoot;
        }
    }

    releaseAll() {
        this.move = this.aim = this.gesture = null;
        this.input.stick.x = this.input.stick.y = 0;
        this.input.mouseDown = false;
        this.input.keys.e = false;
        this.moveEl.classList.remove('on');
        this.aimEl.classList.remove('on');
    }

    down(e) {
        if (e.pointerType !== 'touch') return;
        e.preventDefault();
        this.layer.setPointerCapture(e.pointerId);
        const left = e.clientX < window.innerWidth / 2;
        const finger = {
            id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
            sx: e.clientX, sy: e.clientY, t: performance.now(),
        };
        if (this.gesture) return;
        // A second finger makes the two a pinch: on a half whose stick is held, or anywhere when
        // the other came down just before and hasn't moved (a pinch across the middle)
        const other = left ? this.aim : this.move;
        const fresh = other && finger.t - other.t < PINCH_MS && Math.hypot(other.x - other.sx, other.y - other.sy) < PINCH_STILL;
        const held = (left ? this.move : this.aim) || (fresh ? other : null);
        if (held) {
            if (held === this.move) this.endMove(); else this.endAim();
            this.gesture = { a: { ...held }, b: finger, dist: 0, angle: 0 };
            this.measureGesture(true);
            return;
        }
        if (left) { this.move = finger; this.place(this.moveEl, finger); }
        else { this.aim = finger; this.place(this.aimEl, finger); }
    }

    moved(e) {
        const id = e.pointerId;
        if (this.gesture) {
            const g = this.gesture;
            const f = g.a.id === id ? g.a : g.b.id === id ? g.b : null;
            if (!f) return;
            f.x = e.clientX; f.y = e.clientY;
            this.measureGesture(false);
            return;
        }
        const f = this.move && this.move.id === id ? this.move : this.aim && this.aim.id === id ? this.aim : null;
        if (!f) return;
        // The light's finger drags it from where it is, by as much as the thumb moves
        if (f === this.aim) this.dragLight(e.clientX - f.x, e.clientY - f.y);
        f.x = e.clientX; f.y = e.clientY;
        // The stick follows a thumb that goes past its edge, so the knob stays under it
        const scale = this.touchScale();
        const dx = f.x - f.x0, dy = f.y - f.y0, d = Math.hypot(dx, dy), max = STICK_R * scale;
        if (d > max) { f.x0 = f.x - dx / d * max; f.y0 = f.y - dy / d * max; }
        this.place(f === this.move ? this.moveEl : this.aimEl, f);
    }

    up(e) {
        const id = e.pointerId;
        if (this.gesture) {
            if (this.gesture.a.id === id || this.gesture.b.id === id) this.gesture = null;
            return;
        }
        if (this.move && this.move.id === id) this.endMove();
        if (this.aim && this.aim.id === id) this.endAim();
    }

    endMove() {
        this.move = null;
        this.input.stick.x = this.input.stick.y = 0;
        this.moveEl.classList.remove('on');
    }

    endAim() {
        this.aim = null;
        // let go near the player, the light goes back to its centre
        if (Math.hypot(this.lightF, this.lightS) < LIGHT_SNAP) this.lightF = this.lightS = 0;
        this.aimEl.classList.remove('on');
    }

    /** The light moved by a drag of (dx, dy) screen px, kept in the frame of the way the player heads. */
    dragLight(dx, dy) {
        const short = Math.min(window.innerWidth, window.innerHeight);
        const mx = dx * LIGHT_GAIN / short, my = dy * LIGHT_GAIN / short;
        // ahead is the heading (hx, hy); the side is it turned a quarter clockwise on the screen
        const hx = this.lookX, hy = this.lookY;
        this.lightF += mx * hx + my * hy;
        this.lightS += mx * -hy + my * hx;
        const d = Math.hypot(this.lightF, this.lightS);
        if (d > LIGHT_MAX) { this.lightF *= LIGHT_MAX / d; this.lightS *= LIGHT_MAX / d; }
    }

    measureGesture(first) {
        const g = this.gesture;
        const dist = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
        const angle = Math.atan2(g.b.y - g.a.y, g.b.x - g.a.x);
        if (!first) {
            // spread the fingers to come closer (the wheel's "up")
            this.input.zoomDelta -= (dist - g.dist) * ZOOM_PER_PX;
            let turn = angle - g.angle;
            if (turn > Math.PI) turn -= Math.PI * 2;
            if (turn < -Math.PI) turn += Math.PI * 2;
            if (this.game.rendering) this.game.rendering.camYaw += turn * TWIST_WAY;
        }
        g.dist = dist;
        g.angle = angle;
    }

    /** Draws a stick at its finger: the base where it went down, the knob under the finger. */
    place(el, f) {
        el.classList.add('on');
        el.style.transform = `translate(${f.x0}px, ${f.y0}px)`;
        const knob = el.firstElementChild;
        knob.style.transform = `translate(${f.x - f.x0}px, ${f.y - f.y0}px)`;
    }

    /**
     * The buttons under the minimap, clear of it and of the XP bar below: a column, or a row
     * on a short screen (a phone held sideways with its browser's bars showing). Laid out
     * again only when the screen or the minimap changes.
     */
    layoutButtons() {
        const mm = document.getElementById('minimap-container');
        const mmShown = !!mm && !mm.classList.contains('hidden');
        const key = `${window.innerWidth}x${window.innerHeight} ${mmShown} ${document.documentElement.style.getPropertyValue('--hud')}`;
        if (key === this.buttonsKey) return;
        this.buttonsKey = key;
        const box = this.layer.querySelector('.touch-buttons');
        const at = this.layer.getBoundingClientRect();
        const top = (mmShown ? mm.getBoundingClientRect().bottom : at.top) - at.top + 12;
        const xp = document.querySelector('#p1-panel .stat-bar.xp');
        const floor = (xp && xp.offsetParent ? xp.getBoundingClientRect().top : at.bottom) - at.top - 12;
        box.style.top = `${Math.round(top)}px`;
        box.classList.remove('row');
        if (box.getBoundingClientRect().bottom - at.top > floor) box.classList.add('row');
    }

    /** The touch controls' size: larger on tablets, never under the phone's. */
    touchScale() {
        return Math.max(1, Math.min(1.5, Math.min(window.innerWidth, window.innerHeight) / 420));
    }

    /** A stick's pull: its way on the screen and how far (0..1, the dead zone taken off). */
    pull(f) {
        const scale = this.touchScale();
        const dx = (f.x - f.x0) / (STICK_R * scale), dy = (f.y - f.y0) / (STICK_R * scale);
        const d = Math.min(1, Math.hypot(dx, dy));
        if (d < DEAD) return { x: 0, y: 0, d: 0 };
        const k = (d - DEAD) / (1 - DEAD) / (Math.hypot(dx, dy) || 1);
        return { x: dx * k, y: dy * k, d: (d - DEAD) / (1 - DEAD) };
    }

    /** Every frame before the game's update: the move stick's pull and the virtual mouse. */
    update() {
        const game = this.game;
        const playing = game.state === 'playing' || game.state === 'frozen';
        this.holdForTurn(playing);
        if (!this.active) return;
        const input = this.input;
        this.layer.classList.toggle('live', playing);
        if (!playing) return;
        this.layoutButtons();
        const scale = this.touchScale();
        if (scale !== this.shownScale) { this.shownScale = scale; this.layer.style.setProperty('--touch-scale', scale.toFixed(3)); }

        if (this.move) {
            const p = this.pull(this.move);
            input.stick.x = p.x;
            input.stick.y = p.y;
            if (p.d > 0) { const m = Math.hypot(p.x, p.y); this.lookX = p.x / m; this.lookY = p.y / m; }
        } else {
            input.stick.x = input.stick.y = 0;
        }

        // The virtual mouse is the light: on the player, or where the right thumb put it, turned with the heading
        const rendering = game.rendering;
        const player = game.player;
        if (!rendering || !player || !rendering.worldToClient) return;
        const at = rendering.worldToClient(player.x + (player.width || 0) / 2, player.y + (player.height || 0) / 2);
        if (!at) return;
        const short = Math.min(window.innerWidth, window.innerHeight);
        const hx = this.lookX, hy = this.lookY;
        const light = this.lightAt;
        light.x = at.x + (this.lightF * hx - this.lightS * hy) * short;
        light.y = at.y + (this.lightF * hy + this.lightS * hx) * short;
        input.setPointerAt(light.x, light.y);
        // With no enemy to shoot, the player faces the way it heads (not at the light, which may be on it)
        input.setAimAt(at.x + hx * short * AIM_AHEAD, at.y + hy * short * AIM_AHEAD);
    }
}
