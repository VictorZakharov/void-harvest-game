import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { groundH } from './world/terrain.js';

/** Share of the way a teammate's light moves toward their latest report each tick (144 a second). */
const TEAMMATE_LIGHT_EASE = 0.12;
/** Online: how far each player's cursor light leans from white toward their colour. */
export const LIGHT_TINT = 0.45;
const WHITE = new THREE.Color(0xffffff);

/**
 * The reticle's shape at radius 1 (scaled to the spread): the HUD design's ring with a short tick across it at each
 * quarter, `w` its line's width. Flat on XY, as RingGeometry is.
 */
function reticleGeometry(inner, outer, tickIn, tickOut, w) {
    const parts = [new THREE.RingGeometry(inner, outer, 48)];
    for (let i = 0; i < 4; i++) {
        const tick = new THREE.PlaneGeometry(w, tickOut - tickIn);
        tick.translate(0, (tickIn + tickOut) / 2, 0);
        tick.rotateZ(i * Math.PI / 2);
        parts.push(tick);
    }
    return mergeGeometries(parts);
}

/**
 * Manages game lighting, including the cursor spotlight, 
 * ambient light, and the interactive aiming reticle.
 */
export class LightingManager {
    /**
     * @param {THREE.Scene} scene - The Three.js scene to add lights and reticles to.
     * @param {'high'|'low'} [quality='high'] - Low (js/Quality.js): smaller shadow maps.
     */
    constructor(scene, quality = 'high') {
        this.scene = scene;
        this.quality = quality;
        this.cursorLight = null;
        this.cursorGlow = null;
        this.p2Light = null; // New P2 Light
        /** Online: a cursor light per teammate, where theirs shines ({ player, light }[]). */
        this.teammateLights = [];
        this.reticle = null;
        this.reticleShadow = null;
        this.dirLight = null;
        this.ambientLight = null;

        this.init();
    }

    /** The quality changed (RenderingManager.applyShading, at a run's start): Low's shadow maps are half-size. */
    setShadowMaps(quality) {
        this.quality = quality;
        const low = quality === 'low';
        for (const [light, size] of [[this.cursorLight, low ? 1024 : 2048], [this.p2Light, low ? 512 : 1024]]) {
            if (!light) continue;
            light.shadow.mapSize.set(size, size);
            if (light.shadow.map) { light.shadow.map.dispose(); light.shadow.map = null; }
        }
    }

