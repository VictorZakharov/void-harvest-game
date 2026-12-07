import { CANVAS_WIDTH, CANVAS_HEIGHT, ENEMY_SPRITE_COLORS } from '../constants.js';
import { lightSources, visibilityAt, visibilityRadius } from '../visibility.js';
import { activeField } from '../world/obstacles.js';

/** Least time between two pictures of the minimap */
const MIN_REDRAW_MS = 12;

/** The painted ground's pixels a world unit (the map shows about 0.22 device px a unit at a 2x screen) */
const PAINT_SCALE = 0.25;

/**
 * Each biome's ground as the map paints it: a shade under the world's lit colour, so the foes' dots stay the
 * brightest thing on it. `past` is what lies past the edge, `bands` the strips along the edge (outermost
 * first, [colour, width]), `pastSpots` what speckles the far side ([colour, r0, r1]).
 */
const LOOKS = {
    neutral: {
        ground: '#33582a', light: 'rgba(110, 160, 70, 0.05)', dark: 'rgba(10, 30, 8, 0.1)',
        past: '#123447', // the lake (near black read as a hole in the map)
        bands: [['#1a4a5a', 130], ['#4a3e2c', 40]] // the shallows, the mud
    },
    snow: {
        ground: '#4b5568', light: 'rgba(205, 215, 235, 0.04)', dark: 'rgba(25, 35, 55, 0.1)',
        past: '#16251f', // the forest's floor, under its pines' crowns
        pastSpots: [['#21412f', 26, 52], ['#1a3628', 26, 52], ['#2c5440', 18, 38], ['rgba(214, 221, 232, 0.4)', 6, 13]],
        bands: [['#909cb0', 48]] // the drift banked against it
    },
    desert: {
        ground: '#5f4830', light: 'rgba(195, 155, 95, 0.05)', dark: 'rgba(38, 22, 8, 0.1)',
        past: '#46291a', // the plateau above the canyon
        pastSpots: [['#3a2214', 12, 34], ['#56341e', 20, 55]],
        bands: [['#8e5630', 120]] // the cliffs (in bands, a winding stripe read as a road)
    }
};

/** Pools: a rim and a middle */
const ZONES = {
    ice: { rim: '#84a6c4', fill: '#6f93b6' }, // glazed blue, darker than the lit snow (paler read as more lights)
    quicksand: { rim: '#a68a60', fill: '#2a2018' } // the dried crust round the wet sand
};

/** Props seen from above: the body, its lit top, and a cap of snow where there is one */
const PROPS = {
    tree: { body: '#1a3816', top: '#5a9038', lobes: 6 }, // a crown of leaf clumps, darker than the grass
    stump: { body: '#4e3a2a', top: '#a88a62' },
    pine: { body: '#1c3a28', top: '#3b6c4a', lobes: 7, cap: 'rgba(225, 232, 242, 0.95)' },
    boulder: { body: '#62665c', top: '#8b9080' },
    snowrock: { body: '#383c44', top: '#c4ccd8', cap: '#dde3ec' }, // snow over all but its rim
    mesa: { body: '#7a4a2c', top: '#a2683e' }, // dull sandstone (bright orange read as a shooter)
    rock: { body: '#4e3427', top: '#7a5a48' }, // a dull brown-grey (red read as a foe)
    cactus: { body: '#2e4a24', top: '#5a8040', lobes: 5 } // a ribbed star, dark (a green dot read as XP)
};

/** A prop's radius on the map: a tree's crown past its trunk, a pine's boughs */
function propSize(s) {
    if (s.kind === 'tree') return s.h < 40 ? s.r * 0.9 : s.r * 3;
    if (s.kind === 'pine') return s.r * 2.5;
    if (s.kind === 'cactus') return s.r * 1.8;
    return s.r;
}

/** Past this many map radii a drop or a teammate off the map gets no marker on the rim */
const PIP_REACH = 4;

/** The light's soft edge on the map, in world units (the world's own fade band) */
const LIGHT_FADE = 150;

/** The map's night outside the lights, and the same clear */
const NIGHT = 'rgba(3, 6, 12, 0.55)';
const NIGHT_CLEAR = 'rgba(3, 6, 12, 0)';

