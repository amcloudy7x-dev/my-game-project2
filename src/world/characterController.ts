import * as THREE from 'three';
import { type ColliderSource, resolveHorizontalObstacles } from './physics';
import type { TerrainCollider } from './terrain';
import { queryWaterSurfaceAt } from './water';

export const SPAWN_COVE_X = 140;
export const SPAWN_COVE_Z = 1340;

export type WaterState = 'dry' | 'wading' | 'swimming' | 'diving';

export interface WaterVerticalMotionParams {
  posY: number;
  velY: number;
  groundY: number;
  surfaceY: number | null;
  waterDepth: number;
  ascendHeld: boolean;
  diveHeld: boolean;
  jumpQueued: boolean;
  cameraPitch: number;
  forwardInput: number;
  coyoteTimer: number;
  delta: number;
  jumpVelocity: number;
  gravity: number;
}

export interface WaterVerticalMotionResult {
  nextY: number;
  nextVelY: number;
  waterState: WaterState;
  isGrounded: boolean;
  nextCoyoteTimer: number;
}

/**
 * Pure vertical physics solver covering dry land, shallow wading, buoyant surface swimming,
 * and active underwater diving with Space ascend / C dive and camera-pitch steering.
 */
export function solveWaterVerticalMotion(
  p: WaterVerticalMotionParams,
): WaterVerticalMotionResult {
  const {
    posY,
    velY,
    groundY,
    surfaceY,
    waterDepth,
    ascendHeld,
    diveHeld,
    jumpQueued,
    cameraPitch,
    forwardInput,
    coyoteTimer,
    delta,
    jumpVelocity,
    gravity,
  } = p;

  if (surfaceY === null || waterDepth < 0.12) {
    let nextCoyote = posY <= groundY + 0.08 ? 0.12 : Math.max(0, coyoteTimer - delta);
    let nextVelY = velY;
    let grounded = posY <= groundY + 0.02;

    if (jumpQueued && nextCoyote > 0) {
      nextVelY = jumpVelocity;
      grounded = false;
      nextCoyote = 0;
    }

    nextVelY += gravity * delta;
    let nextY = posY + nextVelY * delta;
    if (nextY <= groundY) {
      nextY = groundY;
      nextVelY = 0;
      grounded = true;
    } else if (nextY - groundY > 0.15) {
      grounded = false;
    }

    return {
      nextY,
      nextVelY,
      waterState: 'dry',
      isGrounded: grounded,
      nextCoyoteTimer: nextCoyote,
    };
  }

  // Shallow wading when water is below chest height (< 1.15 m)
  const floatLineY = surfaceY - 1.02;
  if (waterDepth < 1.15 && posY <= groundY + 0.25 && !diveHeld) {
    let nextCoyote = posY <= groundY + 0.08 ? 0.12 : Math.max(0, coyoteTimer - delta);
    let nextVelY = velY;
    let grounded = true;

    if (jumpQueued && nextCoyote > 0) {
      nextVelY = jumpVelocity * 0.88;
      grounded = false;
      nextCoyote = 0;
    }

    nextVelY += gravity * delta;
    let nextY = posY + nextVelY * delta;
    if (nextY <= groundY) {
      nextY = groundY;
      nextVelY = 0;
      grounded = true;
    }
    return {
      nextY,
      nextVelY,
      waterState: 'wading',
      isGrounded: grounded,
      nextCoyoteTimer: nextCoyote,
    };
  }

  // Swimming & diving in deep ocean, lake, or river channel
  let targetVy = 0;
  if (diveHeld) {
    targetVy = -4.8;
  } else if (ascendHeld) {
    // Allow hopping smoothly out onto shore if near water surface
    if (posY >= floatLineY - 0.18 && groundY > surfaceY - 1.45 && jumpQueued) {
      return {
        nextY: posY + jumpVelocity * 0.72 * delta,
        nextVelY: jumpVelocity * 0.72,
        waterState: 'swimming',
        isGrounded: false,
        nextCoyoteTimer: 0,
      };
    }
    targetVy = 4.6;
  } else {
    // Gentle buoyancy pulls swimmer back toward surface waterline + camera-pitch 3D steer
    const pitchSteer =
      Math.abs(forwardInput) > 0.15
        ? THREE.MathUtils.clamp(-Math.sin(cameraPitch) * forwardInput * 3.8, -3.5, 3.5)
        : 0;
    const buoyancy = THREE.MathUtils.clamp((floatLineY - posY) * 2.6, -2.0, 2.6);
    targetVy = posY < surfaceY - 1.38 && pitchSteer !== 0 ? pitchSteer + 0.35 : buoyancy + pitchSteer * 0.45;
  }

  const nextVelY = THREE.MathUtils.damp(velY, targetVy, 6.5, delta);
  let nextY = posY + nextVelY * delta;

  const minAllowedY = groundY + 0.04;
  const maxAllowedY = surfaceY - 0.72;
  if (nextY < minAllowedY) {
    nextY = minAllowedY;
  } else if (!jumpQueued && nextY > maxAllowedY && !ascendHeld) {
    nextY = THREE.MathUtils.damp(nextY, maxAllowedY, 8, delta);
  }

  const submergeThresholdY = surfaceY - 1.38;
  const waterState: WaterState =
    diveHeld || nextY < submergeThresholdY ? 'diving' : 'swimming';

  return {
    nextY,
    nextVelY,
    waterState,
    isGrounded: false,
    nextCoyoteTimer: 0,
  };
}

function createShadowDiscTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      4,
      size / 2,
      size / 2,
      size * 0.48,
    );
    grad.addColorStop(0, 'rgba(10, 14, 12, 0.55)');
    grad.addColorStop(1, 'rgba(10, 14, 12, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function shortestAngleDiff(current: number, target: number): number {
  let diff = (target - current + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

/**
 * Third-person exploration controller tuned for the 4 km × 4 km island.
 * Supports dry traversal, wading, surface swimming, underwater diving, and touch controls.
 */
export class CharacterController {
  public readonly group = new THREE.Group();
  public readonly position = new THREE.Vector3(SPAWN_COVE_X, 0, SPAWN_COVE_Z);
  public isGrounded = true;
  public currentSpeed = 0;
  public waterState: WaterState = 'dry';
  public isInWater = false;
  public nearWaterFactor = 0;

  private readonly bodyMesh: THREE.Mesh;
  private readonly visorMesh: THREE.Mesh;
  private readonly packMesh: THREE.Mesh;
  private readonly shadowDisc: THREE.Mesh;
  private readonly shadowTex: THREE.CanvasTexture;

  private readonly radius = 0.36;
  private readonly moveSpeed = 9.5;
  private readonly sprintSpeed = 16.5;
  private readonly swimSpeed = 7.4;
  private readonly swimSprintSpeed = 11.2;
  private readonly jumpVelocity = 9.2;
  private readonly gravity = -22.5;

  private velocityY = 0;
  private yaw = Math.PI;
  private swimPitchTilt = 0;
  private coyoteTimer = 0;

  private readonly keys = new Set<string>();
  private joystickX = 0;
  private joystickY = 0;
  private jumpQueued = false;
  private touchAscend = false;
  private touchDive = false;

  private readonly moveDir = new THREE.Vector3();

  constructor(terrain: TerrainCollider) {
    this.group.name = 'TemporaryExplorationCapsule';
    this.group.rotation.order = 'YXZ';

    const capsuleGeo = new THREE.CapsuleGeometry(0.28, 0.72, 6, 12);
    const capsuleMat = new THREE.MeshStandardMaterial({
      color: 0x2f6d78,
      roughness: 0.55,
      metalness: 0.1,
    });
    this.bodyMesh = new THREE.Mesh(capsuleGeo, capsuleMat);
    this.bodyMesh.position.y = 0.64;
    this.bodyMesh.castShadow = true;
    this.bodyMesh.receiveShadow = true;
    this.group.add(this.bodyMesh);

    const visorGeo = new THREE.BoxGeometry(0.32, 0.14, 0.16);
    const visorMat = new THREE.MeshStandardMaterial({
      color: 0xe6eff2,
      roughness: 0.25,
      metalness: 0.3,
    });
    this.visorMesh = new THREE.Mesh(visorGeo, visorMat);
    this.visorMesh.position.set(0, 1.0, 0.22);
    this.visorMesh.castShadow = true;
    this.group.add(this.visorMesh);

    const packGeo = new THREE.BoxGeometry(0.34, 0.42, 0.18);
    const packMat = new THREE.MeshStandardMaterial({
      color: 0x8b6745,
      roughness: 0.78,
      metalness: 0.05,
    });
    this.packMesh = new THREE.Mesh(packGeo, packMat);
    this.packMesh.position.set(0, 0.74, -0.26);
    this.packMesh.castShadow = true;
    this.group.add(this.packMesh);

    this.shadowTex = createShadowDiscTexture();
    const discGeo = new THREE.PlaneGeometry(1.15, 1.15);
    const discMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.7,
    });
    this.shadowDisc = new THREE.Mesh(discGeo, discMat);
    this.shadowDisc.rotation.x = -Math.PI / 2;

    this.resetToSpawn(terrain);
  }

  public getShadowDisc(): THREE.Mesh {
    return this.shadowDisc;
  }

  public teleportTo(x: number, z: number, terrain: TerrainCollider): void {
    const groundY = terrain.getHeightAt(x, z);
    const waterQ = queryWaterSurfaceAt(x, z, 0);
    const inDeep = waterQ.surfaceY !== null && waterQ.waterDepth >= 1.15;
    const safeY = inDeep
      ? Math.max(groundY + 0.1, waterQ.surfaceY! - 1.12)
      : groundY;
    this.position.set(x, safeY, z);
    this.velocityY = 0;
    this.isGrounded = !inDeep;
    this.currentSpeed = 0;
    this.waterState = inDeep
      ? 'swimming'
      : waterQ.surfaceY !== null && waterQ.waterDepth > 0.2
        ? 'wading'
        : 'dry';
    this.isInWater = inDeep;
    this.swimPitchTilt = 0;
    this.group.position.copy(this.position);
    this.group.rotation.set(0, this.yaw, 0, 'YXZ');
    this.shadowDisc.position.set(x, groundY + 0.025, z);
  }

  public resetToSpawn(terrain: TerrainCollider): void {
    const spawnY = Math.max(0.5, terrain.getHeightAt(SPAWN_COVE_X, SPAWN_COVE_Z));
    this.position.set(SPAWN_COVE_X, spawnY, SPAWN_COVE_Z);
    this.velocityY = 0;
    this.isGrounded = true;
    this.currentSpeed = 0;
    this.waterState = 'dry';
    this.isInWater = false;
    this.swimPitchTilt = 0;
    this.yaw = Math.PI;
    this.group.position.copy(this.position);
    this.group.rotation.set(0, this.yaw, 0, 'YXZ');
    this.shadowDisc.position.set(SPAWN_COVE_X, spawnY + 0.025, SPAWN_COVE_Z);
  }

  public setKey(code: string, pressed: boolean): void {
    if (pressed) {
      this.keys.add(code);
      if (code === 'Space') this.jumpQueued = true;
    } else {
      this.keys.delete(code);
    }
  }

  public setJoystick(x: number, y: number): void {
    this.joystickX = x;
    this.joystickY = y;
  }

  public triggerJump(): void {
    this.jumpQueued = true;
  }

  public setTouchAscend(held: boolean): void {
    this.touchAscend = held;
    if (held) this.jumpQueued = true;
  }

  public setTouchDive(held: boolean): void {
    this.touchDive = held;
  }

  public update(
    delta: number,
    cameraYaw: number,
    terrain: TerrainCollider,
    colliders: ColliderSource,
    cameraPitch = 0.22,
    elapsedSec = 0,
  ): void {
    const forwardInput =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) -
      this.joystickY;
    const rightInput =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) +
      this.joystickX;

    const inputMag = Math.min(1, Math.hypot(forwardInput, rightInput));
    const waterQ = queryWaterSurfaceAt(this.position.x, this.position.z, elapsedSec);
    const inDeepWater =
      waterQ.surfaceY !== null && waterQ.waterDepth >= 1.15;

    if (inputMag > 0.05) {
      const sinY = Math.sin(cameraYaw);
      const cosY = Math.cos(cameraYaw);
      this.moveDir.set(
        -sinY * forwardInput + cosY * rightInput,
        0,
        -cosY * forwardInput - sinY * rightInput,
      );
      if (this.moveDir.lengthSq() > 0.0001) {
        this.moveDir.normalize();
      }

      const sprint =
        this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const baseMaxSpeed = inDeepWater
        ? sprint
          ? this.swimSprintSpeed
          : this.swimSpeed
        : sprint
          ? this.sprintSpeed
          : this.moveSpeed;
      const wadeScale =
        waterQ.surfaceY !== null && !inDeepWater && waterQ.waterDepth > 0.25
          ? 0.82
          : 1.0;

      const targetSpeed = baseMaxSpeed * wadeScale * inputMag;
      this.currentSpeed = THREE.MathUtils.damp(
        this.currentSpeed,
        targetSpeed,
        inDeepWater ? 8 : 12,
        delta,
      );

      const targetYaw = Math.atan2(this.moveDir.x, this.moveDir.z);
      const diff = shortestAngleDiff(this.yaw, targetYaw);
      this.yaw += diff * (1 - Math.exp(-(inDeepWater ? 8 : 12) * delta));
    } else {
      this.currentSpeed = THREE.MathUtils.damp(
        this.currentSpeed,
        0,
        inDeepWater ? 6 : 14,
        delta,
      );
    }

    if (this.currentSpeed > 0.02) {
      const stepX = this.moveDir.x * this.currentSpeed * delta;
      const stepZ = this.moveDir.z * this.currentSpeed * delta;
      const nextX = this.position.x + stepX;
      const nextZ = this.position.z + stepZ;

      const curH = terrain.getHeightAt(this.position.x, this.position.z);
      const nextH = terrain.getHeightAt(nextX, nextZ);
      const stepDist = Math.hypot(stepX, stepZ) || 0.001;
      const climbRatio = (nextH - curH) / stepDist;

      if (inDeepWater || climbRatio < 1.05) {
        this.position.x = nextX;
        this.position.z = nextZ;
      }
    }

    const limit = terrain.getWorldHalfSize() - 12;
    this.position.x = THREE.MathUtils.clamp(this.position.x, -limit, limit);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -limit, limit);

    resolveHorizontalObstacles(this.position, this.radius, colliders);

    const groundY = terrain.getHeightAt(this.position.x, this.position.z);
    const postWaterQ = queryWaterSurfaceAt(this.position.x, this.position.z, elapsedSec);

    const ascendHeld = this.keys.has('Space') || this.touchAscend;
    const diveHeld =
      this.keys.has('KeyC') ||
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight') ||
      this.touchDive;

    const vert = solveWaterVerticalMotion({
      posY: this.position.y,
      velY: this.velocityY,
      groundY,
      surfaceY: postWaterQ.surfaceY,
      waterDepth: postWaterQ.waterDepth,
      ascendHeld,
      diveHeld,
      jumpQueued: this.jumpQueued,
      cameraPitch,
      forwardInput,
      coyoteTimer: this.coyoteTimer,
      delta,
      jumpVelocity: this.jumpVelocity,
      gravity: this.gravity,
    });
    this.jumpQueued = false;

    this.position.y = vert.nextY;
    this.velocityY = vert.nextVelY;
    this.waterState = vert.waterState;
    this.isGrounded = vert.isGrounded;
    this.coyoteTimer = vert.nextCoyoteTimer;
    this.isInWater =
      this.waterState === 'swimming' || this.waterState === 'diving';

    const distToShoreWater =
      postWaterQ.surfaceY !== null
        ? 1.0
        : Math.max(0, 1 - Math.max(0, groundY - 0.5) / 28);
    this.nearWaterFactor = this.isInWater
      ? 1.0
      : Math.max(distToShoreWater, this.waterState === 'wading' ? 0.75 : 0);

    const bob =
      this.isGrounded && this.currentSpeed > 0.4
        ? Math.abs(Math.sin(elapsedSec * 11.0)) * 0.045
        : this.isInWater
          ? Math.sin(elapsedSec * 2.8) * 0.055
          : 0;

    const targetTilt = this.isInWater
      ? Math.min(0.65, this.currentSpeed * 0.055) +
        (this.waterState === 'diving' ? 0.32 : 0)
      : 0;
    this.swimPitchTilt = THREE.MathUtils.damp(
      this.swimPitchTilt,
      targetTilt,
      7,
      delta,
    );

    this.group.position.set(
      this.position.x,
      this.position.y + bob,
      this.position.z,
    );
    this.group.rotation.set(this.swimPitchTilt, this.yaw, 0, 'YXZ');

    this.shadowDisc.position.set(
      this.position.x,
      groundY + 0.025,
      this.position.z,
    );
    const heightAboveGround = Math.max(0, this.position.y - groundY);
    const shadowScale = Math.max(0.55, 1 - heightAboveGround * 0.14);
    this.shadowDisc.scale.setScalar(shadowScale);
    (this.shadowDisc.material as THREE.MeshBasicMaterial).opacity = Math.max(
      0.16,
      (this.isInWater ? 0.35 : 0.65) - heightAboveGround * 0.14,
    );
  }

  public dispose(): void {
    this.bodyMesh.geometry.dispose();
    (this.bodyMesh.material as THREE.Material).dispose();
    this.visorMesh.geometry.dispose();
    (this.visorMesh.material as THREE.Material).dispose();
    this.packMesh.geometry.dispose();
    (this.packMesh.material as THREE.Material).dispose();
    this.shadowDisc.geometry.dispose();
    (this.shadowDisc.material as THREE.Material).dispose();
    this.shadowTex.dispose();
  }
}
