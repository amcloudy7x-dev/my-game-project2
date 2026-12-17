import type { ObstacleCollider } from './types';

/**
 * Spatial hash grid for O(1) nearby ObstacleCollider queries across the 4 km × 4 km world,
 * avoiding full-world linear scans per frame in character & camera collision.
 */
export class ColliderGrid {
  private readonly cellSize: number;
  private readonly cells = new Map<string, ObstacleCollider[]>();
  private totalCount = 0;

  constructor(cellSize = 24) {
    this.cellSize = Math.max(4, cellSize);
  }

  private cellKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  public clear(): void {
    this.cells.clear();
    this.totalCount = 0;
  }

  public get size(): number {
    return this.totalCount;
  }

  public insert(collider: ObstacleCollider): void {
    const pad = Math.max(collider.radius, 0);
    const minCx = Math.floor((collider.x - pad) / this.cellSize);
    const maxCx = Math.floor((collider.x + pad) / this.cellSize);
    const minCz = Math.floor((collider.z - pad) / this.cellSize);
    const maxCz = Math.floor((collider.z + pad) / this.cellSize);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = this.cellKey(cx, cz);
        const bucket = this.cells.get(key);
        if (bucket) {
          bucket.push(collider);
        } else {
          this.cells.set(key, [collider]);
        }
      }
    }
    this.totalCount += 1;
  }

  public insertMany(colliders: readonly ObstacleCollider[]): void {
    for (let i = 0; i < colliders.length; i++) {
      this.insert(colliders[i]);
    }
  }

  public queryRadius(
    x: number,
    z: number,
    radius: number,
    out: ObstacleCollider[] = [],
  ): ObstacleCollider[] {
    out.length = 0;
    const minCx = Math.floor((x - radius) / this.cellSize);
    const maxCx = Math.floor((x + radius) / this.cellSize);
    const minCz = Math.floor((z - radius) / this.cellSize);
    const maxCz = Math.floor((z + radius) / this.cellSize);

    const seen = new Set<ObstacleCollider>();

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.cells.get(this.cellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          if (seen.has(item)) continue;
          const dx = item.x - x;
          const dz = item.z - z;
          const maxR = radius + item.radius;
          if (dx * dx + dz * dz <= maxR * maxR) {
            seen.add(item);
            out.push(item);
          }
        }
      }
    }

    return out;
  }
}
