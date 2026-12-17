import * as THREE from 'three';
import {
  sampleCentralLakeRadiusNorm,
  sampleCoastMetrics,
  sampleWaterways,
  sampleWorldTerrain,
} from './heightfield';
import { smoothstep, ValueNoise2D } from './noise';
import type { RegionId, RegionSample, WorldConfig } from './types';
import { CENTRAL_LAKE_SPEC } from './worldBlueprint';

export interface PathPoint {
  x: number;
  z: number;
  tangentX: number;
  tangentZ: number;
}

export const REGION_LABELS: Record<RegionId, string> = {
  'northern-highlands': 'Northern Highlands',
  'western-jungle': 'Western Jungle',
  'eastern-forest': 'Eastern Forest',
  'central-lake': 'Central Lake Basin',
  'southern-grasslands': 'Southern Grasslands',
  'redwood-forest': 'Redwood Terrace',
  'southern-wetlands': 'Southern Wetlands',
  'coastal-region': 'Coastal Shores',
};

// Fixed deterministic organic domain-warp noise for biome borders
const BIOME_WARP_NOISE = new ValueNoise2D(8821);

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Deterministic 8-biome map for the 4 km × 4 km handcrafted island.
 * Uses smooth elliptical zones + domain warp (zero hard rectangular boundaries)
 * and keeps fixed dirt/stone trails connecting major landmarks cleanly.
 */
export class WorldRegionMap {
  private readonly pathSamples: PathPoint[] = [];
  private readonly clearingCenters: Array<{ x: number; z: number; r: number }> = [
    { x: 140, z: 1340, r: 46 }, // Southern Starter Beach spawn vista
    { x: -30, z: 170, r: 28 }, // Central Lake southern overlook clearing
    { x: 480, z: 460, r: 48 }, // Sunken Temple Courtyard clearing
    { x: -248, z: -522, r: 22 }, // Obsidian Grotto overlook
  ];