    /**
     * Initializes all light sources and visual reticle elements.
     */
    init() {
        // Cursor Light (Follows mouse)
        this.cursorLight = new THREE.SpotLight(0xffffff, 2.0);
        this.cursorLight.position.set(0, 200, 0);
        this.cursorLight.angle = Math.PI / 3;
        this.cursorLight.penumbra = 0.5;
        this.cursorLight.decay = 1.0;
        this.cursorLight.distance = 3000;
        this.cursorLight.castShadow = true;
        const map = this.quality === 'low' ? 1024 : 2048; // as setShadowMaps
        this.cursorLight.shadow.mapSize.width = map;
        this.cursorLight.shadow.mapSize.height = map;
        this.cursorLight.shadow.bias = -0.0005;
        this.cursorLight.shadow.normalBias = 1; // world units: at 0.02 rock faces turned from the light showed acne (a stipple of dark hatching)
        // The shadow camera's near plane sets how far its depth bias reaches: at three's default 0.5 (far
        // 3000) the bias above came to about 76 world units 400 out, so a prop's lower part cast nothing and
        // its shadow began well away from its foot. Nothing is within 30 of the light (it hangs 300 up).
        this.cursorLight.shadow.camera.near = 30;
        // Soft-edged props' shadows: three's PCF blurs over `radius` texels (1 drew them hard-edged), and a
        // little light still reaches into them (at full strength they were solid black)
        this.cursorLight.shadow.radius = 5;
        this.cursorLight.shadow.intensity = 0.85;
        this.scene.add(this.cursorLight);
        this.cursorLight.target.position.set(0, 0, 0);
        this.scene.add(this.cursorLight.target);

        // Cursor Glow (Bright point source)
        this.cursorGlow = new THREE.PointLight(0xffffff, 1.5, 900, 2);
        this.scene.add(this.cursorGlow);

        // Player 2 Personal Light (Hidden by default)
        this.p2Light = new THREE.SpotLight(0xffaa44, 2.0); // Orange tint for P2
        this.p2Light.position.set(0, 200, 0);
        this.p2Light.angle = Math.PI / 3;
        this.p2Light.penumbra = 0.5;
        this.p2Light.decay = 1.0;
        this.p2Light.distance = 3000;
        this.p2Light.castShadow = true;
        this.p2Light.shadow.mapSize.width = this.quality === 'low' ? 512 : 1024; // Lower res for secondary light
        this.p2Light.shadow.mapSize.height = this.quality === 'low' ? 512 : 1024;
        this.p2Light.shadow.radius = 3; // half the map's texels: about the cursor light's softness
        this.p2Light.shadow.intensity = 0.85;
        this.p2Light.shadow.bias = -0.0005;
        this.p2Light.shadow.normalBias = 1;
        this.p2Light.shadow.camera.near = 30; // as the cursor light's: a bias that reaches tens of units at 0.5
        this.p2Light.visible = false; // Initially hidden
        this.scene.add(this.p2Light);
        this.p2Light.target.position.set(0, 0, 0);
        this.scene.add(this.p2Light.target);

        // Reticle (Spread Indicator)
        // 1. Shadow/Outline
        const reticleShadowGeo = reticleGeometry(0.75, 1.05, 0.8, 1.16, 0.16);
        const reticleShadowMat = new THREE.MeshBasicMaterial({
            color: 0x000000,
            transparent: true,
            opacity: 0.8,
            side: THREE.DoubleSide,
            blending: THREE.NormalBlending,
            // drawn over everything: aimed at a rock or a tree, the ring on the ground behind it was hidden
            depthTest: false,
            depthWrite: false
        });
        this.reticleShadow = new THREE.Mesh(reticleShadowGeo, reticleShadowMat);
        this.reticleShadow.renderOrder = 998;
        this.reticleShadow.rotation.x = -Math.PI / 2;
        this.scene.add(this.reticleShadow);

        // 2. Main Glow
        const reticleGeo = reticleGeometry(0.8, 1.0, 0.84, 1.12, 0.06);
        const reticleMat = new THREE.MeshBasicMaterial({
            color: 0x00ffff,
            transparent: true,
            opacity: 1.0,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
            depthTest: false,
            depthWrite: false,
            toneMapped: false // Stays HDR-bright so the bloom pass gives it a neon halo
        });
        this.reticle = new THREE.Mesh(reticleGeo, reticleMat);
        this.reticle.renderOrder = 999;
        this.reticle.rotation.x = -Math.PI / 2;
        this.reticle.position.y = 0.5;
        this.scene.add(this.reticle);

        // Ambient Light
        this.ambientLight = new THREE.AmbientLight(0x000000, 0.0);
        this.scene.add(this.ambientLight);

        // Hemisphere fill: cool sky / dark ground bounce so shadowed areas
        // keep a hint of shape instead of collapsing to pure black.
        this.hemiLight = new THREE.HemisphereLight(0x334466, 0x080808, 0.35);
        this.scene.add(this.hemiLight);

        // Directional Light
        this.dirLight = new THREE.DirectionalLight(0xaaccff, 0.05);
        this.dirLight.position.set(500, 1000, 500);
        // no shadow map: at 0.05 its shadow didn't show, and its box (2000 wide round the world's origin) lay
        // off the field's middle where play starts; it cost 5-9 draws a frame
        this.dirLight.castShadow = false;
        this.dirLight.shadow.bias = -0.0005;
        this.dirLight.shadow.mapSize.width = 2048;
        this.dirLight.shadow.mapSize.height = 2048;
        this.dirLight.shadow.camera.near = 0.5;
        this.dirLight.shadow.camera.far = 2500;
        this.dirLight.shadow.camera.left = -1000;
        this.dirLight.shadow.camera.right = 1000;
        this.dirLight.shadow.camera.top = 1000;
        this.dirLight.shadow.camera.bottom = -1000;
        this.scene.add(this.dirLight);
    }

    /**
     * Updates the position and scale of lights and reticle based on player state and mouse target.
     * @param {THREE.Vector3} target - The 3D world position under the mouse cursor.
     * @param {Object} player - The player entity.
     */
    /**
     * Updates the position and scale of lights and reticle based on player state and mouse target.
     * @param {THREE.Vector3} target - The 3D world position under the mouse cursor.
     * @param {Object} p1 - Player 1 entity.
     * @param {Object} p2 - Player 2 entity (optional).
     */
    update(target, p1, p2) {
        // Update cursor light and glow (P1 Control)
        if (target) {
            const gy = groundH(target.x, target.z); // the ground at the cursor: on the plains' swells
            const radiusMultiplier = p1 ? (1 + p1.lightRadiusBonus) : 1;
            const lightHeight = 300 * radiusMultiplier;

            if (this.cursorLight) {
                this.cursorLight.position.set(target.x, lightHeight, target.z);
                this.cursorLight.target.position.set(target.x, gy, target.z);
                this.cursorLight.intensity = 800 * radiusMultiplier;
                this.cursorLight.distance = 3000 * radiusMultiplier;
            }
            if (this.cursorGlow) {
                this.cursorGlow.position.set(target.x, 20 + gy, target.z);
            }

            // Update P2 Personal Light
            if (this.p2Light) {
                if (p2 && p2.hasPersonalLight && !p2.isDowned && p2.health > 0) {
                    this.p2Light.visible = true;
                    // Follow P2
                    this.p2Light.position.set(p2.x + p2.width / 2, lightHeight, p2.y + p2.height / 2);
                    this.p2Light.target.position.set(p2.x + p2.width / 2, 0, p2.y + p2.height / 2);

                    // Match P1 Stats
                    this.p2Light.intensity = 800 * radiusMultiplier;
                    this.p2Light.distance = 3000 * radiusMultiplier;
                } else {
                    this.p2Light.visible = false;
                }
            }

            // Update reticle (P1)
            if (this.reticle && p1) {
                this.reticle.position.set(target.x, 2 + gy, target.z);
                const dx = target.x - (p1.x + p1.width / 2);
                const dz = target.z - (p1.y + p1.height / 2);
                const dist = Math.sqrt(dx * dx + dz * dz);
                const spreadRadius = Math.max(10, dist * Math.tan(p1.currentSpread));
                this.reticle.scale.set(spreadRadius, spreadRadius, 1);

                if (dist > p1.range) {
                    this.reticle.material.color.setHex(0x888888);
                } else {
                    this.reticle.material.color.setHex(0x00ffff);
                }

                if (this.reticleShadow) {
                    this.reticleShadow.position.copy(this.reticle.position);
                    this.reticleShadow.scale.set(spreadRadius, spreadRadius, 1);
                }
            }
        }
    }

