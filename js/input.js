// ==================== INPUT HANDLER ====================
import { CANVAS_WIDTH, CANVAS_HEIGHT } from './constants.js';
import { canvasRect as readCanvasRect } from './ui/canvasRect.js';

export class InputHandler {
    constructor(canvas) {
        this.canvas = canvas;
        this.keys = {};
        this.codes = {}; // Track by physical key code (e.g. 'ControlRight')
        this.mouseDown = false;
        this.rightMouseDown = false;
        // Initialize mouse to center of screen
        this.mouseX = canvas.width / 2;
        this.mouseY = canvas.height / 2;

        // Manual Delta Tracking
        this.lastClientX = 0;
        this.lastClientY = 0;

        // Accumulators for per-frame processing
        this._accumDeltaX = 0;
        this._accumDeltaY = 0;

        this.escapePressed = false;
        this.spacePressed = false;
        // The touch move stick's pull on the screen (x right, y down, length 0..1): js/ui/TouchControls.js
        this.stick = { x: 0, y: 0 };
        // Touch play's aim when autoshoot has no enemy (canvas px, as mouseX/mouseY), or null to aim at the mouse
        this.touchAim = null;

        // Focus going elsewhere (another window, alt-tab, a hidden tab) takes
        // the key-ups with it: a key held as the window lost focus stayed
        // down here, and the player walked on by itself (with two game
        // windows open, the one you'd left kept moving while you played the other)
        window.addEventListener('blur', () => this.releaseAll());
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) this.releaseAll();
        });

        window.addEventListener('keydown', (e) => {
            // Typing in a text field (a name, a room code, the chat) is never the game's
            if (e.target instanceof Element && e.target.closest('input[type="text"], input:not([type]), textarea, [contenteditable]')) return;
            this.keys[e.key.toLowerCase()] = true;
            this.codes[e.code] = true;
            if (e.key === 'Escape') this.escapePressed = true;
            if (e.key === ' ') this.spacePressed = true;
        });

        window.addEventListener('keyup', (e) => {
            this.keys[e.key.toLowerCase()] = false;
            this.codes[e.code] = false;
        });

        canvas.addEventListener('mousedown', (e) => {
            if (e.button === 0) this.mouseDown = true;
            if (e.button === 2) this.rightMouseDown = true;

            // Reset last pos on click start to avoid large jump
            this.lastClientX = e.clientX;
            this.lastClientY = e.clientY;

            this.updateMousePosition(e, canvas);
        });

        // Use WINDOW for mouseup/move to handle dragging outside canvas
        window.addEventListener('mouseup', (e) => {
            if (e.button === 0) this.mouseDown = false;
            if (e.button === 2) this.rightMouseDown = false;
        });

        canvas.addEventListener('contextmenu', e => e.preventDefault());

        window.addEventListener('mousemove', (e) => {
            // Only update canvas-relative pos if on canvas? 
            // Calculate mouse position relative to canvas bounding rect. 
            // If mouse is outside, it will produce coords outside bounds. This is fine.
            this.updateMousePosition(e, canvas);

            // Calculate manual delta
            if (this.rightMouseDown) {
                const dx = e.clientX - this.lastClientX;
                const dy = e.clientY - this.lastClientY;
                this._accumDeltaX += dx;
                this._accumDeltaY += dy;
            }

            this.lastClientX = e.clientX;
            this.lastClientY = e.clientY;
        });

        // Only clear flag if leaving window? 
        // Or if leaving canvas?
        // If we track on window, we don't need mouseleave on canvas as much.
        // But let's keep it for safety if they switch apps.
        canvas.addEventListener('mouseleave', () => {
            // Use window listeners to track dragging even if mouse leaves canvas. 
            // if you slip off the edge. 
            // So REMOVE mouseleave handler for button state clearing.
        });

        this.zoomDelta = 0;
        canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            this.zoomDelta += Math.sign(e.deltaY);
        });
    }

    /** Every key and button up (the same objects: callers may hold them). */
    releaseAll() {
        for (const k of Object.keys(this.keys)) this.keys[k] = false;
        for (const c of Object.keys(this.codes)) this.codes[c] = false;
        this.mouseDown = false;
        this.rightMouseDown = false;
        this.stick.x = this.stick.y = 0;
    }

    /** Puts the (virtual) mouse at a point of the page, as a mouse there would: the touch controls' aim and light. */
    setPointerAt(clientX, clientY) {
        this.updateMousePosition({ clientX, clientY }, this.canvas);
    }

    /** Touch play's aim with no enemy to shoot, at a point of the page (the mouse stays the light). */
    setAimAt(clientX, clientY) {
        const rect = readCanvasRect(this.canvas);
        this.touchAim = this.touchAim || { x: 0, y: 0 };
        this.touchAim.x = (clientX - rect.left) * CANVAS_WIDTH / rect.width;
        this.touchAim.y = (clientY - rect.top) * CANVAS_HEIGHT / rect.height;
    }

    updateMousePosition(e, canvas) {
        const rect = readCanvasRect(canvas);
        const scaleX = CANVAS_WIDTH / rect.width;
        const scaleY = CANVAS_HEIGHT / rect.height;
        this.mouseX = (e.clientX - rect.left) * scaleX;
        this.mouseY = (e.clientY - rect.top) * scaleY;
    }

    getDeltas() {
        // Return accumulated deltas and reset
        const dx = this._accumDeltaX;
        const dy = this._accumDeltaY;
        this._accumDeltaX = 0;
        this._accumDeltaY = 0;
        return { x: dx, y: dy };
    }

    getZoomDelta() {
        const z = this.zoomDelta;
        this.zoomDelta = 0;
        return z;
    }
}