  constructor(_config?: WorldConfig) {
    // Fixed scenic coastal & highland trail network connecting landmarks and bridges
    const trails = [
      // Trail 1: Southern Starter Beach -> Three Sisters -> Central Lake South Overlook
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(140, 0, 1340),
        new THREE.Vector3(75, 0, 1110),
        new THREE.Vector3(-25, 0, 860),
        new THREE.Vector3(-75, 0, 560),
        new THREE.Vector3(-30, 0, 210),
      ]),
      // Trail 2: Western Jungle Bridge -> Central Lake Rim -> Eastern Redwood Run Bridge -> Redwood Terrace
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-960, 0, -140),
        new THREE.Vector3(-796, 0, -64),
        new THREE.Vector3(-764, 0, -6),
        new THREE.Vector3(-420, 0, -90),
        new THREE.Vector3(-290, 0, -165),
      ]),
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(245, 0, -110),
        new THREE.Vector3(560, 0, -45),
        new THREE.Vector3(856, 0, 24),
        new THREE.Vector3(864, 0, 86),
        new THREE.Vector3(690, 0, 310),
        new THREE.Vector3(480, 0, 460),
      ]),
      // Trail 3: Central Lake North Rim -> Obsidian Grotto Overlook -> Obsidian-Frostfang Saddle Pass
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-210, 0, -295),
        new THREE.Vector3(-248, 0, -522),
        new THREE.Vector3(-275, 0, -780),
        new THREE.Vector3(-250, 0, -1040),
      ]),
    ];

    for (const spline of trails) {
      const steps = 120;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const p = spline.getPoint(t);
        const tan = spline.getTangent(t);
        this.pathSamples.push({
          x: p.x,
          z: p.z,
          tangentX: tan.x,
          tangentZ: tan.z,
        });
      }
    }
  }

  public getPathSamples(): readonly PathPoint[] {
    return this.pathSamples;
  }

  public getClearingCenters(): ReadonlyArray<{ x: number; z: number; r: number }> {
    return this.clearingCenters;
  }

  public sample(
    x: number,
    z: number,
    preSampledTerrain?: ReturnType<typeof sampleWorldTerrain>,
  ): RegionSample {
    const terrain = preSampledTerrain ?? sampleWorldTerrain(x, z);
    const coast = sampleCoastMetrics(x, z);
    const lakeNorm = sampleCentralLakeRadiusNorm(x, z);
    const ww = sampleWaterways(x, z);

    // Organic coordinate warp so biome boundaries flow naturally along terrain contours
    const warpX = BIOME_WARP_NOISE.fbm(x * 0.0014 + 3.1, z * 0.0014 - 2.2, 3) * 145;
    const warpZ = BIOME_WARP_NOISE.fbm(x * 0.0014 - 5.4, z * 0.0014 + 6.7, 3) * 145;
    const wx = x + warpX;
    const wz = z + warpZ;

    // 1. Coastal Region: beaches, rocky headlands, sea cliffs, coves, and all 3 offshore islands
    const distInland = -coast.signedCoastDist;
    const coastalBelt =
      coast.islandMask > 0.05
        ? clamp(coast.islandMask * 1.15, 0, 1)
        : 1 - smoothstep(45, 225, distInland);

    // 2. Central Lake Basin: lake water + surrounding shore meadow & inlets
    const lakeBasin =
      (1 - smoothstep(0.85, 1.48, lakeNorm)) * (1 - coastalBelt * 0.9);

    // 3. Northern Highlands: northern mountain massifs & 100–240 m foothill escarpment
    const northSlope = smoothstep(-320, -680, wz);
    const elevHighland = smoothstep(135, 260, terrain.height);
    const northernHighlands =
      clamp(Math.max(northSlope * 0.95, elevHighland), 0, 1) *
      (1 - coastalBelt * 0.72) *
      (1 - lakeBasin * 0.65);

    // 4. Southern Wetlands: low marsh basin & delta distributaries in southwest
    const wetlandWeight =
      clamp(terrain.wetlandFactor * 1.25, 0, 1) * (1 - coastalBelt * 0.6);

    // 5. Redwood Terrace Forest: elevated plateau & slopes around (520, 420)
    const rwDist = Math.hypot((wx - 520) / 380, (wz - 420) / 350);
    const redwoodForest =
      clamp(Math.max(terrain.terraceFactor * 1.1, 1 - smoothstep(0.55, 1.15, rwDist)), 0, 1) *
      (1 - coastalBelt * 0.75) *
      (1 - northernHighlands * 0.65);

    // 6. Western Jungle: lush western tropical river basin (X < -220, Z between -520 and +650)
    const jungleMask =
      smoothstep(-160, -520, wx) *
      smoothstep(-650, -280, wz) *
      (1 - smoothstep(420, 820, wz));
    const westernJungle =
      clamp(jungleMask, 0, 1) *
      (1 - coastalBelt * 0.75) *
      (1 - wetlandWeight * 0.8) *
      (1 - northernHighlands * 0.7);

    // 7. Eastern Forest: mixed temperate forest east of Central Lake (X > 180, Z -620..+450)
    const eastMask =
      smoothstep(140, 480, wx) *
      smoothstep(-740, -320, wz) *
      (1 - smoothstep(180, 620, wz));
    const easternForest =
      clamp(eastMask, 0, 1) *
      (1 - coastalBelt * 0.72) *
      (1 - northernHighlands * 0.7) *
      (1 - redwoodForest * 0.65);

    // 8. Southern Grasslands: open rolling meadows & hills south of Central Lake
    const southGrassMask =
      smoothstep(120, 460, wz) *
      smoothstep(-520, -120, wx) *
      (1 - smoothstep(460, 860, wx));
    const southernGrasslands =
      clamp(Math.max(southGrassMask, 0.12), 0, 1) *
      (1 - coastalBelt * 0.7) *
      (1 - wetlandWeight * 0.85) *
      (1 - redwoodForest * 0.6);

    const weights: Record<RegionId, number> = {
      'northern-highlands': northernHighlands,
      'western-jungle': westernJungle,
      'eastern-forest': easternForest,
      'central-lake': lakeBasin,
      'southern-grasslands': southernGrasslands,
      'redwood-forest': redwoodForest,
      'southern-wetlands': wetlandWeight,
      'coastal-region': coastalBelt,
    };

    // Normalize weights
    let sum = 0;
    for (const k of Object.keys(weights) as RegionId[]) {
      sum += weights[k];
    }
    const invSum = sum > 0.0001 ? 1 / sum : 1;
    for (const k of Object.keys(weights) as RegionId[]) {
      weights[k] *= invSum;
    }

    let dominant: RegionId = 'southern-grasslands';
    let maxW = -1;
    for (const k of Object.keys(weights) as RegionId[]) {
      if (weights[k] > maxW) {
        maxW = weights[k];
        dominant = k;
      }
    }

    // Override label cleanly if standing right inside Central Lake basin or coastal beach
    if (lakeNorm < 0.96 && terrain.height <= CENTRAL_LAKE_SPEC.surfaceY + 2) {
      dominant = 'central-lake';
    } else if (distInland < 26 || coast.islandMask > 0.15) {
      dominant = 'coastal-region';
    }

    // Landmark clearings & trails
    let clearing = 0;
    for (const c of this.clearingCenters) {
      const dist = Math.hypot(x - c.x, z - c.z);
      clearing = Math.max(clearing, 1 - smoothstep(c.r * 0.55, c.r * 1.25, dist));
    }

    // Fast path distance check against sampled landmarks trails
    let minPathDistSq = Infinity;
    for (let i = 0; i < this.pathSamples.length; i++) {
      const ps = this.pathSamples[i];
      const dx = x - ps.x;
      const dz = z - ps.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minPathDistSq) minPathDistSq = dSq;
    }
    const pathDistance = Math.sqrt(minPathDistSq);
    const suppressPathNearWater =
      ww.distance < ww.halfWidth + 2 || terrain.height < 1.2 ? 0 : 1;
    const pathFactor =
      (1 - smoothstep(2.2, 5.8, pathDistance)) * suppressPathNearWater;

    // Compatibility channels so VegetationSystem & helpers adapt organically
    const denseForest = clamp(
      weights['redwood-forest'] * 0.95 +
        weights['western-jungle'] * 0.85 +
        weights['eastern-forest'] * 0.55,
      0,
      1,
    );
    const openWoodland = clamp(
      weights['eastern-forest'] * 0.75 +
        weights['central-lake'] * 0.55 +
        weights['southern-wetlands'] * 0.4,
      0,
      1,
    );
    const grassland = clamp(
      weights['southern-grasslands'] * 0.95 + weights['central-lake'] * 0.4,
      0,
      1,
    );
    const rockyHighlands = clamp(
      weights['northern-highlands'] * 0.95 + weights['coastal-region'] * 0.25,
      0,
      1,
    );

    return {
      dominant,
      label: REGION_LABELS[dominant],
      weights,
      denseForest,
      openWoodland,
      grassland,
      rockyHighlands,
      clearing,
      pathFactor,
      pathDistance,
    };
  }
}
