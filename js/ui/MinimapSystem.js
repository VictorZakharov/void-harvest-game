import { CANVAS_WIDTH, CANVAS_HEIGHT, ENEMY_SPRITE_COLORS } from '../constants.js';
import { lightSources, visibilityAt, visibilityRadius } from '../visibility.js';
import { activeField } from '../world/obstacles.js';

/** Least time between two pictures of the minimap */
const MIN_REDRAW_MS = 12;

// Item dot colors (match Item.js mesh colors)
const ITEM_COLORS = {
    xp: '#00cc44',
    health: '#ff4444',
    weapon: '#4499ff'
};

/**
 * Circular radar minimap (top-right HUD).
 *
 * Shows, relative to Player 1 and rotated to match camera yaw:
 * - Enemies: only when inside a light, the cursor's or a teammate's (fog of war respected,
 *   with the same fade band as EnemyInstancedRenderer)
 * - Enemy projectiles ("shots fired" at the player)
 * - Powerups/items: always visible, regardless of fog of war
 * - Players: dot + facing cone
 * - Arena boundary and the light circles (cursor, teammates) for orientation
 *
 * World coverage scales with the Light Radius upgrade (more world shown
 * in the same physical widget size).
 */
export class MinimapSystem {
    constructor(game, container, canvas) {
        this.game = game;
        this.container = container;
        this.canvas = canvas;

        // Fixed physical size; backing store at 2x for crispness
        this.size = 176;
        this.dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.canvas.width = this.size * this.dpr;
        this.canvas.height = this.size * this.dpr;
        // Drawn on the CPU (willReadFrequently): small enough to draw and send
        // each frame for well under a millisecond, while on the GPU its first
        // frame compiled the browser's drawing pipelines (110-160 ms) as the
        // run started
        this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }

    /**
     * Effective enemy-visibility radius around the cursor light.
     * Mirrors EnemyInstancedRenderer: lightHeight(300 * mult) * 1.8.
     */
    getVisibilityRadius(player) {
        return visibilityRadius(player);
    }

    update() {
        const game = this.game;
        const playing = game.state === 'playing' || game.state === 'paused';
        this.container.classList.toggle('hidden', !playing);
        if (!playing) return;

        const player = game.player;
        if (!player) return;

        // At most about 72 times a second (every other frame at 144 Hz, every frame at 60): each new picture of
        // this canvas costs the browser its upload and compositing too, 2-3 ms a frame with a late run's swarm
        const now = performance.now();
        if (now - (this.drawnAt || 0) < MIN_REDRAW_MS) return;
        this.drawnAt = now;

        const ctx = this.ctx;
        const dpr = this.dpr;
        const size = this.size;
        const half = size / 2;

        const bounds = player.getBounds();
        const cx = bounds.centerX;
        const cy = bounds.centerY;

        // Coverage scales with light radius upgrade; widget size stays fixed
        const visRadius = this.getVisibilityRadius(player);
        const worldRadius = visRadius * 1.5;
        const scale = half / worldRadius;

        // Rotate world so minimap "up" matches screen "up" (inverse of camYaw)
        const yaw = game.rendering.camYaw || 0;
        const c = Math.cos(yaw);
        const s = Math.sin(yaw);
        const toMap = (wx, wy) => {
            const dx = wx - cx;
            const dy = wy - cy;
            return {
                x: half + (c * dx - s * dy) * scale,
                y: half + (s * dx + c * dy) * scale
            };
        };

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, size, size);

        // Circular clip
        ctx.save();
        ctx.beginPath();
        ctx.arc(half, half, half - 1, 0, Math.PI * 2);
        ctx.clip();

