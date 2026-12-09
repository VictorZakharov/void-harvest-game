/** A tick at the game's 144 Hz baseline (ms), as game.update's TARGET_DT. */
const TICK_MS = 1000 / 144;

/**
 * The share of a gap an ease closes in `dt` ms when it closes `perTick` of it each 1/144 s tick: the same
 * motion at any frame rate. dt is held to 0-100 ms (a hidden tab's return is not one long ease).
 */
export function easeShare(perTick, dt) {
    const ticks = Math.min(Math.max(Number.isFinite(dt) ? dt : TICK_MS, 0), 100) / TICK_MS;
    return 1 - Math.pow(1 - perTick, ticks);
}

export class CameraSystem {
    constructor(renderingManager, inputHandler) {
        this.rendering = renderingManager;
        this.input = inputHandler;
        this.shake = 0;

        // Smoothing state
        this._smoothCamX = 0;
        this._smoothCamZ = 0;
        this._initialized = false;
    }

    /**
     * Updates the camera position based on players and input.
     * @param {number} dt - Delta time
     * @param {Array<Player>} players - List of active players
     * @param {string} state - Current game state
     */
    update(dt, players, state) {
        // 1. Calculate Target Position (Average of live players)
        let camX = 0, camZ = 0;
        let livePlayers = players.filter(p => !p.isDowned && p.health > 0);

        // Fallback if all dead
        if (livePlayers.length === 0) livePlayers = players;

        if (livePlayers.length > 0) {
            livePlayers.forEach(p => {
                const bounds = p.getBounds();
                camX += bounds.centerX;
                camZ += bounds.centerY;
            });
            camX /= livePlayers.length;
            camZ /= livePlayers.length;
        }

        // 2. Initialize smoothing on first run
        if (!this._initialized) {
            this._smoothCamX = camX;
            this._smoothCamZ = camZ;
            this._initialized = true;
        }

        // 3. Ease after them by time, not by frame: 10% of the gap a 1/144 s tick, as many ticks as the frame
        // lasted. A fixed share a frame left the camera further behind on a long frame than on a short one, so
        // at an uneven frame rate (a tablet's 39 fps mixing one- and two-refresh frames) the hero jumped about
        // the screen; this way the camera trails a moving hero by the same distance at any frame rate.
        const k = easeShare(0.1, dt);
        this._smoothCamX += (camX - this._smoothCamX) * k;
        this._smoothCamZ += (camZ - this._smoothCamZ) * k;

        // 4. Update Rendering Manager
        this.rendering.updateCamera(this._smoothCamX, this._smoothCamZ, this.input, dt);

        // 5. Apply Shake
        if (this.shake > 0) {
            this.rendering.applyShake(this.shake, state);
            this.shake--; // Decay shake
        } else {
            this.rendering.applyShake(0, state);
        }
    }

    addShake(amount) {
        this.shake = amount;
    }

    reset() {
        this.shake = 0;
        this._initialized = false;
    }
}
