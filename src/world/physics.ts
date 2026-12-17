import * as THREE from 'three';
import type { ColliderGrid } from './colliderGrid';
import type { TerrainCollider } from './terrain';
import type { ObstacleCollider } from './types';

export type ColliderSource = readonly ObstacleCollider[] | ColliderGrid;

const _localQueryScratch: ObstacleCollider[] = [];

function getNearbyColliders(
  source: ColliderSource,
  x: number,
  z: number,
  radius: number,
): readonly ObstacleCollider[] {
  if (Array.isArray(source)) {
    return source;
  }
  return (source as ColliderGrid).queryRadius(x, z, radius, _localQueryScratch);
}

export function resolveHorizontalObstacles(
  pos: THREE.Vector3,
  actorRadius: number,
  colliders: ColliderSource,
): void {
  const nearby = getNearbyColliders(colliders, pos.x, pos.z, actorRadius + 4);
  for (let i = 0; i < nearby.length; i++) {
    const c = nearby[i];
    if (pos.y > c.minY + c.height) continue;

    const dx = pos.x - c.x;
    const dz = pos.z - c.z;
    const minDist = actorRadius + c.radius;
    const distSq = dx * dx + dz * dz;

    if (distSq < minDist * minDist) {
      const dist = Math.sqrt(distSq);
      if (dist > 0.0001) {
        const push = minDist - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
      } else {
        pos.x += minDist;
      }
    }
  }
}

export function resolveCameraCollision(
  pivot: THREE.Vector3,
  desiredCamPos: THREE.Vector3,
  terrain: TerrainCollider,
  colliders: ColliderSource,
  outPos: THREE.Vector3,
): void {
  outPos.copy(desiredCamPos);

  const dirX = desiredCamPos.x - pivot.x;
  const dirY = desiredCamPos.y - pivot.y;
  const dirZ = desiredCamPos.z - pivot.z;
  const totalDist = Math.hypot(dirX, dirY, dirZ);

  if (totalDist < 0.05) return;

  const invDist = 1 / totalDist;
  const rayX = dirX * invDist;
  const rayY = dirY * invDist;
  const rayZ = dirZ * invDist;

  let clampedDist = totalDist;

  // Query only colliders along the camera boom radius via ColliderGrid
  const midX = (pivot.x + desiredCamPos.x) * 0.5;
  const midZ = (pivot.z + desiredCamPos.z) * 0.5;
  const nearby = getNearbyColliders(
    colliders,
    midX,
    midZ,
    totalDist * 0.55 + 3,
  );

  for (let i = 0; i < nearby.length; i++) {
    const c = nearby[i];
    const r = c.radius + 0.25;
    const ox = pivot.x - c.x;
    const oz = pivot.z - c.z;

    const a = rayX * rayX + rayZ * rayZ;
    if (a < 0.0001) continue;
    const b = 2 * (ox * rayX + oz * rayZ);
    const cc = ox * ox + oz * oz - r * r;
    const disc = b * b - 4 * a * cc;
    if (disc < 0) continue;

    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-b - sqrtDisc) / (2 * a);
    if (t1 > 0.4 && t1 < clampedDist) {
      const hitY = pivot.y + rayY * t1;
      if (hitY >= c.minY && hitY <= c.minY + c.height) {
        clampedDist = Math.max(0.85, t1 - 0.18);
      }
    }
  }

  // Sample terrain clearance along the ray from pivot to clampedDist
  const steps = 8;
  for (let s = 1; s <= steps; s++) {
    const t = (clampedDist * s) / steps;
    const sx = pivot.x + rayX * t;
    const sy = pivot.y + rayY * t;
    const sz = pivot.z + rayZ * t;
    const groundY = terrain.getHeightAt(sx, sz) + 0.52;
    if (sy < groundY) {
      if (s === steps) {
        outPos.set(sx, groundY, sz);
        return;
      }
    }
  }

  outPos.set(
    pivot.x + rayX * clampedDist,
    pivot.y + rayY * clampedDist,
    pivot.z + rayZ * clampedDist,
  );

  // Final strict terrain floor safety clamp
  const minFloorY = terrain.getHeightAt(outPos.x, outPos.z) + 0.55;
  if (outPos.y < minFloorY) {
    outPos.y = minFloorY;
  }
}
