import * as THREE from 'three';
import { visibilityAt } from '../visibility.js';

/** Most bars shown at once (bars past it wait for a free slot: 2 draws hold them all) */
const MAX_BARS = 1024;
const BAR_W = 24;
const BAR_H = 5.0;
/** The fill's inset from the track's edge (the player's bar's: 14% of its height) */
const INSET = 0.7;
/** The fill lit along its top, as the player's bar is: shares of its colour, top to bottom */
const LIT = [1.15, 1, 0.78];

/**
 * A rounded bar `w` by `h` (ends as round as the player's bar's), its left end at x = `x0`; with `lit`, vertex
 * colours light its top (they multiply each instance's colour).
 */
function roundedBar(w, h, x0, lit) {
    const r = h * 0.34, x1 = x0 + w, y0 = -h / 2, y1 = h / 2;
    const shape = new THREE.Shape();
    shape.moveTo(x0 + r, y0);
    shape.lineTo(x1 - r, y0);
    shape.quadraticCurveTo(x1, y0, x1, y0 + r);
    shape.lineTo(x1, y1 - r);
    shape.quadraticCurveTo(x1, y1, x1 - r, y1);
    shape.lineTo(x0 + r, y1);
    shape.quadraticCurveTo(x0, y1, x0, y1 - r);
    shape.lineTo(x0, y0 + r);
    shape.quadraticCurveTo(x0, y0, x0 + r, y0);
    const geo = new THREE.ShapeGeometry(shape, 3);
    if (lit) {
        const pos = geo.attributes.position, colors = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
            const t = (y1 - pos.getY(i)) / h; // 0 at the top
            const k = t < 0.45 ? LIT[0] + (LIT[1] - LIT[0]) * (t / 0.45) : LIT[1] + (LIT[2] - LIT[1]) * ((t - 0.45) / 0.55);
            colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = k;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    return geo;
}

const _pos = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _color = new THREE.Color();
const _noTurn = new THREE.Quaternion();

/**
 * The foes' health bars: a damaged foe in light shows one over its head, green to red, for a second after it was
 * last hit or seen.
 *
 * Drawn as two instanced meshes (the backs, then the fills), so all the bars on screen are 2 draws. They were a
 * group of two meshes per foe, each fill with its own material: a late run's swarm drew 250-300 bars, 2 draws and a
 * material switch each, and their cost grew with the foes on screen.
 */
export class HealthBarSystem {
    constructor(scene) {
        this.scene = scene;
        /** @type {Map<Enemy, {lastHealth:number, visibilityTimer:number}>} */
        this.bars = new Map();

        const onTop = { transparent: true, depthTest: false, depthWrite: false };
        // the player's bar's look (PlayerOverheadUI): a dark rounded track, the fill rounded and lit along its top
        this.bgMat = new THREE.MeshBasicMaterial({ color: 0x040a0e, opacity: 0.82, ...onTop });
        // white: each fill's colour is its instance colour, times its vertex colours (the lit top)
        this.fgMat = new THREE.MeshBasicMaterial({ color: 0xffffff, opacity: 1.0, vertexColors: true, ...onTop });

        this.bgGeo = roundedBar(BAR_W, BAR_H, -BAR_W / 2, false);
        // pivot left: the fill shrinks toward its left end
        this.fgGeo = roundedBar(BAR_W - INSET * 2, BAR_H - INSET * 2, 0, true);

        const pool = (geo, mat, order) => {
            const mesh = new THREE.InstancedMesh(geo, mat, MAX_BARS);
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            mesh.frustumCulled = false; // its bounds are the template's: the bars are placed map-wide
            mesh.renderOrder = order;   // over the world, the fills over their backs
            mesh.count = 0;
            mesh.visible = false;       // an empty pool would still draw
            mesh.name = 'healthBars';
            scene.add(mesh);
            return mesh;
        };
        this.bgMesh = pool(this.bgGeo, this.bgMat, 999);
        this.fgMesh = pool(this.fgGeo, this.fgMat, 1000);
        // Instance colour from the start: three adds it at the first setColorAt, which changes the program (the
        // run's shader warm-up compiles the program the bars draw with)
        this.fgMesh.setColorAt(0, _color.setRGB(1, 1, 1));
        this.fgMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }

    /**
     * Starts tracking the enemy's bar (hidden until it is hurt and seen).
     * @param {Enemy} enemy
     */
    register(enemy) {
        if (this.bars.has(enemy)) return;
        this.bars.set(enemy, { lastHealth: enemy.health, visibilityTimer: 0 });
    }

    /**
     * Stops showing the enemy's bar.
     * @param {Enemy} enemy
     */
    unregister(enemy) {
        this.bars.delete(enemy);
    }

    /**
     * Places every bar that shows this frame.
     * @param {THREE.Camera} camera
     * @param {{x:number,z:number,r:number}[]|null} lights - Where enemies show (visibility.js).
     * @param {Array<Enemy>} activeEnemies - List of currently active enemies for reconciliation.
     */
    update(camera, lights, activeEnemies) {
        // Orphans (removed from the game without unregister) are dropped
        const activeSet = activeEnemies ? new Set(activeEnemies) : null;

        // Time constant approx for 60fps (1.0 scale)
        const DECAY_RATE = 1.0 / 60.0;
        const q = camera ? camera.quaternion : _noTurn;
        let n = 0;

        for (const [enemy, bar] of this.bars) {
            if (enemy.health <= 0 || (activeSet && !activeSet.has(enemy))) {
                this.bars.delete(enemy); // deleting the current entry is safe while iterating a Map
                continue;
            }

            // Hit (also in the dark): show for a second
            if (enemy.health < bar.lastHealth) bar.visibilityTimer = 1.0;
            bar.lastHealth = enemy.health;

            // In any light (the cursor's or a teammate's): refresh the timer
            if (lights && visibilityAt(lights, enemy.x + enemy.width / 2, enemy.y + enemy.height / 2) > 0) {
                bar.visibilityTimer = 1.0;
            }
            if (bar.visibilityTimer > 0) bar.visibilityTimer -= DECAY_RATE;

            // Only damaged foes show a bar, while the timer runs
            if (!(enemy.health < enemy.maxHealth && bar.visibilityTimer > 0) || n >= MAX_BARS) continue;

            // Tank is tall (~75), others ~60
            let heightOffset = 70;
            if (enemy.type === 'tank') heightOffset = 90;
            if (enemy.type === 'shooter') heightOffset = 75;
            _pos.set(enemy.x + enemy.width / 2, heightOffset, enemy.y + enemy.height / 2);

            // Billboard: the back centred, the fill from its left inner edge, a hair in front
            _matrix.compose(_pos, q, _scale.set(1, 1, 1));
            this.bgMesh.setMatrixAt(n, _matrix);

            const pct = Math.max(0, enemy.health / enemy.maxHealth);
            _offset.set(-(BAR_W - INSET * 2) / 2, 0, 0.1).applyQuaternion(q).add(_pos);
            _matrix.compose(_offset, q, _scale.set(pct, 1, 1));
            this.fgMesh.setMatrixAt(n, _matrix);
            // Green -> red. Lightness 0.36 (0.41 at the lit top) keeps luminance under the bloom threshold so bars
            // don't glow
            this.fgMesh.setColorAt(n, _color.setHSL(pct * 0.3, 1, 0.36));
            n++;
        }

        for (const mesh of [this.bgMesh, this.fgMesh]) {
            mesh.count = n;
            mesh.visible = n > 0;
            if (n > 0) mesh.instanceMatrix.needsUpdate = true;
        }
        if (n > 0) this.fgMesh.instanceColor.needsUpdate = true;
    }

    /** Forgets every bar (a new run). */
    clear() {
        this.bars.clear();
        for (const mesh of [this.bgMesh, this.fgMesh]) {
            mesh.count = 0;
            mesh.visible = false;
        }
    }
}
