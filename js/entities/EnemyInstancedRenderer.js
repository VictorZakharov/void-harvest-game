import * as THREE from 'three';
import { visibilityAt } from '../visibility.js';
import { ENEMY_SPRITE_COLORS } from '../constants.js';

import { EnemyInstancedAnimation } from './EnemyInstancedAnimation.js';
import { createFigureMesh, writeFigure, uploadFigures } from './EnemyFigure.js';
import { groundH } from '../world/terrain.js';

const ICE_GUN = 0x2a5578, GUN = 0x333333, FLASH = 0xffffff, FROZEN = 0x00ffff;

/**
 * Draws every enemy as a jointed figure (EnemyFigure.js), all of them in
 * one instanced draw: each frame it poses them (EnemyInstancedAnimation.js),
 * fades them by the fog of war, and topples the dying.
 */
export class EnemyInstancedRenderer {
    constructor(scene, maxEnemies = 2500) {
        this.scene = scene;
        this.maxEnemies = maxEnemies;

        this.figures = createFigureMesh(maxEnemies);
        this.figures.name = 'enemyFigures';
        this.meshes = { figures: this.figures };
        this.scene.add(this.figures);

        this.dummy = new THREE.Object3D();
        this._color = new THREE.Color();
        this._gun = new THREE.Color();

        // Death-topple scratch objects (avoid per-frame allocation)
        this._toppleMatrix = new THREE.Matrix4();
        this._toppleTemp = new THREE.Matrix4();
        this._toppleAxis = new THREE.Vector3();
        this._points = [];
    }

    /** Figure `i`'s opacity as last drawn (0 hidden by the fog of war). */
    opacityAt(i) {
        return this.figures.geometry.getAttribute('aBuild').getW(i);
    }

    /**
     * Builds the rigid "topple over" matrix for a dying enemy: a rotation
     * around a ground-level horizontal axis through the enemy's center,
     * perpendicular to its fall direction, premultiplied onto the figure so
     * it falls as one body while its joints give (FigureRig.deathPose).
     */
    _computeToppleMatrix(enemy, fallAngle) {
        const px = enemy.x + enemy.width / 2;
        const pz = enemy.y + enemy.height / 2;
        this._toppleAxis.set(enemy.fallDirZ, 0, -enemy.fallDirX).normalize();
        // M = T(pivot) * R(axis, angle) * T(-pivot), pivot slightly above
        // ground so the lying body rests on the surface
        this._toppleMatrix.makeRotationAxis(this._toppleAxis, fallAngle);
        const py = 4 + groundH(px, pz);
        this._toppleTemp.makeTranslation(-px, -py, -pz);
        this._toppleMatrix.multiply(this._toppleTemp);
        this._toppleTemp.makeTranslation(px, py, pz);
        this._toppleMatrix.premultiply(this._toppleTemp);
        return this._toppleMatrix;
    }

    /** @param {{x:number,z:number,r:number}[]|null} lights where enemies show (visibility.js); null shows all */
    update(enemies, dt, lights) {
        const mesh = this.figures, dummy = this.dummy;
        let i = 0;
        for (const enemy of enemies) {
            if (i >= this.maxEnemies) break;

            // 1 inside a light, fading over its edge band, 0 outside every light
            let alpha = lights ? visibilityAt(lights, enemy.x, enemy.y) : 1;
            if (alpha < 0.05) {
                dummy.position.set(0, -1000, 0);
                dummy.scale.set(0, 0, 0);
                dummy.updateMatrix();
                mesh.setMatrixAt(i, dummy.matrix);
                mesh.geometry.attributes.aBuild.setW(i, 0);
                i++;
                continue;
            }

            const state = EnemyInstancedAnimation.calculateState(enemy, dt);
            EnemyInstancedAnimation.applyBodyTransform(dummy, enemy, state);
            if (state.isDying) {
                alpha *= state.fade;
                if (state.fallAngle > 0.001) dummy.matrix.premultiply(this._computeToppleMatrix(enemy, state.fallAngle));
                EnemyInstancedAnimation.restOnGround(dummy.matrix, state, this._points);
            }
            mesh.setMatrixAt(i, dummy.matrix);

            this._color.set(ENEMY_SPRITE_COLORS[enemy.type].main);
            let gun = null;
            if (state.isShooter) gun = this._gun.setHex(enemy.type === 'ice' ? ICE_GUN : GUN);
            if (enemy.flashTime > 0) {
                this._color.setHex(FLASH);
                if (gun) gun.setHex(FLASH);
                enemy.flashTime -= dt;
            } else if (enemy.frozen) {
                this._color.setHex(FROZEN);
                if (gun) gun.setHex(FROZEN);
            }
            mesh.setColorAt(i, this._color);
            writeFigure(mesh, i, state.pose, state.build, alpha, gun);
            i++;
        }
        // upload only the slots in use: marking a whole attribute sent its
        // full capacity every frame (megabytes with a handful alive)
        uploadFigures(mesh, i);
    }
}
