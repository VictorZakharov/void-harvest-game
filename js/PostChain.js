import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * The frame's post chain after the scene is drawn, as two passes (Last Stand's chain): the bloom's levels, then
 * one pass to the screen that adds them, darkens the corners, tone maps and writes sRGB.
 *
 * three's UnrealBloomPass composited its levels into a target of their own and blended that back over the whole
 * frame, then a vignette pass and the OutputPass each read and wrote every pixel again: five passes over every
 * pixel of a half-float frame, 56% of the plains' GPU frame where the GPU is the limit (`lab parts`). The maths
 * here is theirs, in their order; only the trips through memory between them are gone.
 */

/** The bloom's bright pass and blurred levels alone: what's added to the frame is the final pass's. */
export class BloomLevels extends UnrealBloomPass {
    constructor(resolution, strength, radius, threshold) {
        super(resolution, strength, radius, threshold);
        this.needsSwap = false;
    }

    /** The blurred levels' textures, largest first. */
    get levels() {
        return this.renderTargetsVertical.map(t => t.texture);
    }

    render(renderer, writeBuffer, readBuffer) {
        renderer.getClearColor(this._oldClearColor);
        this._oldClearAlpha = renderer.getClearAlpha();
        const oldAutoClear = renderer.autoClear;
        renderer.autoClear = false;
        renderer.setClearColor(this.clearColor, 0);

        // 1. the bright areas, into a target half the frame's size
        this.highPassUniforms.tDiffuse.value = readBuffer.texture;
        this.highPassUniforms.luminosityThreshold.value = this.threshold;
        this._fsQuad.material = this.materialHighPassFilter;
        renderer.setRenderTarget(this.renderTargetBright);
        renderer.clear();
        this._fsQuad.render(renderer);

        // 2. each level blurred from the one before, each half the size
        let input = this.renderTargetBright;
        for (let i = 0; i < this.nMips; i++) {
            const m = this.separableBlurMaterials[i];
            this._fsQuad.material = m;
            m.uniforms.colorTexture.value = input.texture;
            m.uniforms.direction.value = UnrealBloomPass.BlurDirectionX;
            renderer.setRenderTarget(this.renderTargetsHorizontal[i]);
            renderer.clear();
            this._fsQuad.render(renderer);
            m.uniforms.colorTexture.value = this.renderTargetsHorizontal[i].texture;
            m.uniforms.direction.value = UnrealBloomPass.BlurDirectionY;
            renderer.setRenderTarget(this.renderTargetsVertical[i]);
            renderer.clear();
            this._fsQuad.render(renderer);
            input = this.renderTargetsVertical[i];
        }

        renderer.setClearColor(this._oldClearColor, this._oldClearAlpha);
        renderer.autoClear = oldAutoClear;
    }
}

const TONE = {
    [THREE.LinearToneMapping]: 'LINEAR_TONE_MAPPING',
    [THREE.ReinhardToneMapping]: 'REINHARD_TONE_MAPPING',
    [THREE.CineonToneMapping]: 'CINEON_TONE_MAPPING',
    [THREE.ACESFilmicToneMapping]: 'ACES_FILMIC_TONE_MAPPING',
    [THREE.AgXToneMapping]: 'AGX_TONE_MAPPING',
    [THREE.NeutralToneMapping]: 'NEUTRAL_TONE_MAPPING'
};

/**
 * The frame to the screen: the bloom's levels added (UnrealBloomPass's composite: each level's factor eased
 * toward its mirror by the radius), the corners darkened (the vignette), tone mapped and written as sRGB
 * (three's OutputPass).
 */
