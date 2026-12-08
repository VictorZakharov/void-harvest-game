import * as THREE from 'three';

const NO_FLIP = THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '');

/**
 * A two-sided material for foliage whose normals all point up (grass, reeds): both faces lit as the ground is.
 * three's DoubleSide turns the normal round on a back face, which pointed these down and drew them black, so
 * the leaves were made twice, once a winding; here the turn is left out and each leaf is made once.
 * @template {THREE.Material} M
 * @param {M} mat
 * @returns {M}
 */
export function upLit(mat) {
    mat.side = THREE.DoubleSide;
    const before = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
        before?.call(mat, shader, renderer);
        shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', NO_FLIP);
    };
    const key = mat.customProgramCacheKey?.bind(mat);
    mat.customProgramCacheKey = () => (key ? key() : '') + '|upLit';
    return mat;
}
