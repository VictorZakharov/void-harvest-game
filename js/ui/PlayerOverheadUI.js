import * as THREE from 'three';

// Canvases drawn here only feed WebGL textures: on the CPU (willReadFrequently)
// the browser never puts them on the GPU, whose page-drawing pipelines took
// 110-140 ms each to compile and stalled the run's start (the readback waited).
const CPU_CANVAS = { willReadFrequently: true };

/** The bar's drawing space (drawCanvas works in these units). */
const BAR_W = 1024;
const BAR_H = 128;
/**
 * Pixels per drawing unit. The sprite is a few hundred pixels wide on screen
 * at most; every redraw uploads the whole canvas, and at full size (4 MB)
 * the level-up's heal, redrawing it each frame, cost a frame over 10 ms
 * every other frame.
 */
const BAR_RES = 0.5;

/**
 * Manages overhead UI (Health Bar + Text) for players.
 * Replaces the static HUD health bars in Multiplayer (or optionally SP).
 */
export class PlayerOverheadUI {
    constructor(scene) {
        this.scene = scene;
        this.bars = new Map(); // Map<Player, Sprite>
    }

    /**
     * Registers a player to have an overhead health bar.
     * @param {Player} player 
     */
    register(player) {
        if (this.bars.has(player)) return;

        // Create Sprite
        const sprite = this.createHealthBarSprite(player);
        this.scene.add(sprite);
        this.bars.set(player, { sprite, look: null });
    }

    createHealthBarSprite(player) {
        // The bar's canvas (BAR_RES of the drawing space)
        const canvas = document.createElement('canvas');
        canvas.width = BAR_W * BAR_RES;
        canvas.height = BAR_H * BAR_RES;
        const ctx = canvas.getContext('2d', CPU_CANVAS);

        const texture = new THREE.CanvasTexture(canvas);
        texture.minFilter = THREE.LinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.generateMipmaps = false; // Prevent blurring on zoom out
        texture.anisotropy = 16; // Max sharpness at angles

        const material = new THREE.SpriteMaterial({
            map: texture,
            transparent: true,
            depthTest: false,
            depthWrite: false
        });

        const sprite = new THREE.Sprite(material);
        // Scale in world units: the HUD design's thin bar, about 60 css px wide at 1344 (8:1, the canvas's shape)
        sprite.scale.set(42, 5.25, 1);
        sprite.renderOrder = 1000; // on top

        // Initial draw
        this.drawCanvas(ctx, player.health, player.maxHealth, player.color);

        return sprite;
    }

    /**
     * Multiplies a hex color's channels by the given factor.
     * @param {string} color - Hex color (#rrggbb or #rgb)
     * @param {number} factor - 0..1 brightness multiplier
     * @returns {string} rgb() color string
     */
    dimColor(color, factor) {
        let r = 0, g = 255, b = 0;
        if (color && color.length === 7) {
            r = parseInt(color.substr(1, 2), 16);
            g = parseInt(color.substr(3, 2), 16);
            b = parseInt(color.substr(5, 2), 16);
        } else if (color && color.length === 4) {
            r = parseInt(color[1] + color[1], 16);
            g = parseInt(color[2] + color[2], 16);
            b = parseInt(color[3] + color[3], 16);
        }
        return `rgb(${Math.round(r * factor)}, ${Math.round(g * factor)}, ${Math.round(b * factor)})`;
    }

    drawCanvas(ctx, health, maxHealth, color) {
        const w = BAR_W;
        const h = BAR_H;

        ctx.setTransform(ctx.canvas.width / w, 0, 0, ctx.canvas.height / h, 0, 0);
        ctx.clearRect(0, 0, w, h);

        // The HUD design's bar: a dark rounded track with a thin dark edge, the fill in the player's colour, lit
        // along its top. No numbers: the HUD's health bar has them.
        ctx.fillStyle = 'rgba(4, 10, 14, 0.82)';
        ctx.beginPath();
        ctx.roundRect(4, 4, w - 8, h - 8, 44);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.lineWidth = 8;
        ctx.stroke();

        const pct = Math.max(0, Math.min(1, health / maxHealth));
        if (pct <= 0) return;
        const pad = 18;
        // dimmed a step, so it stays under the bloom's threshold (a pure colour glowed)
        const base = this.dimColor(color || '#00ffff', 0.8);
        const lit = this.dimColor(color || '#00ffff', 0.92);
        const g = ctx.createLinearGradient(0, pad, 0, h - pad);
        g.addColorStop(0, lit);
        g.addColorStop(0.45, base);
        g.addColorStop(1, this.dimColor(color || '#00ffff', 0.62));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(pad, pad, Math.max(h - pad * 2, (w - pad * 2) * pct), h - pad * 2, 30);
        ctx.fill();
    }

    update() {
        for (const [player, data] of this.bars) {
            // Position above player
            if (!player.mesh) continue; // Waiting for mesh

            data.sprite.position.set(player.x + player.width / 2, 66, player.y + player.height / 2); // just over the head

            // Redraw only when it would look different: the numbers shown or
            // the fill's width in pixels (a heal changes health every frame)
            const look = `${Math.round(Math.max(0, player.health / player.maxHealth) * BAR_W * BAR_RES)}/${player.color}`;
            if (look !== data.look) {
                const ctx = data.sprite.material.map.image.getContext('2d', CPU_CANVAS);
                this.drawCanvas(ctx, player.health, player.maxHealth, player.color);
                data.sprite.material.map.needsUpdate = true;
                data.look = look;
            }
        }
    }

    clear() {
        for (const [player, data] of this.bars) {
            this.scene.remove(data.sprite);
            data.sprite.material.map.dispose();
            data.sprite.material.dispose();
        }
        this.bars.clear();
    }
}
