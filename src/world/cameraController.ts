import * as THREE from 'three';
import { type ColliderSource, resolveCameraCollision } from './physics';
import type { TerrainCollider } from './terrain';

export class ThirdPersonCameraController {
  public yaw = 0;
  public pitch = 0.22;
  public distance = 6.8;

  private readonly minDistance = 2.8;
  private readonly maxDistance = 18.0;
  private readonly landMinPitch = -0.18;
  private readonly waterMinPitch = -1.28;
  private readonly maxPitch = 1.15;
  private activeMinPitch = -0.18;

  private readonly smoothPivot = new THREE.Vector3();
  private readonly desiredPos = new THREE.Vector3();
  private readonly safePos = new THREE.Vector3();
  private readonly targetLookAt = new THREE.Vector3();
  private initialized = false;

  public setWaterMode(inWater: boolean): void {
    this.activeMinPitch = inWater ? this.waterMinPitch : this.landMinPitch;
    if (this.pitch < this.activeMinPitch) {
      this.pitch = this.activeMinPitch;
    }
  }

  public rotateBy(deltaX: number, deltaY: number, sensitivity = 0.0055): void {
    this.yaw -= deltaX * sensitivity;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch + deltaY * sensitivity,
      this.activeMinPitch,
      this.maxPitch,
    );
  }

  public adjustDistance(deltaWheel: number): void {
    this.distance = THREE.MathUtils.clamp(
      this.distance + deltaWheel * 0.004,
      this.minDistance,
      this.maxDistance,
    );
  }

  public resetBehind(characterPos: THREE.Vector3): void {
    this.yaw = 0;
    this.pitch = 0.22;
    this.distance = 6.8;
    this.smoothPivot.set(characterPos.x, characterPos.y + 1.35, characterPos.z);
    this.initialized = false;
  }

  public update(
    delta: number,
    camera: THREE.PerspectiveCamera,
    characterPos: THREE.Vector3,
    terrain: TerrainCollider,
    colliders: ColliderSource,
    instant = false,
  ): void {
    const targetPivotX = characterPos.x;
    const targetPivotY = characterPos.y + 1.38;
    const targetPivotZ = characterPos.z;

    if (!this.initialized || instant) {
      this.smoothPivot.set(targetPivotX, targetPivotY, targetPivotZ);
      this.initialized = true;
    } else {
      const followLambda = 14;
      this.smoothPivot.x = THREE.MathUtils.damp(
        this.smoothPivot.x,
        targetPivotX,
        followLambda,
        delta,
      );
      this.smoothPivot.y = THREE.MathUtils.damp(
        this.smoothPivot.y,
        targetPivotY,
        followLambda,
        delta,
      );
      this.smoothPivot.z = THREE.MathUtils.damp(
        this.smoothPivot.z,
        targetPivotZ,
        followLambda,
        delta,
      );
    }

    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);
    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);

    this.desiredPos.set(
      this.smoothPivot.x + sinYaw * cosPitch * this.distance,
      this.smoothPivot.y + sinPitch * this.distance,
      this.smoothPivot.z + cosYaw * cosPitch * this.distance,
    );

    resolveCameraCollision(
      this.smoothPivot,
      this.desiredPos,
      terrain,
      colliders,
      this.safePos,
    );

    if (instant) {
      camera.position.copy(this.safePos);
    } else {
      const camLambda = 18;
      camera.position.x = THREE.MathUtils.damp(
        camera.position.x,
        this.safePos.x,
        camLambda,
        delta,
      );
      camera.position.y = THREE.MathUtils.damp(
        camera.position.y,
        this.safePos.y,
        camLambda,
        delta,
      );
      camera.position.z = THREE.MathUtils.damp(
        camera.position.z,
        this.safePos.z,
        camLambda,
        delta,
      );
    }

    // Look slightly above horizon from Southern Spawn Cove so peaks stand prominently ahead
    this.targetLookAt.set(
      this.smoothPivot.x,
      this.smoothPivot.y + 0.32,
      this.smoothPivot.z,
    );
    camera.lookAt(this.targetLookAt);
  }
}