    /**
     * Updates global light intensities based on player stats.
     * @param {Object} player - The player entity.
     */
    updateGlobalLights(player) {
        if (!player) return;
        const radiusMultiplier = 1 + player.lightRadiusBonus;

        if (this.cursorLight) {
            this.cursorLight.position.y = 300 * radiusMultiplier;
            this.cursorLight.intensity = 800 * radiusMultiplier;
            this.cursorLight.distance = 3000 * radiusMultiplier;
        }

        if (this.cursorGlow) {
            this.cursorGlow.distance = 900 * radiusMultiplier;
        }
    }

    /**
     * Online: one cursor light per teammate, like ours, without a shadow
     * (each shadow-mapped light is one more scene pass). Called when a run's
     * players are made, before its shaders are compiled: the number of
     * lights is part of every program, so it doesn't change mid-run (a
     * light no one needs goes dark, it isn't removed).
     * Every cursor light, ours too, takes on a tint of its player's colour.
     * @param {object[]} players the teammates (not this screen's player)
     * @param {object} [local] this screen's player (online); none: our light is white
     */
    setTeammates(players, local = null) {
        if (this.cursorLight) tintLight(this.cursorLight, local && local.color);
        while (this.teammateLights.length > players.length) {
            const { light } = this.teammateLights.pop();
            this.scene.remove(light, light.target);
            light.dispose();
        }
        while (this.teammateLights.length < players.length) {
            const light = new THREE.SpotLight(0xffffff, 0);
            light.angle = Math.PI / 3;
            light.penumbra = 0.5;
            light.decay = 1.0;
            light.castShadow = false;
            this.scene.add(light, light.target);
            this.teammateLights.push({ player: null, light });
        }
        players.forEach((p, i) => {
            const t = this.teammateLights[i];
            t.player = p;
            t.light.intensity = 0;
            tintLight(t.light, p.color);
            p.netLightAt = null;
        });
    }

    /**
     * Online: moves each teammate's light to where theirs shines (their
     * report: an offset from them, laid on their copy here), eased so it
     * glides between reports, sized by their own Light Radius picks.
     * Sets player.netLightAt { x, z }: where enemies show for them too
     * (visibility.js).
     */
    updateTeammates(players, local) {
        for (const t of this.teammateLights) {
            const p = t.player;
            const lit = p && players.includes(p) && p !== local && !p.netLeft && !p.isBledOut && p.health > 0 && p.netLightOffset;
            if (!lit) {
                t.light.intensity = 0;
                if (p) p.netLightAt = null;
                continue;
            }
            const x = p.x + p.netLightOffset.x;
            const z = p.y + p.netLightOffset.y;
            const at = p.netLightAt;
            if (!at) p.netLightAt = { x, z };
            else {
                at.x += (x - at.x) * TEAMMATE_LIGHT_EASE;
                at.z += (z - at.z) * TEAMMATE_LIGHT_EASE;
            }
            const mult = 1 + (p.lightRadiusBonus || 0);
            t.light.position.set(p.netLightAt.x, 300 * mult, p.netLightAt.z);
            t.light.target.position.set(p.netLightAt.x, 0, p.netLightAt.z);
            t.light.intensity = 800 * mult;
            t.light.distance = 3000 * mult;
        }
    }

    /**
     * Gets the current 3D position of the cursor light target.
     * @returns {THREE.Vector3|null}
     */
    getCursorTarget() {
        return this.cursorLight ? this.cursorLight.target.position : null;
    }
}

/** White, leaning LIGHT_TINT of the way toward this colour (none: white). */
export function tintLight(light, color) {
    light.color.copy(WHITE);
    if (color) light.color.lerp(new THREE.Color(color), LIGHT_TINT);
}
