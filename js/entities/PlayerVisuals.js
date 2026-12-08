import * as THREE from 'three';
import {
  POLAR_VORTEX_RADIUS, POLAR_VORTEX_INNER_RADIUS_RATIO
} from '../constants.js';
import { PlayerMeshFactory } from './PlayerMeshFactory.js';
import { groundH } from '../world/terrain.js';
import { BUILDS, newPose, idlePose, walkPose, aimArm, blendPose, advancePhase, lyingPose } from './FigureRig.js';
import { TORSO_Y } from './PlayerMeshFactory.js';
import { setFigureUniforms } from './EnemyFigure.js';

/** The ms one game tick lasts (update()'s 144-a-second baseline). */
const TICK_MS = 1000 / 144;

/** Downed: on its back, arms flung overhead, legs out straight. */
// downed: on its back, arms and legs laid out loose on the ground (as a fallen enemy lies)
const DOWNED_POSE = Object.assign(lyingPose(newPose(), 0, -1, 0.15, false), { lKnee: 0.12, rKnee: 0.2, drop: 0 });

// the Polar Vortex shards' matrices, written each frame
const shardMat = new THREE.Matrix4(), shardPos = new THREE.Vector3(), shardRot = new THREE.Quaternion(), shardScale = new THREE.Vector3(), shardUp = new THREE.Vector3(0, 1, 0);

/**
 * Manages all 3D visual components for the Player character,
 * including the stick figure mesh, lights, and special effect visuals.
 */
export class PlayerVisuals {
  /**
   * @param {THREE.Scene} scene - The main game scene.
   * @param {Object} player - The player logical instance.
   */
  constructor(scene, player) {
    this.scene = scene;
    this.player = player;

    // Visual Objects
    this.mesh = null;
    this.vortexMesh = new THREE.Group(); // Non-rotating group for Polar Vortex
    this.selfLight = null;
    this.spotLight = null;
    this.shieldMesh = null;
    this.shockwaveMesh = null;
    this.reviveRing = null;
    this.orbitShields = []; // Deflect's shield meshes, one per charge (up to 6)
    this.stasisParticles = [];
    this.shockwaveVisualTimer = 0;
    this.animTime = 0;
    this.vfxAnimTime = 0;
    this.lastVfxTime = undefined;

    // Animation parts
    this.torso = null;
    this.head = null;
    this.legs = null;   // the legs' mesh (a slow tints it alone)
    this.figure = null; // the figure's pose uniforms (EnemyFigure.js figureUniforms)
    this.gun = null;
    // the figure's pose this frame, and what it's eased from (FigureRig.js)
    this.pose = newPose();
    this._still = newPose();
    this._walk = newPose();
    this.animPhase = 0;
    this.moveBlend = 0;
    this.legOffset = 0;
    this.secondGun = null;

    // Animation Transitions
    this.downAnimationProgress = 0; // 0 = standing, 1 = fully downed

    this.init();
  }