        // Background
        const bg = ctx.createRadialGradient(half, half, 0, half, half, half);
        bg.addColorStop(0, 'rgba(8, 16, 26, 0.78)');
        bg.addColorStop(1, 'rgba(4, 8, 14, 0.88)');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, size, size);

        // Range rings + crosshair
        ctx.strokeStyle = 'rgba(0, 255, 255, 0.10)';
        ctx.lineWidth = 1;
        [0.33, 0.66].forEach(r => {
            ctx.beginPath();
            ctx.arc(half, half, half * r, 0, Math.PI * 2);
            ctx.stroke();
        });
        ctx.beginPath();
        ctx.moveTo(half, 0); ctx.lineTo(half, size);
        ctx.moveTo(0, half); ctx.lineTo(size, half);
        ctx.stroke();

        // Arena boundary (rotates with camera): the run's natural edge, or the field's square
        const field = activeField();
        ctx.strokeStyle = 'rgba(0, 255, 255, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (field && field.boundary) {
            const bd = field.boundary, n = bd.radii.length;
            for (let i = 0; i <= n; i += 2) {
                const th = ((i % n) / n) * Math.PI * 2, r = bd.radii[i % n];
                const pt = toMap(bd.cx + Math.cos(th) * r, bd.cy + Math.sin(th) * r);
                if (i === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y);
            }
        } else {
            const b0 = toMap(0, 0), b1 = toMap(CANVAS_WIDTH, 0), b2 = toMap(CANVAS_WIDTH, CANVAS_HEIGHT), b3 = toMap(0, CANVAS_HEIGHT);
            ctx.moveTo(b0.x, b0.y); ctx.lineTo(b1.x, b1.y); ctx.lineTo(b2.x, b2.y); ctx.lineTo(b3.x, b3.y);
        }
        ctx.closePath();
        ctx.stroke();

        // Terrain: ice and quicksand as faint pools, obstacles as dim stones
        // (one path a kind; only what falls on the map)
        if (field) {
            const reach = worldRadius * 1.5;
            const shapes = (list, fill) => {
                ctx.beginPath();
                let any = false;
                for (const o of list) {
                    if (Math.abs(o.x - cx) > reach + o.r || Math.abs(o.y - cy) > reach + o.r) continue;
                    const p = toMap(o.x, o.y);
                    const r = Math.max(1, o.r * scale);
                    ctx.moveTo(p.x + r, p.y);
                    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
                    any = true;
                }
                if (!any) return;
                ctx.fillStyle = fill;
                ctx.fill();
            };
            shapes(field.ice, 'rgba(150, 210, 255, 0.16)');
            shapes(field.quicksand, 'rgba(170, 120, 60, 0.22)');
            shapes(field.solids, 'rgba(160, 170, 180, 0.30)');
        }

        // Light circles (the "vision zones" enemies appear inside): the
        // cursor light, and in co-op each teammate's light
        const lights = lightSources(game.players, player, game.lighting.getCursorTarget());
        ctx.strokeStyle = 'rgba(255, 255, 210, 0.14)';
        ctx.lineWidth = 1;
        for (const l of lights) {
            const lp = toMap(l.x, l.z);
            ctx.beginPath();
            ctx.arc(lp.x, lp.y, l.r * scale, 0, Math.PI * 2);
            ctx.stroke();
        }

        // The dots are drawn a path a colour (and a fade step), one fill each: a fill a dot made the minimap
        // 5 ms of a frame with a late run's 1,500 drops and 500 foes on the map
        // A dot on a half pixel another dot of its colour already covers is skipped (a pile of drops is one dot)
        const dots = this.dots || (this.dots = new Map());
        for (const d of dots.values()) { d.n = 0; d.seen.clear(); }
        const dot = (color, alpha, x, y, r) => {
            const key = alpha === 1 ? color : `${color}|${alpha}`;
            let d = dots.get(key);
            if (!d) dots.set(key, d = { color, alpha, xs: [], n: 0, seen: new Set() });
            const cell = Math.round(x * 2) * 1024 + Math.round(y * 2);
            if (d.seen.has(cell)) return;
            d.seen.add(cell);
            d.xs[d.n * 3] = x; d.xs[d.n * 3 + 1] = y; d.xs[d.n * 3 + 2] = r;
            d.n++;
        };
        const flush = () => {
            for (const d of dots.values()) {
                if (!d.n) continue;
                ctx.fillStyle = d.color;
                ctx.globalAlpha = d.alpha;
                ctx.beginPath();
                for (let i = 0; i < d.n * 3; i += 3) {
                    ctx.moveTo(d.xs[i] + d.xs[i + 2], d.xs[i + 1]);
                    ctx.arc(d.xs[i], d.xs[i + 1], d.xs[i + 2], 0, Math.PI * 2);
                }
                ctx.fill();
                d.n = 0;
            }
            ctx.globalAlpha = 1;
        };

        // Items/powerups: always visible, ignore fog of war
        const items = game.itemManager ? game.itemManager.items : [];
        for (const item of items) {
            const p = toMap(item.x, item.y);
            if (p.x < -4 || p.x > size + 4 || p.y < -4 || p.y > size + 4) continue;
            const xp = item.type === 'xp';
            dot(ITEM_COLORS[item.type] || '#ffffff', xp ? 0.75 : 1, p.x, p.y, xp ? 1.5 : 2.5);
        }
        flush();

        // Enemies: fog of war applies (same rule + fade band as the 3D renderer; its fade in 10 steps)
        if (lights.length > 0) {
            for (const enemy of game.enemies) {
                if (enemy.isDying) continue; // corpses are not threats
                const alpha = visibilityAt(lights, enemy.x, enemy.y);
                if (alpha < 0.05) continue;

                const p = toMap(enemy.x + enemy.width / 2, enemy.y + enemy.height / 2);
                if (p.x < -4 || p.x > size + 4 || p.y < -4 || p.y > size + 4) continue;

                const col = ENEMY_SPRITE_COLORS[enemy.type];
                dot(col ? col.main : '#ff0000', Math.ceil(alpha * 10) / 10, p.x, p.y, enemy.type === 'tank' ? 3 : 2);
            }
            flush();
        }

        // Enemy projectiles (player shots intentionally excluded)
        const bullets = game.bulletManager ? game.bulletManager.bullets : [];
        for (const bullet of bullets) {
            if (bullet.isPlayer) continue;
            const p = toMap(bullet.x, bullet.y);
            if (p.x < -2 || p.x > size + 2 || p.y < -2 || p.y > size + 2) continue;
            dot('#ff8844', 1, p.x, p.y, 1.2);
        }
        flush();

        // Players: facing cone + dot
        for (const p of game.players) {
            if (!p || p.health <= 0) continue;
            const pb = p.getBounds();
            const pos = toMap(pb.centerX, pb.centerY);
            const color = p.color || '#00ffff';

            // Facing cone (world angle rotated into map space)
            const mapAngle = p.angle + yaw;
            const coneLen = 26;
            const coneHalf = 0.4;
            const grad = ctx.createRadialGradient(pos.x, pos.y, 2, pos.x, pos.y, coneLen);
            grad.addColorStop(0, this.rgba(color, 0.45));
            grad.addColorStop(1, this.rgba(color, 0));
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.moveTo(pos.x, pos.y);
            ctx.arc(pos.x, pos.y, coneLen, mapAngle - coneHalf, mapAngle + coneHalf);
            ctx.closePath();
            ctx.fill();

            // Player dot
            ctx.fillStyle = color;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        }

        ctx.restore();
    }

    /** '#rrggbb' -> 'rgba(r,g,b,a)' */
    rgba(hex, a) {
        const n = parseInt(hex.replace('#', ''), 16);
        return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
    }
}