export class FinalPass extends Pass {
    /** @param {THREE.WebGLRenderer} renderer @param {BloomLevels} bloom */
    constructor(renderer, bloom) {
        super();
        this.bloom = bloom;
        /** The vignette on (the lab's `parts` turns it off to time it). */
        this.grade = true;
        const levels = bloom.levels;
        // raw: three's own tone mapping and colour space chunks aren't put in front of it (as its OutputPass)
        this.material = new THREE.RawShaderMaterial({
            name: 'FinalPass',
            uniforms: {
                tDiffuse: { value: null },
                blur1: { value: levels[0] },
                blur2: { value: levels[1] },
                blur3: { value: levels[2] },
                blur4: { value: levels[3] },
                blur5: { value: levels[4] },
                bloomStrength: { value: bloom.strength },
                bloomRadius: { value: bloom.radius },
                bloomFactors: { value: [1.0, 0.8, 0.6, 0.4, 0.2] },
                bloomTint: { value: bloom.bloomTintColors },
                vignetteDarkness: { value: 0.85 },
                vignetteOffset: { value: 1.15 },
                toneMappingExposure: { value: 1 }
            },
            vertexShader: /* glsl */`
                precision highp float;
                uniform mat4 modelViewMatrix;
                uniform mat4 projectionMatrix;
                attribute vec3 position;
                attribute vec2 uv;
                varying vec2 vUv;
                void main() {
                    vUv = uv;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }
            `,
            fragmentShader: /* glsl */`
                precision highp float;
                uniform sampler2D tDiffuse;
                uniform sampler2D blur1, blur2, blur3, blur4, blur5;
                uniform float bloomStrength;
                uniform float bloomRadius;
                uniform float bloomFactors[5];
                uniform vec3 bloomTint[5];
                uniform float vignetteDarkness;
                uniform float vignetteOffset;
                #include <tonemapping_pars_fragment>
                #include <colorspace_pars_fragment>
                varying vec2 vUv;

                float lerpBloomFactor(const in float factor) {
                    return mix(factor, 1.2 - factor, bloomRadius);
                }

                void main() {
                    vec4 color = texture2D(tDiffuse, vUv);
                    if (bloomStrength > 0.0) {
                        color += bloomStrength * (
                            lerpBloomFactor(bloomFactors[0]) * vec4(bloomTint[0], 1.0) * texture2D(blur1, vUv) +
                            lerpBloomFactor(bloomFactors[1]) * vec4(bloomTint[1], 1.0) * texture2D(blur2, vUv) +
                            lerpBloomFactor(bloomFactors[2]) * vec4(bloomTint[2], 1.0) * texture2D(blur3, vUv) +
                            lerpBloomFactor(bloomFactors[3]) * vec4(bloomTint[3], 1.0) * texture2D(blur4, vUv) +
                            lerpBloomFactor(bloomFactors[4]) * vec4(bloomTint[4], 1.0) * texture2D(blur5, vUv));
                    }

                    vec2 uv = (vUv - 0.5) * 2.0;
                    float vignette = smoothstep(vignetteOffset + 0.5, vignetteOffset - 0.6, length(uv));
                    color.rgb *= mix(1.0 - vignetteDarkness, 1.0, vignette);

                    #if defined(LINEAR_TONE_MAPPING)
                        color.rgb = LinearToneMapping(color.rgb);
                    #elif defined(REINHARD_TONE_MAPPING)
                        color.rgb = ReinhardToneMapping(color.rgb);
                    #elif defined(CINEON_TONE_MAPPING)
                        color.rgb = CineonToneMapping(color.rgb);
                    #elif defined(ACES_FILMIC_TONE_MAPPING)
                        color.rgb = ACESFilmicToneMapping(color.rgb);
                    #elif defined(AGX_TONE_MAPPING)
                        color.rgb = AgXToneMapping(color.rgb);
                    #elif defined(NEUTRAL_TONE_MAPPING)
                        color.rgb = NeutralToneMapping(color.rgb);
                    #endif

                    #ifdef SRGB_TRANSFER
                        color = sRGBTransferOETF(color);
                    #endif
                    gl_FragColor = color;
                }
            `,
            depthTest: false,
            depthWrite: false
        });
        this.setDefines(renderer);
        this._fsQuad = new FullScreenQuad(this.material);
    }

    /** Tone mapping and colour space as the renderer has them (set before the warm-up compiles it). */
    setDefines(renderer) {
        if (this._tone === renderer.toneMapping && this._space === renderer.outputColorSpace) return;
        this._tone = renderer.toneMapping;
        this._space = renderer.outputColorSpace;
        const defines = {};
        if (THREE.ColorManagement.getTransfer(this._space) === THREE.SRGBTransfer) defines.SRGB_TRANSFER = '';
        if (TONE[this._tone]) defines[TONE[this._tone]] = '';
        this.material.defines = defines;
        this.material.needsUpdate = true;
    }

    render(renderer, writeBuffer, readBuffer) {
        this.setDefines(renderer);
        const u = this.material.uniforms;
        u.tDiffuse.value = readBuffer.texture;
        u.toneMappingExposure.value = renderer.toneMappingExposure;
        u.bloomStrength.value = this.bloom.enabled ? this.bloom.strength : 0;
        u.bloomRadius.value = this.bloom.radius;
        u.vignetteDarkness.value = this.grade ? 0.85 : 0;
        renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
        this._fsQuad.render(renderer);
    }

    dispose() {
        this.material.dispose();
        this._fsQuad.dispose();
    }
}
