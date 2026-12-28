import * as THREE from 'three';
import { warmPostProcessing } from './ShaderWarmup.js';
import { groundH } from './world/terrain.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BloomLevels, FinalPass } from './PostChain.js';
import { easeShare } from './systems/CameraSystem.js';
import { pickQuality, sceneRatio, readSetting, QUALITY_KEY, QUALITY_SETTING_KEY } from './Quality.js';

/**
 * Manages the Three.js rendering pipeline, including scene setup,
 * camera control, and the render loop.
 */
export class RenderingManager {
    /**
     * @param {HTMLCanvasElement} canvas - The canvas to render onto.
     * @param {number} canvasWidth - Logical width of the game area.
     * @param {number} canvasHeight - Logical height of the game area.
     */
    constructor(canvas, canvasWidth, canvasHeight) {
        this.canvas = canvas;
        this.canvasWidth = canvasWidth;
        this.canvasHeight = canvasHeight;
        this.scene = new THREE.Scene();
        this.camera3D = null;
        this.renderer = null;
        this.composer = null;
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();
        this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

        // Camera Orbital State
        this.camYaw = 0;
        this.camPitch = Math.PI / 4;
        this.camDist = 500; // Started 2x closer (was 1000)

        this.init();
    }

    /**
     * Initializes the Three.js renderer and camera.
     */
    init() {
        this.scene.background = new THREE.Color(0x000000);
        this.scene.fog = new THREE.FogExp2(0x000000, 0);

        const aspect = this.canvas.clientWidth / this.canvas.clientHeight;
        this.camera3D = new THREE.PerspectiveCamera(60, aspect, 0.1, 5000);

        // no antialias: the scene is drawn into the composer's own target (one sample a pixel), and the canvas only
        // takes the final pass's full-screen quad, whose edges are the screen's: 4 samples bought nothing
        this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false });
        // High or Low (js/Quality.js), chosen before anything compiles: the shadow type and the ground's
        // material are in every program
        this.forced = readQuery();
        this.qualitySetting = readSetting(readStored(QUALITY_SETTING_KEY));
        this.quality = pickQuality({ query: this.forced, setting: this.qualitySetting, saved: readStored(QUALITY_KEY) });
        this.qualityWhy = this.forced ? 'address' : this.qualitySetting !== 'auto' ? 'set'
            : (this.quality === 'low' ? 'auto, slow before' : 'auto');
        /** The quality the ground, the shadows and the drawing path are built for: they follow `quality` in
         * applyShading (mid-run at once, game.applyQualityNow; else at a run's start). */
        this.shading = this.quality;
        /** Low draws the scene straight to the screen, three's tone mapping in each material: no offscreen
         * half-float image and no full-screen pass after it (memory traffic a phone's GPU pays for every frame). */
        this.direct = this.shading === 'low';
        this.renderer.setPixelRatio(sceneRatio(this.quality, window.devicePixelRatio));
        this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight, false);
        // Checking each new shader program for errors (getProgramInfoLog) waits
        // for the driver to finish it: a frame stall per program. Dev builds only.
        /* global __DEV__ */
        this.renderer.debug.checkShaderErrors = typeof __DEV__ === 'undefined' || __DEV__;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = this.quality === 'low'
            ? THREE.BasicShadowMap // Low: one tap a pixel
            : THREE.PCFShadowMap; // (three r182 turns PCFSoft into this anyway, with a warning; its blur is each light's shadow.radius)
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.15;

        this.initPostProcessing();

        window.addEventListener('resize', () => this.onResize());
    }

    /**
     * Builds the post-processing chain: the scene drawn, the bloom's levels, then one pass to the screen
     * (bloom added, vignette, tone mapping, sRGB): js/PostChain.js.
     * Bloom only picks up HDR emissives (toneMapped:false materials) and hot light spots.
     */
    initPostProcessing() {
        const width = this.canvas.clientWidth;
        const height = this.canvas.clientHeight;

        this.composer = new EffectComposer(this.renderer);
        this.composer.setPixelRatio(sceneRatio(this.quality, window.devicePixelRatio));
        this.composer.setSize(width, height);

        this.composer.addPass(new RenderPass(this.scene, this.camera3D));

        this.bloomPass = new BloomLevels(
            new THREE.Vector2(width, height),
            0.55,   // strength: noticeable neon glow without washing out
            0.6,    // radius: soft halo spread
            0.85    // threshold: only genuinely bright pixels bloom
        );
        this.composer.addPass(this.bloomPass);
        this.bloomPass.enabled = this.quality !== 'low';

        this.finalPass = new FinalPass(this.renderer, this.bloomPass);
        this.composer.addPass(this.finalPass);
        // Their programs compile in the background now, not on the first run's first frame
        warmPostProcessing(this);
    }

    /** Auto is on: frames are watched (game.js), and slow ones choose Low. */
    get qualityAuto() {
        return !this.forced && this.qualitySetting === 'auto';
    }

    /**
     * Draw at `quality` from now: the pixel ratio and the bloom change here (no new program); the ground and the
     * shadows in applyShading, which game.applyQualityNow calls at once mid-run and a run's start otherwise.
     */
    setQuality(quality, why) {
        this.qualityWhy = why;
        if (quality === this.quality) return;
        this.quality = quality;
        const r = sceneRatio(quality, window.devicePixelRatio);
        this.renderer.setPixelRatio(r);
        this.composer.setPixelRatio(r);
        if (this.bloomPass) this.bloomPass.enabled = quality !== 'low';
        this.onResize();
    }

    /** Auto: frames stayed slow (js/Quality.js SlowWatch). Low from now, remembered for this browser. */
    lowerQualityNow() {
        if (!this.qualityAuto || this.quality === 'low') return;
        try { localStorage.setItem(QUALITY_KEY, 'low'); } catch { /* storage off: this load only */ }
        this.setQuality('low', 'auto, slow');
    }

    /**
     * The pause menu's Render quality: 'auto' | 'high' | 'low', kept in this browser. Auto goes back to what it
     * found before (Low if frames were slow here); High and Low are the player's and stay.
     */
    setQualitySetting(setting) {
        this.qualitySetting = readSetting(setting);
        try { localStorage.setItem(QUALITY_SETTING_KEY, this.qualitySetting); } catch { /* storage off: this load only */ }
        if (this.forced) return; // ?quality= holds this load
        const q = pickQuality({ setting: this.qualitySetting, saved: readStored(QUALITY_KEY) });
        this.setQuality(q, this.qualitySetting === 'auto' ? (q === 'low' ? 'auto, slow before' : 'auto') : 'set');
    }

    /**
     * The ground and the shadows for the quality chosen, before a shader warm-up: at a run's start
     * (GameSessionManager.start), or mid-run with the run held still (game.applyQualityNow): every program changes. Low's ground is Lambert
     * with the biome's colour map, High's Standard with all its maps; Low's shadows one tap on
     * half-size maps.
     */
    applyShading(game) {
        // Low: the hero's own light casts no shadow (the cursor's does), one shadow pass over the scene fewer
        if (this.shading === 'low' || this.quality === 'low') {
            for (const p of game.players || []) {
                if (p.netRemote) continue; // a partner's light never casts here (NetSession)
                if (p.visuals && p.visuals.spotLight) p.visuals.spotLight.castShadow = this.quality !== 'low';
            }
        }
        if (this.shading === this.quality) return;
        this.shading = this.quality;
        const low = this.quality === 'low';
        this.direct = low; // the warm-up after this compiles for the screen
        const old = game.groundMaterial;
        if (old && game.groundMesh) {
            game.groundMaterial = low
                ? new THREE.MeshLambertMaterial({ color: 0x224422 })
                : new THREE.MeshStandardMaterial({ color: 0x224422, roughness: 0.8, metalness: 0.1 });
            game.groundMesh.material = game.groundMaterial;
            old.dispose();
            // the biome's maps on the new one: without them a run switched under way played on flat green
            if (game.sessionManager) game.sessionManager.applyGroundLook();
        }
        this.renderer.shadowMap.type = low ? THREE.BasicShadowMap : THREE.PCFShadowMap;
        if (game.lighting) game.lighting.setShadowMaps(this.quality);
        // the shadow type is in every lit program
        this.scene.traverse((o) => {
            const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
            for (const m of mats) m.needsUpdate = true;
        });
    }

    /**
     * Handles canvas resizing and updates camera aspect ratio.
     */
    onResize() {
        if (!this.canvas) return;
        const width = this.canvas.clientWidth;
        const height = this.canvas.clientHeight;
        if (this.camera3D) {
            this.camera3D.aspect = width / height;
            this.camera3D.updateProjectionMatrix();
        }
        if (this.renderer) {
            this.renderer.setSize(width, height, false);
        }
        if (this.composer) {
            this.composer.setSize(width, height);
        }
        if (this.bloomPass) {
            this.bloomPass.resolution.set(width, height);
        }
    }

    /** A point of the ground (game x, y) on the page, in client px; null before the camera exists. */
    worldToClient(x, z) {
        if (!this.camera3D || !this.canvas) return null;
        if (!this._project) this._project = new THREE.Vector3();
        const v = this._project.set(x, 0, z).project(this.camera3D);
        const rect = this.canvas.getBoundingClientRect();
        return { x: rect.left + (v.x + 1) / 2 * rect.width, y: rect.top + (1 - v.y) / 2 * rect.height };
    }

    /**
     * Projects a 2D screen coordinate into a 3D world position on the ground plane.
     * @param {number} mouseX - Screen X coordinate.
     * @param {number} mouseY - Screen Y coordinate.
     * @returns {THREE.Vector3} The 3D world position.
     */
    getMouseWorldPosition(mouseX, mouseY) {
        const ndcX = (mouseX / this.canvasWidth) * 2 - 1;
        const ndcY = -(mouseY / this.canvasHeight) * 2 + 1;
        this.mouse.set(ndcX, ndcY);

        this.raycaster.setFromCamera(this.mouse, this.camera3D);
        const target = new THREE.Vector3();
        // the ground under the cursor: on the plains' swells, the flat plane at the height found, a few times
        this.groundPlane.constant = 0;
        for (let k = 0; k < 4; k++) {
            if (!this.raycaster.ray.intersectPlane(this.groundPlane, target)) break;
            const h = groundH(target.x, target.z);
            if (Math.abs(h + this.groundPlane.constant) < 0.05) break;
            this.groundPlane.constant = -h;
        }
        this.groundPlane.constant = 0;
        return target;
    }

    /**
     * Updates camera position and rotation based on target position and input.
     * @param {number} targetX - The target center X.
     * @param {number} targetZ - The target center Z (Y in 2D).
     * @param {Object} input - The input handler.
     */
    updateCamera(targetX, targetZ, input, dt) {
        if (!input) return;

        // Handle Camera Rotation
        if (input.rightMouseDown) {
            const deltas = input.getDeltas();
            const sensitivity = 0.01;
            this.camYaw -= deltas.x * sensitivity;
            this.camPitch -= deltas.y * sensitivity;

            const minPitch = 0.5;
            const maxPitch = Math.PI / 2 - 0.1;
            this.camPitch = Math.max(minPitch, Math.min(maxPitch, this.camPitch));
        } else {
            input.getDeltas();
        }

        // Handle Camera Zoom
        const zoomDelta = input.getZoomDelta();
        if (zoomDelta !== 0) {
            const zoomSpeed = 50;
            this.camDist += zoomDelta * zoomSpeed;
            this.camDist = Math.max(100, Math.min(750, this.camDist)); // Scaled limits (was 200/1500)
        }

        // over the ground's height there (the plains' swells), eased so the camera never bobs
        const gy = groundH(targetX, targetZ);
        this._camGy = this._camGy === undefined ? gy : this._camGy + (gy - this._camGy) * easeShare(0.08, dt);
        const hRadius = this.camDist * Math.cos(this.camPitch);
        const camY = this.camDist * Math.sin(this.camPitch) + this._camGy;
        const camX = targetX + hRadius * Math.sin(this.camYaw);
        const camZ = targetZ + hRadius * Math.cos(this.camYaw);

        this.camera3D.position.set(camX, camY, camZ);
        this.camera3D.lookAt(targetX, 10 + this._camGy, targetZ);
    }

    /**
     * Applies a shake offset to the camera position.
     * @param {number} amount - Intensity of the shake.
     * @param {string} state - Current game state.
     */
    applyShake(amount, state) {
        if (amount > 0 && state !== 'gameover') {
            this.camera3D.position.x += (Math.random() - 0.5) * amount * 2;
            this.camera3D.position.z += (Math.random() - 0.5) * amount * 2;
        }
    }

    /**
     * Adjusts fog density based on camera height to maintain visual clarity.
     * @param {number} baseFogDensity - The configured fog density for the current biome.
     * @param {number} baseCameraHeight - Reference camera height.
     * @param {number} defaultFogDensity - Fallback fog density.
     */
    updateFog(baseFogDensity, baseCameraHeight, defaultFogDensity) {
        if (this.scene.fog) {
            const currentHeight = this.camera3D.position.y;
            const height = Math.max(100, currentHeight);
            const scale = baseCameraHeight / height;
            const base = (typeof baseFogDensity !== 'undefined') ? baseFogDensity : defaultFogDensity;
            this.scene.fog.density = base * scale;
        }
    }

    /**
     * Renders the current frame through the post-processing chain.
     */
    render() {
        // the pause menu's Profile this spot (js/ui/SpotProfiler.js): the scene not drawn, or a part hidden for this
        // draw alone (whatever the frame's own logic set visible), with no program changed
        if (this.profileSkip) return;
        const hidden = this.profileHide ? this.profileHide().filter(o => o.visible) : null;
        if (hidden) for (const o of hidden) o.visible = false;
        try {
            if (this.direct) {
                this.renderer.setRenderTarget(null);
                this.renderer.render(this.scene, this.camera3D);
            } else {
                this.composer.render();
            }
        } finally {
            if (hidden) for (const o of hidden) o.visible = true;
        }
    }
}

/** ?quality=low|high, or null. */
function readQuery() {
    try {
        const q = new URLSearchParams(window.location.search).get('quality');
        return q === 'low' || q === 'high' ? q : null;
    } catch { return null; }
}

/** A value kept in this browser, or null. */
function readStored(key) {
    try { return localStorage.getItem(key); } catch { return null; }
}
