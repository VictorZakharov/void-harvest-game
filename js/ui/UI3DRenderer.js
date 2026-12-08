import * as THREE from 'three';
import { createFigureMesh, writeFigure, uploadFigures } from '../entities/EnemyFigure.js';
import { isShooter } from '../entities/EnemyInstancedAnimation.js';
import { buildOf, newPose, idlePose, aimArm, footDrop } from '../entities/FigureRig.js';
import { ENEMY_SPRITE_COLORS } from '../constants.js';

export class UI3DRenderer {
    constructor(size = 128) {
        this.size = size;
        this.renderer = new THREE.WebGLRenderer({
            alpha: true,
            antialias: true,
            preserveDrawingBuffer: true
        });
        this.renderer.setSize(size, size);
        this.renderer.setClearColor(0x000000, 0); // Transparent background

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);

        // Setup Lighting (High Intensity for UI popping)
        const ambientLight = new THREE.AmbientLight(0xffffff, 0.8);
        this.scene.add(ambientLight);

        const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
        dirLight.position.set(10, 20, 10);
        this.scene.add(dirLight);

        // Fill Light
        const fillLight = new THREE.DirectionalLight(0xccffff, 0.6);
        fillLight.position.set(-10, 5, -10);
        this.scene.add(fillLight);

        // Rim Light for pop
        const rimLight = new THREE.DirectionalLight(0xffffff, 1.5);
        rimLight.position.set(0, 10, -20);
        this.scene.add(rimLight);
    }

    renderEnemyToDataUrl(type) {
        // Clear previous meshes from scene
        if (this.subjectContainer) {
            this.scene.remove(this.subjectContainer);
            this.subjectContainer.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
        }
        this.subjectContainer = new THREE.Group();
        this.scene.add(this.subjectContainer);

        // The game's own figure (EnemyFigure.js), one of it, standing at the
        // origin facing the camera; shooters stay turned ~30° so the gun
        // reaches across the icon instead of foreshortening into it.
        const build = buildOf(type);
        const shooter = isShooter(type);
        const figure = createFigureMesh(1, 2);
        const pose = idlePose(newPose());
        // Icon pose: arms and legs spread so they read as a silhouette
        // instead of hiding behind the torso
        pose.lArmAbd = pose.rArmAbd = Math.PI / 4;
        pose.lEl = pose.rEl = -0.35;
        pose.legAbd = Math.PI / 10;
        if (shooter) aimArm(pose, 'r');
        footDrop(pose);
        const dummy = new THREE.Object3D();
        dummy.position.set(0, -pose.drop * build.scale, 0);
        dummy.rotation.y = shooter ? 0.5 : 0;
        dummy.scale.setScalar(build.scale);
        dummy.updateMatrix();
        figure.setMatrixAt(0, dummy.matrix);
        figure.setColorAt(0, new THREE.Color(ENEMY_SPRITE_COLORS[type].main));
        writeFigure(figure, 0, pose, build, 1, shooter ? new THREE.Color(type === 'ice' ? 0x2a5578 : 0x333333) : null);
        uploadFigures(figure, 1);
        figure.material.transparent = false;
        this.subjectContainer.add(figure);

        // 4. Center and Rotate
        let yOffset = -31;
        let camDist = 74; // the jointed figure stands a little taller (its neck)
        if (type === 'tank') {
            yOffset = -45;
            camDist = 110;
        }

        this.subjectContainer.position.y = yOffset;
        this.subjectContainer.rotation.y = Math.PI / 8; // Aesthetic rotation

        // Camera Positioning
        // Close up, looking slightly down.
        this.camera.position.set(25, 5, camDist);
        this.camera.lookAt(0, 0, 0);

        this.renderer.render(this.scene, this.camera);
        return this.renderer.domElement.toDataURL();
    }

    dispose() {
        this.renderer.dispose();
    }
}