/** A weapon's rim marker: the drop's blue, lighter, to stand out on the dark bezel */
const WEAPON_PIP = '#6cb4ff';

// Drops on the map: each its own shape as well as its colour (the green and blue of Item.js's meshes, lighter)
const DROPS = {
    xp: { color: '#7dffa8', r: 2.7, shape: 'diamond' }, // pale, to stand off the green grass
    weapon: { color: '#6cb4ff', r: 3.4, shape: 'diamond' },
    health: { color: '#ffffff', r: 3.2, shape: 'cross' },
    other: { color: '#ffffff', r: 2.5, shape: 'diamond' }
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
        // the plate under it, named for the run's place
        this.plate = container.querySelector('.mm-plate');
        this.place = container.querySelector('.mm-place');
        this.placeName = null;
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

        const name = (game.currentBiome && game.currentBiome.name) || '';
        if (this.place && name !== this.placeName) {
            this.placeName = name;
            this.place.textContent = name;
            this.plate.hidden = !name;
        }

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

        // The ground, painted once a run (its colours, its props, past the edge the lake, the forest or the
        // canyon) and laid down turned and slid under the player: one picture a frame however much is on it
        const field = activeField();
        const look = this.paint(field, game.currentBiome && game.currentBiome.id);
        const lights = lightSources(game.players, player, game.lighting.getCursorTarget());
        ctx.save();
        ctx.fillStyle = look.past; // past the painted world, the edge's own ground
        ctx.fillRect(0, 0, size, size);
        ctx.translate(half, half);
        ctx.rotate(yaw);
        ctx.scale(scale, scale);
        ctx.translate(-cx, -cy);
        ctx.drawImage(look.canvas, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
        ctx.restore();

        // the edge of play: a pale hairline over the shore, so where play stops reads on any ground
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
        ctx.strokeStyle = 'rgba(235, 245, 255, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.stroke(edge);

        // night outside the lights, as in the world: the lit ground (where foes show) in full colour, falling off
        // softly into the dark over the light's own fade (a hard rim read as a range ring, and the ice pools,
        // pale discs too, read as more lights)
        // One light (alone): one fill, its gradient clear inside and night past it. Several (co-op) are cut out of
        // a layer of night together, so one light's dark doesn't fall over another's ground.
        if (lights.length === 1) {
            const l = lights[0], lp = toMap(l.x, l.z), lr = Math.max(1, l.r * scale);
            const g = ctx.createRadialGradient(lp.x, lp.y, 0, lp.x, lp.y, lr);
            g.addColorStop(0, NIGHT_CLEAR);
            g.addColorStop(Math.max(0, 1 - LIGHT_FADE / l.r), NIGHT_CLEAR);
            g.addColorStop(1, NIGHT);
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, size, size);
        } else {
            if (!this.night) {
                this.night = document.createElement('canvas');
                this.night.width = this.night.height = size * dpr;
                this.nightCtx = this.night.getContext('2d', { willReadFrequently: true });
            }
            const nc = this.nightCtx;
            nc.setTransform(dpr, 0, 0, dpr, 0, 0);
            nc.globalCompositeOperation = 'copy';
            nc.fillStyle = NIGHT;
            nc.fillRect(0, 0, size, size);
            nc.globalCompositeOperation = 'destination-out';
            for (const l of lights) {
                const lp = toMap(l.x, l.z), lr = l.r * scale;
                if (lr < 1) continue;
                const hole = nc.createRadialGradient(lp.x, lp.y, 0, lp.x, lp.y, lr);
                hole.addColorStop(0, 'rgba(0, 0, 0, 1)');
                hole.addColorStop(Math.max(0, 1 - LIGHT_FADE / l.r), 'rgba(0, 0, 0, 1)');
                hole.addColorStop(1, 'rgba(0, 0, 0, 0)');
                nc.fillStyle = hole;
                nc.fillRect(lp.x - lr, lp.y - lr, lr * 2, lr * 2);
            }
            ctx.drawImage(this.night, 0, 0, size, size);
        }

        // depth: the face darkens towards the bezel
        if (!this.rim) {
            this.rim = ctx.createRadialGradient(half, half, half * 0.55, half, half, half);
            this.rim.addColorStop(0, 'rgba(0, 0, 0, 0)');
            this.rim.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
        }
        ctx.fillStyle = this.rim;
        ctx.fillRect(0, 0, size, size);
        // Players' facing cones, growing out of their dot, under the other dots (over them, the foe right in
        // front was the one dimmed). An arrowhead in their place was tried three ways (a swallow-tailed
        // chevron, a short triangle, a notched dart) and each read as pointing backwards at some angle.
        for (const p of game.players) {
            if (!p || p.health <= 0) continue;
            const pb = p.getBounds();
            const pos = toMap(pb.centerX, pb.centerY);
            if (Math.hypot(pos.x - half, pos.y - half) > half - 6) continue; // off the map: a marker on the rim
            const a = p.angle + yaw;
            const grad = ctx.createRadialGradient(pos.x, pos.y, 2, pos.x, pos.y, 34);
            grad.addColorStop(0, this.rgba(p.color || '#00ffff', 0.55));
            grad.addColorStop(1, this.rgba(p.color || '#00ffff', 0));
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.moveTo(pos.x, pos.y);
            ctx.arc(pos.x, pos.y, 34, a - 0.4, a + 0.4);
            ctx.closePath();
            ctx.fill();
        }

        // The dots are drawn a path a colour (and a fade step), one fill each: a fill a dot made the minimap
        // 5 ms of a frame with a late run's 1,500 drops and 500 foes on the map
        // A dot on a half pixel another dot of its colour already covers is skipped (a pile of drops is one dot)
        const dots = this.dots || (this.dots = new Map());
        for (const d of dots.values()) { d.n = 0; d.seen.clear(); }
        // shape: 'dot' for foes and shots, a 'diamond' or a 'cross' for drops (by colour alone, a health pack
        // read as a red foe and a weapon as an ice-blue one)
        const dot = (color, alpha, x, y, r, shape = 'dot') => {
            const key = `${color}|${alpha}|${shape}`;
            let d = dots.get(key);
            if (!d) dots.set(key, d = { color, alpha, shape, xs: [], n: 0, seen: new Set() });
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
                    const x = d.xs[i], y = d.xs[i + 1], r = d.xs[i + 2];
                    if (d.shape === 'diamond') {
                        ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
                    } else if (d.shape === 'cross') {
                        const b = r * 0.38;
                        ctx.rect(x - r, y - b, r * 2, b * 2);
                        ctx.rect(x - b, y - r, b * 2, r * 2);
                    } else {
                        ctx.moveTo(x + r, y);
                        ctx.arc(x, y, r, 0, Math.PI * 2);
                    }
                }
                if (outlined) {
                    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
                    ctx.lineWidth = 2; // half of it outside the mark: foes too (unedged, orange ones sank into the sand)
                    ctx.stroke();
                }
                ctx.fill();
                d.n = 0;
            }
            ctx.globalAlpha = 1;
        };

        // Items/powerups: always visible, ignore fog of war
        // Past the map's edge a weapon, a health pack while hurt, or a teammate gets a marker on the rim pointing
        // its way (one a colour a few degrees), fainter the farther it is
        const pips = this.pips || (this.pips = []);
        pips.length = 0;
        const pipSeen = this.pipSeen || (this.pipSeen = new Set());
        pipSeen.clear();
        const offMap = (color, x, y) => {
            const dx = x - half, dy = y - half, d = Math.hypot(dx, dy);
            if (d <= half - 6) return false;
            if (d > half * PIP_REACH) return true;
            const key = `${color}|${Math.round(Math.atan2(dy, dx) * 12)}`;
            if (!pipSeen.has(key)) {
                pipSeen.add(key);
                pips.push({ color, ux: dx / d, uy: dy / d, alpha: 1 - 0.3 * Math.min(1, (d - half) / (half * (PIP_REACH - 1))) });
            }
            return true;
        };
        const hurt = player.health < player.maxHealth;

        // Enemies: fog of war applies (same rule + fade band as the 3D renderer; its fade in 10 steps)
        if (lights.length > 0) {
            for (const enemy of game.enemies) {
                if (enemy.isDying) continue; // corpses are not threats
                const alpha = visibilityAt(lights, enemy.x, enemy.y);
                if (alpha < 0.3) continue; // the fade's faint fringe read as dirt on the glass

                const p = toMap(enemy.x + enemy.width / 2, enemy.y + enemy.height / 2);
                if (p.x < -4 || p.x > size + 4 || p.y < -4 || p.y > size + 4) continue;

                const col = ENEMY_SPRITE_COLORS[enemy.type];
                dot(col ? col.main : '#ff0000', Math.max(0.6, Math.ceil(alpha * 5) / 5), p.x, p.y, enemy.type === 'tank' ? 3.6 : 2.7);
            }
            flush(true);
        }

        // drops over the foes (under them, a foe on a weapon merged into one blot)
        const items = game.itemManager ? game.itemManager.items : [];
        for (const item of items) {
            const p = toMap(item.x, item.y);
            if ((item.type === 'weapon' || (item.type === 'health' && hurt)) && offMap(item.type === 'health' ? 'health' : WEAPON_PIP, p.x, p.y)) continue;
            if (p.x < -4 || p.x > size + 4 || p.y < -4 || p.y > size + 4) continue;
            const look = DROPS[item.type] || DROPS.other;
            dot(look.color, 1, p.x, p.y, look.r, look.shape);
        }
        flush(true);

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
            if (p !== player && offMap(color, pos.x, pos.y)) continue;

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

        // the rim's markers just inside the bezel, a dark edge round each: a wedge pointing out, blue for a weapon,
        // white for a health pack (a red one read as a foe; a cross, as a second pack close by), a teammate's colour
        ctx.lineJoin = 'round';
        for (const q of pips) {
            ctx.globalAlpha = q.alpha;
            ctx.beginPath();
            const tip = half - 2, back = tip - 8, w = 4.5;
            ctx.moveTo(half + q.ux * tip, half + q.uy * tip);
            ctx.lineTo(half + q.ux * back - q.uy * w, half + q.uy * back + q.ux * w);
            ctx.lineTo(half + q.ux * back + q.uy * w, half + q.uy * back - q.ux * w);
            ctx.closePath();
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.fillStyle = q.color === 'health' ? '#ffffff' : q.color;
            ctx.fill();
        }
        ctx.globalAlpha = 1;

        ctx.restore();
    }

    /**
     * The run's ground as a picture of the whole world (PAINT_SCALE px a world unit), painted the first time a
     * field is seen: the biome's ground mottled, its pools and props in their own colours seen from above, a
     * shadow under each, and past the edge what the world shows there. Kept until the field changes.
     * @returns {{canvas: HTMLCanvasElement, past: string}}
     */
    paint(field, biome) {
        const key = field || biome || 'none';
        if (this.look && this.lookKey === key) return this.look;
        this.lookKey = key;
        const look = LOOKS[biome] || LOOKS.neutral;
        const k = PAINT_SCALE;
        const canvas = this.look ? this.look.canvas : document.createElement('canvas');
        canvas.width = Math.round(CANVAS_WIDTH * k);
        canvas.height = Math.round(CANVAS_HEIGHT * k);
        const g = canvas.getContext('2d');
        g.setTransform(k, 0, 0, k, 0, 0);
        // a seeded random, so a run's map is the same every time it is painted
        let seed = 0x2F6E2B1 ^ (field && field.solids.length ? Math.round(field.solids[0].x * 7919) : 1);
        const rand = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 4294967296;
        };
        const disc = (x, y, r, color) => {
            g.fillStyle = color;
            g.beginPath();
            g.arc(x, y, r, 0, Math.PI * 2);
            g.fill();
        };

        // past the edge, everywhere first
        g.fillStyle = look.past;
        g.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
        const edge = new Path2D();
        if (field && field.boundary) {
            const bd = field.boundary, n = bd.radii.length;
            for (let i = 0; i < n; i++) {
                const th = (i / n) * Math.PI * 2;
                const x = bd.cx + Math.cos(th) * bd.radii[i], y = bd.cy + Math.sin(th) * bd.radii[i];
                if (i === 0) edge.moveTo(x, y); else edge.lineTo(x, y);
            }
        } else {
            edge.rect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
        }
        edge.closePath();
        // its texture (the forest's crowns, the plateau's scrub), then its bands along the edge, from outermost
        g.save();
        const outside = new Path2D();
        outside.rect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
        outside.addPath(edge);
        g.clip(outside, 'evenodd');
        if (look.pastSpots) {
            for (let i = 0; i < 2600; i++) {
                const [c, r0, r1] = look.pastSpots[Math.floor(rand() * look.pastSpots.length)];
                disc(rand() * CANVAS_WIDTH, rand() * CANVAS_HEIGHT, r0 + rand() * (r1 - r0), c);
            }
        }
        g.lineJoin = 'round';
        for (const [color, width] of look.bands) {
            g.strokeStyle = color;
            g.lineWidth = width * 2;
            g.stroke(edge);
        }
        // all of it a step darker than the ground: out of play reads as out (the drift and the cliffs alone, as
        // bright as the ground, read as a road through it)
        g.fillStyle = 'rgba(0, 0, 0, 0.35)';
        g.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
        g.restore();

        // the ground, mottled in broad soft patches
        g.save();
        g.clip(edge);
        g.fillStyle = look.ground;
        g.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
        for (let i = 0; i < 700; i++) {
            const x = rand() * CANVAS_WIDTH, y = rand() * CANVAS_HEIGHT, r = 60 + rand() * 220;
            const m = g.createRadialGradient(x, y, 0, x, y, r);
            const c = rand() < 0.5 ? look.light : look.dark;
            m.addColorStop(0, c);
            m.addColorStop(1, c.replace(/[\d.]+\)$/, '0)'));
            g.fillStyle = m;
            g.fillRect(x - r, y - r, r * 2, r * 2);
        }
        g.restore();

        if (field) {
            // pools: the ice pale with a bright rim, the quicksand wet and dark inside a dry crust
            for (const z of field.zones) {
                const zl = ZONES[z.kind];
                if (!zl) continue;
                disc(z.x, z.y, z.r, zl.rim);
                disc(z.x, z.y, z.r * 0.86, zl.fill);
            }
            // props: a shadow down and to the right, then each as seen from above, lit from the upper left
            for (const s of field.solids) disc(s.x + s.r * 0.3, s.y + s.r * 0.35, propSize(s) * 1.02, 'rgba(0, 0, 0, 0.4)');
            for (const s of field.solids) {
                const p = PROPS[s.kind === 'tree' && s.h < 40 ? 'stump' : s.kind === 'boulder' && s.snow ? 'snowrock' : s.kind] || PROPS.boulder;
                const r = propSize(s);
                if (p.lobes) {
                    // a crown: clumps round a middle, each lit on its upper left
                    const n = p.lobes;
                    for (let i = 0; i < n; i++) {
                        const a = s.rot + (i / n) * Math.PI * 2;
                        disc(s.x + Math.cos(a) * r * 0.55, s.y + Math.sin(a) * r * 0.55, r * 0.5, p.body);
                    }
                    disc(s.x, s.y, r * 0.6, p.body);
                    for (let i = 0; i < n; i++) {
                        const a = s.rot + (i / n) * Math.PI * 2;
                        disc(s.x + Math.cos(a) * r * 0.5 - r * 0.08, s.y + Math.sin(a) * r * 0.5 - r * 0.1, r * 0.3, p.top);
                    }
                    if (p.cap) disc(s.x - r * 0.1, s.y - r * 0.12, r * 0.3, p.cap);
                    continue;
                }
                disc(s.x, s.y, r, p.body);
                g.strokeStyle = 'rgba(0, 0, 0, 0.5)'; // a crisp edge: a solid thing, not a smudge
                g.lineWidth = 6;
                g.stroke();
                disc(s.x - r * 0.1, s.y - r * 0.12, r * 0.8, p.top);
                if (p.cap) disc(s.x - r * 0.16, s.y - r * 0.2, r * 0.5, p.cap);
            }
        }
        this.look = { canvas, past: look.past };
        return this.look;
    }

    /** '#rrggbb' -> 'rgba(r,g,b,a)' */
    rgba(hex, a) {
        const n = parseInt(hex.replace('#', ''), 16);
        return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
    }
}
