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

        // Fixed physical size (the scope inside the bezel); backing store at 2x for crispness
        this.size = 176;
        // the bezel's ring and its north, turned with the camera (restyled only when it turns)
        this.bezel = container.querySelector('.mm-bezel');
        this.bezelYaw = null;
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
        if (this.bezel && yaw !== this.bezelYaw) {
            this.bezelYaw = yaw;
            this.bezel.style.transform = `rotate(${yaw}rad)`;
            this.bezel.style.setProperty('--mm-upright', `${-yaw}rad`);
        }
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

        // Background: the theme's panel tone, a shade lighter in the middle
        if (!this.bg) {
            this.bg = ctx.createRadialGradient(half, half, 0, half, half, half);
            this.bg.addColorStop(0, 'rgba(10, 20, 31, 0.88)');
            this.bg.addColorStop(1, 'rgba(5, 10, 17, 0.94)');
        }
        ctx.fillStyle = this.bg;
        ctx.fillRect(0, 0, size, size);

        // A crosshair broken round the centre where the player is, on the compass's north-south and east-west
        // (fixed to the screen while the bezel turned, the two read as two sets of directions). No range
        // rings: beside the light's own circle, a second ring read as the light's.
        ctx.strokeStyle = 'rgba(0, 255, 255, 0.13)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const [ux, uy] of [[s, -c], [-s, c], [c, s], [-c, -s]]) {
            ctx.moveTo(half + ux * 10, half + uy * 10);
            ctx.lineTo(half + ux * half, half + uy * half);
        }
        ctx.stroke();

        // Arena boundary (rotates with camera): the run's natural edge, or the field's square. Past it (the
        // lake, the forest, the canyon) is shaded darker, so where play can't go reads at a glance.
        const field = activeField();
        const edge = new Path2D();
        if (field && field.boundary) {
            const bd = field.boundary, n = bd.radii.length;
            for (let i = 0; i <= n; i += 2) {
                const th = ((i % n) / n) * Math.PI * 2, r = bd.radii[i % n];
                const pt = toMap(bd.cx + Math.cos(th) * r, bd.cy + Math.sin(th) * r);
                if (i === 0) edge.moveTo(pt.x, pt.y); else edge.lineTo(pt.x, pt.y);
            }
        } else {
            const b0 = toMap(0, 0), b1 = toMap(CANVAS_WIDTH, 0), b2 = toMap(CANVAS_WIDTH, CANVAS_HEIGHT), b3 = toMap(0, CANVAS_HEIGHT);
            edge.moveTo(b0.x, b0.y); edge.lineTo(b1.x, b1.y); edge.lineTo(b2.x, b2.y); edge.lineTo(b3.x, b3.y);
        }
        edge.closePath();
        const outside = new Path2D();
        outside.rect(-2, -2, size + 4, size + 4);
        outside.addPath(edge);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
        ctx.fill(outside, 'evenodd');
        // and hatched, faintly: out of bounds on any map
        if (!this.hatch) {
            const t = document.createElement('canvas');
            t.width = t.height = 6 * dpr;
            const tc = t.getContext('2d');
            tc.strokeStyle = 'rgba(0, 255, 255, 0.12)';
            tc.lineWidth = dpr;
            tc.beginPath();
            tc.moveTo(0, t.height); tc.lineTo(t.width, 0);
            tc.moveTo(-t.width / 2, t.height / 2); tc.lineTo(t.width / 2, -t.height / 2);
            tc.moveTo(t.width / 2, t.height * 1.5); tc.lineTo(t.width * 1.5, t.height / 2);
            tc.stroke();
            this.hatch = ctx.createPattern(t, 'repeat');
            this.hatch.setTransform(new DOMMatrix().scale(1 / dpr));
        }
        ctx.fillStyle = this.hatch;
        ctx.fill(outside, 'evenodd');
        ctx.strokeStyle = 'rgba(0, 255, 255, 0.32)'; // the hatch says out of bounds; the line stays below the player
        ctx.lineWidth = 1.5;
        ctx.stroke(edge);

        // Terrain: ice and quicksand as faint pools, obstacles as dim stones
        // (one path a kind; only what falls on the map)
        if (field) {
            const reach = worldRadius * 1.5;
            // rim: pools get a hairline in their tint, rocks none, so the two read apart
            const shapes = (list, fill, rim) => {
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
                if (rim) { ctx.strokeStyle = rim; ctx.lineWidth = 1; ctx.stroke(); }
            };
            // faint: the terrain stays behind the foes (at their old strength the discs outweighed them)
            shapes(field.ice, 'rgba(150, 210, 255, 0.10)', 'rgba(150, 210, 255, 0.35)');
            shapes(field.quicksand, 'rgba(150, 115, 80, 0.13)', 'rgba(200, 150, 90, 0.4)');
            shapes(field.solids, 'rgba(160, 170, 180, 0.18)');
        }

        // Light circles (the "vision zones" enemies appear inside): the
        // cursor light, and in co-op each teammate's light
        const lights = lightSources(game.players, player, game.lighting.getCursorTarget());
        // a faint warm wash, brightest at the light's middle, and its rim
        ctx.lineWidth = 1;
        for (const l of lights) {
            const lp = toMap(l.x, l.z), lr = l.r * scale;
            const wash = ctx.createRadialGradient(lp.x, lp.y, 0, lp.x, lp.y, lr);
            wash.addColorStop(0, 'rgba(255, 240, 200, 0.06)');
            wash.addColorStop(1, 'rgba(255, 240, 200, 0.015)');
            ctx.fillStyle = wash;
            ctx.beginPath();
            ctx.arc(lp.x, lp.y, lr, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'rgba(170, 255, 255, 0.16)'; // the theme's cyan, dim (a grey rim was the one line off it)
            ctx.stroke();
        }

        // Players' facing cones, growing out of their dot, under the other dots (over them, the foe right in
        // front was the one dimmed). An arrowhead in their place was tried three ways (a swallow-tailed
        // chevron, a short triangle, a notched dart) and each read as pointing backwards at some angle.
        for (const p of game.players) {
            if (!p || p.health <= 0) continue;
            const pb = p.getBounds();
            const pos = toMap(pb.centerX, pb.centerY);
            const a = p.angle + yaw;
            const grad = ctx.createRadialGradient(pos.x, pos.y, 2, pos.x, pos.y, 28);
            grad.addColorStop(0, this.rgba(p.color || '#00ffff', 0.4));
            grad.addColorStop(1, this.rgba(p.color || '#00ffff', 0));
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.moveTo(pos.x, pos.y);
            ctx.arc(pos.x, pos.y, 28, a - 0.4, a + 0.4);
            ctx.closePath();
            ctx.fill();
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
        // outlined: a dark edge round each dot, so foes read on the light wash and the shaded water alike
        const flush = (outlined = false) => {
            for (const d of dots.values()) {
                if (!d.n) continue;
                ctx.fillStyle = d.color;
                ctx.globalAlpha = d.alpha;
                ctx.beginPath();
                for (let i = 0; i < d.n * 3; i += 3) {
                    ctx.moveTo(d.xs[i] + d.xs[i + 2], d.xs[i + 1]);
                    ctx.arc(d.xs[i], d.xs[i + 1], d.xs[i + 2], 0, Math.PI * 2);
                }
                if (outlined) { ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)'; ctx.lineWidth = 1; ctx.stroke(); }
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
            flush(true);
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

            // Player: their dot (its cone drawn above, under the other dots), a dark edge then a white one, so
            // it stays apart from a foe dot touching it
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, 3.5, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fill();
        }

        ctx.restore();
    }

    /** '#rrggbb' -> 'rgba(r,g,b,a)' */
    rgba(hex, a) {
        const n = parseInt(hex.replace('#', ''), 16);
        return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
    }
}
