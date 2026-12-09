import * as THREE from 'three';
import { warmPostProcessing } from './ShaderWarmup.js';
import { groundH } from './world/terrain.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BloomLevels, FinalPass } from './PostChain.js';
import { pickQuality, sceneRatio, QUALITY_KEY } from './Quality.js';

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
        this.gpuName = readGpuName(this.renderer);
        this.quality = pickQuality({ query: readQuery(), saved: readSaved(), gpu: this.gpuName });
        this.qualityWhy = readQuery() ? 'set' : (readSaved() === 'low' ? 'slow before' : (this.quality === 'low' ? 'GPU' : 'auto'));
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

    /**
     * Frames stayed slow mid-run (js/Quality.js SlowWatch): drop what needs no new program now (the pixel
     * ratio, the bloom) and remember Low for this device's next load, which also takes the cheaper ground and
     * shadows.
     */
    lowerQualityNow() {
        if (this.quality === 'low') return;
        this.quality = 'low';
        this.qualityWhy = 'slow';
        try { localStorage.setItem(QUALITY_KEY, 'low'); } catch { /* storage off: this load only */ }
        this.renderer.setPixelRatio(1);
        this.composer.setPixelRatio(1);
        if (this.bloomPass) this.bloomPass.enabled = false;
        this.onResize();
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
    updateCamera(targetX, targetZ, input) {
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
        this._camGy = this._camGy === undefined ? gy : this._camGy + (gy - this._camGy) * 0.08;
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
        this.composer.render();
    }
}

/** The GPU's name as the browser gives it ('' where it hides it). */
function readGpuName(renderer) {
    try {
        const gl = renderer.getContext();
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    } catch { return ''; }
}

/** ?quality=low|high, or null. */
function readQuery() {
    try {
        const q = new URLSearchParams(window.location.search).get('quality');
        return q === 'low' || q === 'high' ? q : null;
    } catch { return null; }
}

/** What a slow run saved for this device, or null. */
function readSaved() {
    try { return localStorage.getItem(QUALITY_KEY); } catch { return null; }
}