  /**
   * Initializes all 3D models and lights.
   */
  init() {
    const { group, components, vortexMesh, stasisParticles } = PlayerMeshFactory.create(this.player, this.player.color);
    this.mesh = group;
    this.vortexMesh = vortexMesh;
    this.stasisParticles = stasisParticles;

    // Assign components to properties (torso, head, arms, etc)
    Object.assign(this, components);

    if (this.scene) {
      this.scene.add(this.mesh);
      this.scene.add(this.mesh);
      this.scene.add(this.vortexMesh);

      // Create Orbiting Shields (Cyan Plates)
      // Custom Heater Shield Shape
      const shieldShape = new THREE.Shape();
      const sw = 6; // Half width
      const sh = 10; // Height
      shieldShape.moveTo(-sw, sh);
      shieldShape.lineTo(sw, sh);
      shieldShape.lineTo(sw, 0);
      shieldShape.quadraticCurveTo(sw, -sh, 0, -sh * 1.5); // Pointed bottom
      shieldShape.quadraticCurveTo(-sw, -sh, -sw, 0);
      shieldShape.lineTo(-sw, sh);

      const shieldGeo = new THREE.ExtrudeGeometry(shieldShape, {
        depth: 2,
        bevelEnabled: true,
        bevelSegments: 2,
        steps: 1,
        bevelSize: 1,
        bevelThickness: 1
      });
      // Center geometry?
      shieldGeo.center();

      const shieldMat = new THREE.MeshBasicMaterial({ color: 0x00ffff, transparent: true, opacity: 0.7 });

      for (let i = 0; i < 6; i++) {
        const s = new THREE.Mesh(shieldGeo, shieldMat);
        s.visible = false;
        // Initialize Scale 0 for transition
        s.scale.set(0, 0, 0);
        this.orbitShields.push(s);
        this.scene.add(s);
      }

      // --- Revive Ring (Shader Based) ---
      // A dashed ring background + A solid progress arc
      // Uniforms: uProgress (0..1), uColor
      // Geometry: Plane 1x1, scaled to radius

      const reviveGeo = new THREE.PlaneGeometry(220, 220); // 100 radius + padding
      // Rotate to lie flat
      reviveGeo.rotateX(-Math.PI / 2);

      const reviveMat = new THREE.ShaderMaterial({
        uniforms: {
          uProgress: { value: 0.0 }, // 0 to 1
          uColor: { value: new THREE.Color(0xffff00) },
          uTime: { value: 0 }
        },
        transparent: true,
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uProgress;
          uniform vec3 uColor;
          uniform float uTime;
          varying vec2 vUv;
          
          #define PI 3.14159265359

          void main() {
            vec2 center = vec2(0.5);
            vec2 d = vUv - center;
            float dist = length(d);
            float angle = atan(d.y, d.x); // -PI to PI
            // Normalize angle to 0..1 starting from top (PI/2)?
            // standard atan is 0 at right.
            // Rotate -PI/2 to align with top. 
            // angle -= PI/2.0; 
            
            // Map -PI..PI to 0..1
            if (angle < 0.0) angle += 2.0 * PI;
            float angle01 = angle / (2.0 * PI);
            
            // Ring Radius range (0.35 to 0.45 in UV space = 70 to 90 units approx)
            // Radius 100 means diameter 200. UV 0.5 is center. 0.45 is 90% radius.
            float inner = 0.38;
            float outer = 0.45;
            
            if (dist < inner || dist > outer) discard;

            // Dashed Background
            // 8 Dashes
            float dash = sin(angle * 8.0 + uTime * 2.0); // Animate spin? No user didn't ask spin.
            dash = step(0.0, sin(angle * 8.0)); // simple dashes
            
            float alpha = 0.0;
            
            // Background Layer (Dim Dashes)
            if (dash > 0.0) alpha = 0.2;
            
            // Progress Layer (Solid, fills over dashes)
            // Reverse direction or start from top? 
            // angle01 goes CCW from Right.
            // visual wants Clockwise? or CCW? CCW is standard.
            
            // Rotate start point to Top
            float effectiveAngle = angle01 + 0.25; 
            if (effectiveAngle > 1.0) effectiveAngle -= 1.0;
            
            // If angle is within progress
            // But we want "sections will fill up". 
            // Continuous fill is fine per user "fill up as revive button is pressed".
            
            // Invert to Clockwise rotation if necessary.
            // If uProgress > effectiveAngle, it's filled.
            // But we want to handle the wrap around logic or just use simple angle.
            
            // Simplest: Linear fill 0..1
            // Shift so 0 degrees is at Top (0.25 offset).
            
            // Check if fragment angle is "less than" progress angle.
            // Since we use effectiveAngle (0..1), if uProgress > effectiveAngle
            if (uProgress > effectiveAngle) {
                 alpha = 1.0;
            }

            if (alpha < 0.01) discard;

            gl_FragColor = vec4(uColor, alpha);
          }
        `,
        depthWrite: false
      });

      this.reviveRing = new THREE.Mesh(reviveGeo, reviveMat);
      this.reviveRing.visible = false;
      this.reviveRing.renderOrder = 999; // On top of floor
      this.scene.add(this.reviveRing);
    }
  }



  /**
   * Updates all visual components based on player logical state.
   */
  update(dt = 16) {
    if (!this.mesh) return;

    // Position & Main Rotation
    // Position
    const px = this.player.x + this.player.width / 2, pz = this.player.y + this.player.height / 2;
    this.mesh.position.set(px, groundH(px, pz), pz); // standing on the plains' swells (0 elsewhere)

    // 1. ROTATE TORSO TO AIM (Smooth Mouse Tracking)
    // This ensures Head and Arms always face the cursor smoothly.
    this.mesh.rotation.y = -this.player.angle + Math.PI / 2;

    // 2. TURN THE LEGS TO THE WAY IT MOVES (the body keeps facing the aim)
    const speed = Math.sqrt(this.player.vx * this.player.vx + this.player.vy * this.player.vy);
    const isMoving = speed > 0.1;
    if (isMoving) {
      // leg turn relative to the torso, which faces the aim, -PI..PI
      const legOffset = this.player.angle - Math.atan2(this.player.vy, this.player.vx);
      this.legOffset = Math.atan2(Math.sin(legOffset), Math.cos(legOffset));
    }

    // 3. POSE THE FIGURE (FigureRig.js): the walk's phase goes by the ground
    // covered, so a planted foot holds still; easing between standing and walking
    const gait = BUILDS.player.gait;
    // per tick of game time, the ice's slide included (Player.update)
    const perTick = Math.hypot(this.player.slideVx || 0, this.player.slideVy || 0);
    if (isMoving) this.animPhase = advancePhase(this.animPhase, perTick * dt / TICK_MS, dt / 1000, BUILDS.player.scale, gait);
    this.moveBlend = Math.max(0, Math.min(1, this.moveBlend + (isMoving ? 1 : -1) * dt / 140));
    // the shield's pulse and the idle's breathing
    this.animTime += dt * 0.002;
    const time = this.animTime;

    const pose = this.pose;
    idlePose(this._still, time * 2);
    const m = this.moveBlend * this.moveBlend * (3 - 2 * this.moveBlend);
    if (m > 0) blendPose(pose, this._still, walkPose(this._walk, this.animPhase, gait), m);
    else Object.assign(pose, this._still);

    // the right hand holds the gun straight out at the aim, the left too when dual wielding
    const bob = m * Math.sin(this.animPhase * 2) * 0.05;
    aimArm(pose, 'r', bob);
    const isDualWielding = this.player.projectileCount > 1;
    if (this.secondGun) this.secondGun.visible = isDualWielding;
    if (isDualWielding) aimArm(pose, 'l', -bob);

    // 4. DOWNED: the body falls on its back, arms flung overhead, legs out
    const targetDown = this.player.isDowned ? 1.0 : 0.0;
    const step = 0.0016 * dt; // ~0.6-0.7 s to fall or stand
    if (this.downAnimationProgress < targetDown) {
      this.downAnimationProgress = Math.min(targetDown, this.downAnimationProgress + step);
    } else if (this.downAnimationProgress > targetDown) {
      this.downAnimationProgress = Math.max(targetDown, this.downAnimationProgress - step);
    }
    const t = this.downAnimationProgress;
    const easeT = t * t * (3 - 2 * t); // Smoothstep
    if (t > 0) blendPose(pose, pose, DOWNED_POSE, easeT);

    this._applyPose(pose, easeT);
    // Vortex Mesh Position
    if (this.vortexMesh) {
      this.vortexMesh.position.copy(this.mesh.position);
      // Keep vortex at ground level
      this.vortexMesh.position.y = 10 + this.mesh.position.y;
    }

    // Shield Visual Update
    if (this.shieldMesh) {
      this.shieldMesh.visible = this.player.shieldActive;
      if (this.player.shieldActive) {
        // Shield pulse effect
        const scale = 1 + Math.sin(time * 2.0) * 0.05;

        this.shieldMesh.position.y = 20; // Center on stick figure
        this.shieldMesh.scale.set(scale, scale, scale);
      }
    }

    // Shockwave Animation Update
    if (this.player.triggerShockwave) {
      this.player.triggerShockwave = false;
      if (this.shockwaveMesh) {
        this.shockwaveMesh.visible = true;
        this.shockwaveMesh.scale.set(1, 1, 1);
        this.shockwaveMesh.material.opacity = 1;
        this.shockwaveVisualTimer = 30; // 0.5s animation
      }
    }



    // Orbiting Shields (Deflect Charges)
    if (this.orbitShields.length > 0) {
      const charges = Math.min(this.player.deflectCharges || 0, this.orbitShields.length);
      const radius = charges > 3 ? 40 : 35;

      // Bobbing Effect (Sine wave based on time)
      const bobOffset = Math.sin(this.vfxAnimTime * 3.0) * 2.0;

      // Frontal arc, centred ahead: 2 charges ±0.35 rad, 3 at 0.6 rad apart, closer as more fit (6: 0.4 apart)
      const step = charges === 2 ? 0.7 : Math.min(0.6, 2.0 / Math.max(1, charges - 1));

      // Smooth Interpolation Factor
      const lerpFactor = 0.1;

      for (let i = 0; i < this.orbitShields.length; i++) {
        const shield = this.orbitShields[i];

        // Determine Target State
        const targetVisible = (i < charges);
        const targetAngleOffset = targetVisible ? (i - (charges - 1) / 2) * step : 0;

        // Handle Visibility / Scale transition
        // If not visible, target scale is 0. If visible, target scale is 1.
        const targetScale = targetVisible ? 1 : 0;
        shield.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), lerpFactor);

        // Optim: If scale is tiny, hide it completely to save draw calls?
        shield.visible = (shield.scale.x > 0.01);

        if (shield.visible) {
          // Target Position Calculation
          const baseAngle = this.player.angle;
          const targetTotalAngle = baseAngle + targetAngleOffset;

          const targetX = this.player.x + this.player.width / 2 + Math.cos(targetTotalAngle) * radius;
          const targetZ = this.player.y + this.player.height / 2 + Math.sin(targetTotalAngle) * radius;
          const targetY = 25 + bobOffset;

          // Lerp Position
          shield.position.lerp(new THREE.Vector3(targetX, targetY, targetZ), lerpFactor);

          // Rotation
          // Face outward from Player Center.
          const dx = shield.position.x - (this.player.x + this.player.width / 2);
          const dz = shield.position.z - (this.player.y + this.player.height / 2);
          const currentAngle = Math.atan2(dz, dx);
          shield.rotation.y = -currentAngle + Math.PI / 2;
        } else {
          // Keep it at player center if hidden so it spawns from there? 
          shield.position.set(this.player.x + this.player.width / 2, 25 + this.mesh.position.y, this.player.y + this.player.height / 2);
        }
      }
    }

    if (this.shockwaveVisualTimer > 0) {
      this.shockwaveVisualTimer -= dt / 16.0; // Scale timer decrement relative to 60fps frame
      const progress = 1 - (this.shockwaveVisualTimer / 30);
      const maxRadius = (this.player.shockwaveForce || 10) * 10;
      const scale = 1 + progress * maxRadius;
      this.shockwaveMesh.scale.set(scale, scale, 1);
      this.shockwaveMesh.material.opacity = 1 - progress;
      if (this.shockwaveVisualTimer <= 0) {
        this.shockwaveMesh.visible = false;
      }
    }

    // Use real-time clock for VFX to ignore game speed scaling
    const now = performance.now() / 1000;
    if (this.lastVfxTime === undefined) this.lastVfxTime = now;
    const realDt = now - this.lastVfxTime;
    this.lastVfxTime = now;

    // Advance VFX time at constant rate (e.g. 1.0 speed)
    // ONLY if the game is running (dt > 0). 
    // This prevents movement during freeze/pause, but maintains 
    // real-time speed (ignoring timeScale) when running.
    if (dt > 0) {
      this.vfxAnimTime += realDt;
    }

    // Polar Vortex Particle Update
    if (this.player.stasisUnlocked && this.stasisParticles) {
      const r = this.player.stasisRadius || POLAR_VORTEX_RADIUS;
      const innerR = r * POLAR_VORTEX_INNER_RADIUS_RATIO;

      const shards = this.stasisParticles.shards;
      shards.visible = true;
      this.stasisParticles.forEach(p => {
        p.angle += p.speed * (dt / 16.0);
        p.radius += (p.radiusDrift || 0) * (dt / 16.0);

        if (p.radius > r && p.radiusDrift > 0) p.radiusDrift *= -1;
        if (p.radius < innerR && p.radiusDrift < 0) p.radiusDrift *= -1;

        const verticalPhase = p.radius * 0.1;
        const relativeY = -10 + (Math.sin(this.vfxAnimTime * 2 + verticalPhase + p.angle) * 15 + 15);

        const x = Math.cos(p.angle) * p.radius;
        const z = Math.sin(p.angle) * p.radius;

        shardPos.set(x, relativeY, z);
        shardRot.setFromAxisAngle(shardUp, -p.angle);
        shards.setMatrixAt(p.index, shardMat.compose(shardPos, shardRot, shardScale.set(1, 1, p.lenScale)));
      });
      shards.instanceMatrix.needsUpdate = true;
    }

    // Freeze Visuals
    // Check if player has slow effects. A bled-out husk is immune to
    // tinting — it stays grey no matter what lands on the body.
    const totalSlow = this._bledOutGrey ? 0 :
        this.player.slowEffects.reduce((sum, effect) => sum + effect.amount, 0);
    // Cap at 1.0 for intensity calculation
    const freezeIntensity = Math.min(1.0, totalSlow);
    const isFullyFrozen = totalSlow >= 1.0;

    if (this.mesh) {
      // Defines which parts should be frozen based on state
      const shouldFreeze = (child) => {
        if (freezeIntensity <= 0) return false;
        if (isFullyFrozen) return true; // Freeze everything

        // Partial freeze: only the legs
        return child === this.legs;
      };

      this.mesh.traverse((child) => {
        if (child.isMesh && child.material) {
          // Initialize original color if not saved
          if (!child.userData.originalColor) {
            child.userData.originalColor = child.material.color.clone();
            if (child.material.emissive) {
              child.userData.originalEmissive = child.material.emissive.clone();
              child.userData.originalEmissiveIntensity = child.material.emissiveIntensity;
            }
          }

          if (shouldFreeze(child)) {
            // Mix original color with Cyan based on intensity
            const targetColor = new THREE.Color(0x00ffff);
            child.material.color.copy(child.userData.originalColor).lerp(targetColor, freezeIntensity * 0.8);

            if (child.material.emissive) {
              child.material.emissive.setHex(0x00ffff);
              child.material.emissiveIntensity = freezeIntensity; // Glow stronger as you freeze
            }
          } else {
            // Restore original
            child.material.color.copy(child.userData.originalColor);
            if (child.material.emissive) {
              child.material.emissive.copy(child.userData.originalEmissive);
              child.material.emissiveIntensity = child.userData.originalEmissiveIntensity;
            }
          }
        }
      });
    }

    // Bled-out: the body desaturates to an inert grey husk. One-way —
    // bleed-out is irreversible within a run, and a new run builds
    // fresh visuals.
    if (this.player.isBledOut && !this._bledOutGrey) {
      this._bledOutGrey = true;
      // Lights out — a husk doesn't glow in the dark. Intensity, not
      // .visible: toggling a light's visibility forces THREE to
      // recompile every shader program (visible hitch).
      if (this.selfLight) this.selfLight.intensity = 0;
      if (this.spotLight) this.spotLight.intensity = 0;
      this.mesh.traverse((child) => {
        if (child.isMesh && child.material && child.material.color) {
          const mat = child.material;
          // Grey from the true original (not the current color, which
          // may be freeze-tinted or already greyed via a shared mat)
          const base = child.userData.originalColor || mat.color;
          const l = 0.3 * base.r + 0.59 * base.g + 0.11 * base.b;
          const grey = new THREE.Color(l * 0.5, l * 0.5, l * 0.5);
          mat.color.copy(grey);
          // The freeze-visuals pass restores color/emissive from these
          // userData "originals" every frame — rewrite them so the
          // restore keeps the husk grey and dark instead of stomping it
          child.userData.originalColor = grey.clone();
          if (mat.emissive) {
            mat.emissive.setRGB(0, 0, 0);
            mat.emissiveIntensity = 0;
            if (child.userData.originalEmissive) {
              child.userData.originalEmissive.setRGB(0, 0, 0);
            }
            child.userData.originalEmissiveIntensity = 0;
          }
        }
      });
    }

    // Revive Ring Visibility (only when a partner could actually revive us)
    if (this.reviveRing) {
      if (this.player.isDowned && this.player.canBeRevived) {
        this.reviveRing.visible = true;
        this.reviveRing.position.set(this.player.x + this.player.width / 2, 5 + this.mesh.position.y, this.player.y + this.player.height / 2);
        // Rotate slowly
        this.reviveRing.rotation.y += dt * 0.001;
      } else {
        this.reviveRing.visible = false;
      }
    }
  }

  /** Poses the figure (FigureRig.js) on the GPU; `down` 0 standing to 1 lying. */
  _applyPose(pose, down) {
    // the legs turn to the way it moves (the body faces the aim), but not lying down
    if (this.figure) setFigureUniforms(this.figure, pose, BUILDS.player, (this.legOffset || 0) * (1 - down));
    if (this.torso) {
      // standing, lowered as far as the legs bend; downed, lying on its back
      const standY = TORSO_Y - pose.drop;
      this.torso.position.y = standY + (5 - standY) * down;
      this.torso.rotation.x = -Math.PI / 2 * down;
    }
  }

  /**
   * Updates light radius based on player stats.
   */
  updateLights() {
    const radiusMultiplier = 1 + this.player.lightRadiusBonus;
    if (this.selfLight) this.selfLight.distance = 400 * radiusMultiplier;
    if (this.spotLight) this.spotLight.distance = 2500 * radiusMultiplier;
  }

  /**
   * Cleans up all visual objects from the scene.
   */
  dispose() {
    if (this.scene) {
      this.scene.remove(this.mesh);
      this.scene.remove(this.vortexMesh);
      if (this.reviveRing) this.scene.remove(this.reviveRing);
      this.orbitShields.forEach(s => this.scene.remove(s));
    }
  }
  /**
   * Updates the visual state of the revive ring.
   * @param {number} progress - 0.0 to 1.0 (Revive completion)
   * @param {string|number} [color] - Optional override color (hex)
   */
  setReviveProgress(progress, color) {
    if (!this.reviveRing) return;

    if (this.player.isDowned) {
      this.reviveRing.visible = true;
      this.reviveRing.material.uniforms.uProgress.value = progress;
      if (color !== undefined) {
        this.reviveRing.material.uniforms.uColor.value.set(color);
      } else {
        this.reviveRing.material.uniforms.uColor.value.set(this.player.color);
      }
      // Synchronize ring position with player mesh
      this.reviveRing.position.set(this.mesh.position.x, 2 + this.mesh.position.y, this.mesh.position.z);
    } else {
      this.reviveRing.visible = false;
    }
  }
}
