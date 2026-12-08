import * as THREE from 'three';
import { POLAR_VORTEX_RADIUS, POLAR_VORTEX_INNER_RADIUS_RATIO } from '../constants.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BONE, figureParts } from './FigureParts.js';
import { figureUniforms, skinFigureMaterial } from './EnemyFigure.js';

/** The torso group's height: the figure's waist (its pose lowers it as the legs bend). */
export const TORSO_Y = 40;

export class PlayerMeshFactory {
    /**
     * Creates the player mesh hierarchy.
     * @param {Object} player - The player entity (for dimensions).
     * @returns {Object} { group, components, vortexMesh, stasisParticles }
     */
    static create(player, color = 0x00ffff) {
        const group = new THREE.Group();
        group.name = 'PlayerGroup';
        const components = {};

        // The jointed figure (FigureParts.js, the enemies' own), drawn by the
        // enemies' skinning shader (EnemyFigure.js) from one set of pose
        // uniforms that PlayerVisuals writes: each limb one smooth tube,
        // bending through its joints. One mesh per material: the body, the
        // legs (a slow tints them alone, PlayerVisuals' freeze), the head and
        // neck, the eyes, each gun. The torso group sits at the waist (the
        // pose lowers it, a downed player turns it over); the meshes hang in
        // it at the figure's own origin, the feet.
        const figure = figureUniforms();
        components.figure = figure;
        const skinned = (mat) => skinFigureMaterial(mat, { uniforms: figure });
        const skinMat = skinned(new THREE.MeshStandardMaterial({ color: color, roughness: 0.3 })); // the player's colour
        const legMat = skinned(new THREE.MeshStandardMaterial({ color: color, roughness: 0.3 }));
        const headMat = skinned(new THREE.MeshStandardMaterial({ color: 0xffcc99, roughness: 0.6 }));
        const eyeMat = skinned(new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.4 }));
        const gunMat = skinned(new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.5 }));
        // shadows cast in the pose, not the rest pose
        const depthMat = skinFigureMaterial(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), { uniforms: figure, depth: true });
        const distanceMat = skinFigureMaterial(new THREE.MeshDistanceMaterial(), { uniforms: figure, depth: true });
        const LEG_BONES = [BONE.L_THIGH, BONE.L_SHIN, BONE.L_FOOT, BONE.R_THIGH, BONE.R_SHIN, BONE.R_FOOT];
        const roleOf = (role, bone) => role === 'body' && LEG_BONES.includes(bone) ? 'legs' : role;
        const mats = { body: skinMat, legs: legMat, skin: headMat, eye: eyeMat, gun: gunMat, gun2: gunMat };

        const torso = new THREE.Group();
        torso.name = 'torso';
        torso.position.y = TORSO_Y;
        group.add(torso);
        components.torso = torso;

        const byRole = new Map();
        for (const { bone, geo, role } of figureParts(2, { secondGun: true })) {
            if (geo.attributes.uv) geo.deleteAttribute('uv');
            const n = geo.attributes.position.count;
            const tag = new Float32Array(n * 4);
            for (let i = 0; i < n; i++) tag.set([bone, 1, 1, 1], i * 4);
            geo.setAttribute('aPart', new THREE.BufferAttribute(tag, 4));
            const r = roleOf(role, bone);
            if (!byRole.has(r)) byRole.set(r, []);
            byRole.get(r).push(geo);
        }
        const meshes = {};
        for (const [role, geos] of byRole) {
            const geo = geos.length > 1 ? mergeGeometries(geos, false) : geos[0];
            if (geos.length > 1) geos.forEach(g => g.dispose());
            const mesh = new THREE.Mesh(geo, mats[role]);
            mesh.name = `figure-${role}`;
            mesh.position.y = -TORSO_Y;
            mesh.frustumCulled = false; // its bounds are the rest pose's
            mesh.castShadow = role !== 'eye';
            mesh.customDepthMaterial = depthMat;
            mesh.customDistanceMaterial = distanceMat;
            torso.add(mesh);
            meshes[role] = mesh;
        }
        components.head = meshes.skin;
        components.legs = meshes.legs;
        components.gun = meshes.gun;
        // the second gun, in the left hand when dual wielding
        components.secondGun = meshes.gun2;
        components.secondGun.visible = false;

        // --- Lights ---
        components.selfLight = new THREE.PointLight(0xffaa00, 1.0, 400, 2);
        components.selfLight.position.set(0, 50, 0);
        group.add(components.selfLight);

        components.spotLight = new THREE.SpotLight(0xffffff, 1.5);
        components.spotLight.position.set(0, 50, 0);
        components.spotLight.angle = Math.PI / 3;
        components.spotLight.penumbra = 0.2;
        components.spotLight.decay = 2;
        components.spotLight.distance = 2500;
        components.spotLight.castShadow = true;
        components.spotLight.shadow.mapSize.width = 1024;
        components.spotLight.shadow.mapSize.height = 1024;

        const target = new THREE.Object3D();
        target.position.set(100, 0, 0);
        group.add(target);
        components.spotLight.target = target;
        group.add(components.spotLight);

        // --- Shield ---
        const shieldGeo = new THREE.SphereGeometry(player.width, 16, 16);
        const shieldMat = new THREE.MeshBasicMaterial({
            color: 0x00ffff,
            wireframe: true,
            transparent: true,
            opacity: 0.1,
            depthWrite: false
        });
        components.shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
        components.shieldMesh.visible = false;
        group.add(components.shieldMesh);

        // --- Shockwave ---
        const ringGeo = new THREE.RingGeometry(1, 2, 32);
        const ringMat = new THREE.MeshBasicMaterial({
            color: 0x00ffff,
            transparent: true,
            opacity: 0,
            side: THREE.DoubleSide
        });
        components.shockwaveMesh = new THREE.Mesh(ringGeo, ringMat);
        components.shockwaveMesh.rotation.x = -Math.PI / 2;
        components.shockwaveMesh.position.y = 5;
        components.shockwaveMesh.visible = false;
        group.add(components.shockwaveMesh);

        // --- Polar Vortex ---
        const vortexMesh = new THREE.Group();
        const stasisParticles = [];

        const particleCount = 400;
        const particleGeo = new THREE.BoxGeometry(0.8, 0.8, 6);
        const particleMat = new THREE.MeshBasicMaterial({
            color: 0xccffff,
            transparent: true,
            opacity: 0.9
        });

        // one instanced mesh, a draw for all the shards (a mesh each was 400 draws a frame once unlocked)
        const shards = new THREE.InstancedMesh(particleGeo, particleMat, particleCount);
        shards.visible = false;
        shards.frustumCulled = false; // its instances move every frame round the player
        shards.name = 'stasisShards';
        vortexMesh.add(shards);
        stasisParticles.shards = shards;
        for (let i = 0; i < particleCount; i++) {
            const lenScale = 0.8 + Math.random() * 1.5;
            const innerR = POLAR_VORTEX_RADIUS * POLAR_VORTEX_INNER_RADIUS_RATIO;
            stasisParticles.push({
                index: i,
                lenScale,
                angle: Math.random() * Math.PI * 2,
                radius: innerR + Math.random() * (POLAR_VORTEX_RADIUS - innerR),
                radiusDrift: (Math.random() - 0.5) * 0.25,
                speed: 0.01 + Math.random() * 0.02,
                drift: 0.1 + Math.random() * 0.2
            });
        }

        // Scale down
        group.scale.set(0.85, 0.85, 0.85);

        return { group, components, vortexMesh, stasisParticles };
    }
}
