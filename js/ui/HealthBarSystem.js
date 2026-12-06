import * as THREE from 'three';
import { visibilityAt } from '../visibility.js';

/** Most bars shown at once (bars past it wait for a free slot: 2 draws hold them all) */
const MAX_BARS = 1024;
const BAR_W = 24;
const BAR_H = 5.0;
const INSET = 0.4;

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
        this.bgMat = new THREE.MeshBasicMaterial({ color: 0x000000, opacity: 0.5, ...onTop });
        // white: each fill's colour is its instance colour
        this.fgMat = new THREE.MeshBasicMaterial({ color: 0xffffff, opacity: 1.0, ...onTop });

        this.bgGeo = new THREE.PlaneGeometry(BAR_W, BAR_H);
        this.fgGeo = new THREE.PlaneGeometry(BAR_W - INSET, BAR_H - INSET);
        this.fgGeo.translate((BAR_W - INSET) / 2, 0, 0); // pivot left: the fill shrinks toward its left end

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
            _offset.set(-(BAR_W - INSET) / 2, 0, 0.1).applyQuaternion(q).add(_pos);
            _matrix.compose(_offset, q, _scale.set(pct, 1, 1));
            this.fgMesh.setMatrixAt(n, _matrix);
            // Green -> red. Lightness 0.4 keeps luminance under the bloom threshold so bars don't glow
            this.fgMesh.setColorAt(n, _color.setHSL(pct * 0.3, 1, 0.4));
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
