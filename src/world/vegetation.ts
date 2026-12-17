import * as THREE from 'three';
import { assetRegistry } from 'virtual:asset-registry';
import {
  beginCacheHold,
  loadGltfWithCache,
  releaseCacheOwner,
} from '../services/assetCache';
import type { AssetRegistryEntry } from '../types/assetReport';
import { ColliderGrid } from './colliderGrid';
import { sampleCoastMetrics, sampleWaterways, sampleWorldTerrain } from './heightfield';
import { createRng, ValueNoise2D } from './noise';
import type { WorldRegionMap } from './regions';
import type { TerrainCollider } from './terrain';
import type {
  ObstacleCollider,
  QualityProfile,
  WorldConfig,
  WorldLoadProgress,
} from './types';
import {
  CENTRAL_LAKE_LEVEL_Y,
  OFFSHORE_ISLANDS,
  REDWOOD_TERRACE_SPEC,
  STONE_BRIDGES,
  WATERFALL_DROPS,
  WORLD_HALF_METERS,
  WORLD_LANDMARKS,
  WORLD_SIZE_METERS,
} from './worldBlueprint';

interface PlacementRecord {
  modelName: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  tiltX: number;
  tiltZ: number;
  scale: number;
  tier: 'macro' | 'detail';
  chunkKey: string;
}

interface ChunkGroup {
  key: string;
  centerX: number;
  centerZ: number;
  tier: 'macro' | 'detail';
  group: THREE.Group;
  meshes: THREE.InstancedMesh[];
}

interface ExtractedPrimitive {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  localMatrix: THREE.Matrix4;
  minY: number;
}

class SpatialGrid {
  private readonly cellSize: number;
  private readonly cells = new Map<string, Array<{ x: number; z: number; r: number }>>();

  constructor(cellSize: number) {
    this.cellSize = cellSize;
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  public canPlace(x: number, z: number, radius: number): boolean {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const span = Math.ceil(radius / this.cellSize) + 1;

    for (let dx = -span; dx <= span; dx++) {
      for (let dz = -span; dz <= span; dz++) {
        const list = this.cells.get(this.key(cx + dx, cz + dz));
        if (!list) continue;
        for (const item of list) {
          const minDist = radius + item.r;
          const distSq = (x - item.x) ** 2 + (z - item.z) ** 2;
          if (distSq < minDist * minDist) return false;
        }
      }
    }
    return true;
  }

  public insert(x: number, z: number, r: number): void {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const k = this.key(cx, cz);
    const arr = this.cells.get(k);
    if (arr) arr.push({ x, z, r });
    else this.cells.set(k, [{ x, z, r }]);
  }
}

export interface AssetCatalogGroups {
  commonTrees: AssetRegistryEntry[];
  pineTrees: AssetRegistryEntry[];
  twistedTrees: AssetRegistryEntry[];
  deadTrees: AssetRegistryEntry[];
  greenBushes: AssetRegistryEntry[];
  autumnBushes: AssetRegistryEntry[];
  flowers: AssetRegistryEntry[];
  petals: AssetRegistryEntry[];
  grass: AssetRegistryEntry[];
  otherVegetation: AssetRegistryEntry[];
  rocks: AssetRegistryEntry[];
  pebbles: AssetRegistryEntry[];
  pathStones: AssetRegistryEntry[];
  missingExpected: string[];
}

export function buildWorldAssetCatalog(): AssetCatalogGroups {
  const missingExpected: string[] = [];

  for (const entry of assetRegistry.entries) {
    if (entry.hasBrokenDependencies) {
      missingExpected.push(
        `${entry.fileName} (${entry.missingDependencies.join(', ') || entry.parseError || 'broken'})`,
      );
    }
  }

  const pick = (prefix: string): AssetRegistryEntry[] =>
    assetRegistry.entries.filter(
      (e) => !e.hasBrokenDependencies && e.name.startsWith(prefix),
    );

  const commonTrees = pick('CommonTree_');
  const pineTrees = pick('Pine_');
  const twistedTrees = pick('TwistedTree_');
  const deadTrees = pick('DeadTree_');
  const greenBushes = pick('Bush_Common_Flowers');
  const autumnBushes = assetRegistry.entries.filter(
    (e) => !e.hasBrokenDependencies && e.name === 'Bush_Common',
  );
  const flowers = pick('Flower_');
  const petals = pick('Petal_');
  const grass = pick('Grass_');
  const otherVegetation = [
    ...pick('Clover_'),
    ...pick('Fern_'),
    ...pick('Plant_'),
    ...pick('Mushroom_'),
  ];
  const rocks = pick('Rock_Medium_');
  const pebbles = pick('Pebble_');
  const pathStones = pick('RockPath_');

  if (commonTrees.length === 0) missingExpected.push('CommonTree_*');
  if (pineTrees.length === 0) missingExpected.push('Pine_*');
  if (grass.length === 0) missingExpected.push('Grass_*');
  if (rocks.length === 0) missingExpected.push('Rock_Medium_*');

  return {
    commonTrees,
    pineTrees,
    twistedTrees,
    deadTrees,
    greenBushes,
    autumnBushes,
    flowers,
    petals,
    grass,
    otherVegetation,
    rocks,
    pebbles,
    pathStones,
    missingExpected,
  };
}

function getTreeScaleRange(modelName: string, isRedwood: boolean): [number, number] {
  if (isRedwood && modelName.startsWith('Pine_')) return [1.45, 2.15];
  if (modelName.startsWith('TwistedTree_')) return [0.65, 0.92];
  if (modelName.startsWith('DeadTree_')) return [0.72, 1.0];
  if (modelName.startsWith('Pine_')) return [1.05, 1.48];
  return [0.95, 1.38];
}

function getVegetationScaleRange(modelName: string): [number, number] {
  if (modelName.startsWith('Fern_')) return [0.5, 0.8];
  if (modelName.includes('_Big')) return [0.95, 1.35];
  if (modelName.startsWith('Mushroom_')) return [0.75, 1.25];
  if (modelName.startsWith('Grass_')) return [0.85, 1.35];
  if (modelName.startsWith('Flower_')) return [0.85, 1.3];
  if (modelName.startsWith('Petal_')) return [0.8, 1.25];
  return [0.85, 1.25];
}

function isNearBridgeOrRuinsOrSpawnVista(x: number, z: number): boolean {
  for (const br of STONE_BRIDGES) {
    const mx = (br.start.x + br.end.x) * 0.5;
    const mz = (br.start.z + br.end.z) * 0.5;
    if (Math.hypot(x - mx, z - mz) < 44) return true;
  }
  const ruins = REDWOOD_TERRACE_SPEC.ruinsCourtyard;
  if (Math.hypot(x - ruins.x, z - ruins.z) < ruins.padRadius * 0.92) {
    return true;
  }
  // Keep direct northern vista corridor right in front of Starter Beach (140, 1340) open
  if (Math.abs(x - 140) < 20 && z >= 1255 && z <= 1358) {
    return true;
  }
  return false;
}

let nextVegetationOwnerSeq = 0;

export class VegetationSystem {
  public readonly root = new THREE.Group();
  public readonly colliders: ObstacleCollider[] = [];
  public readonly colliderGrid = new ColliderGrid(24);
  private readonly chunks: ChunkGroup[] = [];
  private readonly config: WorldConfig;
  private readonly quality: QualityProfile;
  private readonly catalog: AssetCatalogGroups;
  private readonly failedAssets: string[] = [];
  private readonly activeAssets = new Set<string>();
  private readonly ownerId = `world-vegetation-${++nextVegetationOwnerSeq}`;
  private disposed = false;

  constructor(
    config: WorldConfig,
    quality: QualityProfile,
    catalog: AssetCatalogGroups,
  ) {
    this.config = config;
    this.quality = quality;
    this.catalog = catalog;
  }

  public getCurrentLoadingAssets(): string[] {
    return Array.from(this.activeAssets);
  }

  private getChunkCoords(x: number, z: number): {
    cx: number;
    cz: number;
    key: string;
  } {
    const grid = this.quality.chunkGridCount;
    const half = WORLD_HALF_METERS;
    const chunkSize = WORLD_SIZE_METERS / grid;
    const cx = Math.max(0, Math.min(grid - 1, Math.floor((x + half) / chunkSize)));
    const cz = Math.max(0, Math.min(grid - 1, Math.floor((z + half) / chunkSize)));
    return { cx, cz, key: `${cx}_${cz}` };
  }

  public async populate(
    terrain: TerrainCollider,
    regions: WorldRegionMap,
    onProgress: (progress: WorldLoadProgress) => void,
  ): Promise<void> {
    const rng = createRng(this.config.seed + 901);
    const clusterNoise = new ValueNoise2D(this.config.seed + 419);
    const densityMult = this.quality.densityScale;

    const treeGrid = new SpatialGrid(9.0);
    const bushGrid = new SpatialGrid(4.5);
    const rockGrid = new SpatialGrid(5.5);

    const placementsByModel = new Map<string, PlacementRecord[]>();
    const addPlacement = (rec: PlacementRecord) => {
      const arr = placementsByModel.get(rec.modelName);
      if (arr) arr.push(rec);
      else placementsByModel.set(rec.modelName, [rec]);
    };

    const pickFrom = (list: AssetRegistryEntry[]): AssetRegistryEntry | null =>
      list.length > 0 ? list[Math.floor(rng() * list.length)] : null;

    const treeAnchors: Array<{ x: number; z: number; isAutumn: boolean }> = [];

    // Helper: pick biased coordinate inside mainland/islands + extra detail zones around spawn, lake, ruins & trails
    const sampleLandCoord = (biasToHotspot: boolean): [number, number] => {
      if (biasToHotspot) {
        const roll = rng();
        if (roll < 0.3) {
          // Starter Beach & Southern Grasslands belt
          const ang = rng() * Math.PI * 2;
          const r = Math.pow(rng(), 0.72) * 320;
          return [140 + Math.cos(ang) * r, 1210 + Math.sin(ang) * r * 0.65];
        }
        if (roll < 0.54) {
          // Central Lake rim
          const ang = rng() * Math.PI * 2;
          const r = 235 + rng() * 195;
          return [-30 + Math.cos(ang) * r * 1.15, -90 + Math.sin(ang) * r];
        }
        if (roll < 0.76) {
          // Landmarks & bridge approaches
          const lm = WORLD_LANDMARKS[Math.floor(rng() * WORLD_LANDMARKS.length)];
          const ang = rng() * Math.PI * 2;
          const r = 18 + rng() * 175;
          return [lm.x + Math.cos(ang) * r, lm.z + Math.sin(ang) * r];
        }
      }
      return [(rng() * 2 - 1) * 1880, (rng() * 2 - 1) * 1880];
    };

    const isDryVegetationSpot = (x: number, z: number): boolean => {
      const ts = sampleWorldTerrain(x, z);
      if (ts.height < 0.9 || ts.snowFactor > 0.38 || ts.height > 495) return false;
      if (ts.lakeFactor > 0.32 && ts.height < CENTRAL_LAKE_LEVEL_Y + 0.5) return false;
      const ww = sampleWaterways(x, z);
      if (ww.distance < ww.halfWidth + 2.8) return false;
      if (isNearBridgeOrRuinsOrSpawnVista(x, z)) return false;
      return true;
    };

    // 1. Macro Forest & Biome Tree Distribution across all 8 biomes + 3 offshore islands
    const treeAttempts = Math.round(6800 * this.config.treeDensity * densityMult);
    for (let i = 0; i < treeAttempts; i++) {
      const [x, z] = sampleLandCoord(i < treeAttempts * 0.34);
      if (!isDryVegetationSpot(x, z)) continue;

      const slope = terrain.getSlopeAt(x, z);
      if (slope > 0.34) continue;

      const reg = regions.sample(x, z);
      if (reg.pathDistance < 6.0 || reg.clearing > 0.45) continue;

      const w = reg.weights;
      const targetProb =
        w['redwood-forest'] * 0.94 +
        w['western-jungle'] * 0.9 +
        w['eastern-forest'] * 0.8 +
        w['northern-highlands'] * 0.38 +
        w['central-lake'] * 0.45 +
        w['southern-wetlands'] * 0.42 +
        w['southern-grasslands'] * 0.16 +
        w['coastal-region'] * 0.22;

      const clusterVal = (clusterNoise.fbm(x * 0.006, z * 0.006, 2) + 1) * 0.5;
      if (rng() > targetProb * (0.4 + clusterVal * 0.75)) continue;

      const minRadius =
        w['redwood-forest'] > 0.4 || w['western-jungle'] > 0.4
          ? 6.5
          : w['eastern-forest'] > 0.4
            ? 8.0
            : 10.5;
      if (!treeGrid.canPlace(x, z, minRadius)) continue;

      const y = sampleWorldTerrain(x, z).height;
      let chosen: AssetRegistryEntry | null = null;
      let isAutumn = false;
      const isRedwood = w['redwood-forest'] > 0.38;

      if (reg.dominant === 'northern-highlands' && y > 240) {
        chosen =
          rng() < 0.48
            ? pickFrom(this.catalog.deadTrees)
            : pickFrom(this.catalog.pineTrees);
      } else if (isRedwood) {
        chosen =
          rng() < 0.82
            ? pickFrom(this.catalog.pineTrees)
            : pickFrom(this.catalog.commonTrees);
      } else if (reg.dominant === 'western-jungle' || reg.dominant === 'southern-wetlands') {
        if (rng() < 0.32 && this.catalog.twistedTrees.length > 0) {
          chosen = pickFrom(this.catalog.twistedTrees);
          isAutumn = true;
        } else {
          chosen = pickFrom(this.catalog.commonTrees);
        }
      } else if (reg.dominant === 'eastern-forest') {
        const groveVal = clusterNoise.sample(x * 0.008 + 4, z * 0.008 - 3);
        if (groveVal > 0.34 && this.catalog.twistedTrees.length > 0) {
          chosen = pickFrom(this.catalog.twistedTrees);
          isAutumn = true;
        } else {
          chosen =
            rng() < 0.58
              ? pickFrom(this.catalog.pineTrees)
              : pickFrom(this.catalog.commonTrees);
        }
      } else {
        chosen =
          rng() < 0.68
            ? pickFrom(this.catalog.commonTrees)
            : pickFrom(this.catalog.pineTrees);
      }

      if (!chosen) continue;
      const [sMin, sMax] = getTreeScaleRange(chosen.name, isRedwood);
      const scale = sMin + rng() * (sMax - sMin);
      const chunk = this.getChunkCoords(x, z);

      treeGrid.insert(x, z, minRadius);
      treeAnchors.push({ x, z, isAutumn });

      const collider: ObstacleCollider = {
        x,
        z,
        radius: 0.62 * scale,
        height: 7.0 * scale,
        minY: y,
      };
      this.colliders.push(collider);
      this.colliderGrid.insert(collider);

      addPlacement({
        modelName: chosen.name,
        x,
        y,
        z,
        yaw: rng() * Math.PI * 2,
        tiltX: (rng() - 0.5) * 0.05,
        tiltZ: (rng() - 0.5) * 0.05,
        scale,
        tier: 'macro',
        chunkKey: chunk.key,
      });
    }

    // Populate trees on the 3 offshore islands explicitly so their silhouettes pop across water
    for (const isl of OFFSHORE_ISLANDS) {
      for (let t = 0; t < 18; t++) {
        const ang = rng() * Math.PI * 2;
        const dist = 14 + rng() * (Math.min(isl.radiusX, isl.radiusZ) * 0.68);
        const x = isl.x + Math.cos(ang) * dist;
        const z = isl.z + Math.sin(ang) * dist;
        const y = sampleWorldTerrain(x, z).height;
        if (y < 2.2 || terrain.getSlopeAt(x, z) > 0.42) continue;
        if (!treeGrid.canPlace(x, z, 8)) continue;
        const chosen = pickFrom(this.catalog.pineTrees) ?? pickFrom(this.catalog.commonTrees);
        if (!chosen) continue;
        treeGrid.insert(x, z, 8);
        const scale = 1.0 + rng() * 0.45;
        const chunk = this.getChunkCoords(x, z);
        const collider: ObstacleCollider = { x, z, radius: 0.6 * scale, height: 6.5 * scale, minY: y };
        this.colliders.push(collider);
        this.colliderGrid.insert(collider);
        addPlacement({
          modelName: chosen.name,
          x,
          y,
          z,
          yaw: rng() * Math.PI * 2,
          tiltX: (rng() - 0.5) * 0.06,
          tiltZ: (rng() - 0.5) * 0.06,
          scale,
          tier: 'macro',
          chunkKey: chunk.key,
        });
      }
    }

    // 2. Natural Rock Formations on peaks, headlands, waterfalls, landmarks, and shorelines
    const rockAttempts = Math.round(2400 * this.config.rockDensity * densityMult);
    for (let i = 0; i < rockAttempts; i++) {
      const [x, z] = sampleLandCoord(i < rockAttempts * 0.3);
      const ts = sampleWorldTerrain(x, z);
      if (ts.height < -0.4 || isNearBridgeOrRuinsOrSpawnVista(x, z)) continue;

      const reg = regions.sample(x, z);
      if (reg.pathDistance < 4.5) continue;
      if (!treeGrid.canPlace(x, z, 2.8)) continue;
      if (!rockGrid.canPlace(x, z, 4.2)) continue;

      const slope = terrain.getSlopeAt(x, z);
      const coast = sampleCoastMetrics(x, z);
      const rockProb =
        reg.weights['northern-highlands'] * 0.72 +
        coast.headlandCliffFactor * 0.45 +
        (slope > 0.22 ? 0.55 : 0.06);
      if (rng() > rockProb) continue;

      const chosen = pickFrom(this.catalog.rocks);
      if (!chosen) continue;

      const scale = 0.85 + rng() * 1.45;
      const chunk = this.getChunkCoords(x, z);
      rockGrid.insert(x, z, 4.2);

      const collider: ObstacleCollider = {
        x,
        z,
        radius: 1.15 * scale,
        height: 2.1 * scale,
        minY: ts.height,
      };
      this.colliders.push(collider);
      this.colliderGrid.insert(collider);

      addPlacement({
        modelName: chosen.name,
        x,
        y: ts.height,
        z,
        yaw: rng() * Math.PI * 2,
        tiltX: (rng() - 0.5) * 0.22,
        tiltZ: (rng() - 0.5) * 0.22,
        scale,
        tier: 'macro',
        chunkKey: chunk.key,
      });
    }

    // Scenic boulder accents framing waterfall plunge pools, rock formations, and Sunspire Arch
    for (const lm of WORLD_LANDMARKS) {
      if (
        lm.category === 'rock-formation' ||
        lm.category === 'waterfall' ||
        lm.category === 'arch' ||
        lm.category === 'ruins'
      ) {
        const count = lm.category === 'rock-formation' ? 8 : 5;
        for (let k = 0; k < count; k++) {
          const ang = (k / count) * Math.PI * 2 + rng() * 0.5;
          const rad = lm.category === 'rock-formation' ? 6 + rng() * 14 : 18 + rng() * 18;
          const x = lm.x + Math.cos(ang) * rad;
          const z = lm.z + Math.sin(ang) * rad;
          const ts = sampleWorldTerrain(x, z);
          if (ts.height < 0.2) continue;
          const chosen = pickFrom(this.catalog.rocks);
          if (!chosen) continue;
          const scale = lm.category === 'rock-formation' ? 1.8 + rng() * 1.4 : 1.0 + rng() * 0.9;
          const chunk = this.getChunkCoords(x, z);
          const col: ObstacleCollider = { x, z, radius: 1.2 * scale, height: 2.4 * scale, minY: ts.height };
          this.colliders.push(col);
          this.colliderGrid.insert(col);
          addPlacement({
            modelName: chosen.name,
            x,
            y: ts.height,
            z,
            yaw: rng() * Math.PI * 2,
            tiltX: (rng() - 0.5) * 0.16,
            tiltZ: (rng() - 0.5) * 0.16,
            scale,
            tier: 'macro',
            chunkKey: chunk.key,
          });
        }
      }
    }

    // 3. Stepping Stones along fixed scenic trails
    if (this.catalog.pathStones.length > 0) {
      const pathSamples = regions.getPathSamples();
      for (let i = 2; i < pathSamples.length; i += 4) {
        if (rng() > 0.55) continue;
        const ps = pathSamples[i];
        if (!isDryVegetationSpot(ps.x, ps.z)) continue;
        const lateral = (rng() - 0.5) * 2.4;
        const x = ps.x - ps.tangentZ * lateral;
        const z = ps.z + ps.tangentX * lateral;
        const chosen = pickFrom(this.catalog.pathStones);
        if (!chosen) continue;
        const y = terrain.getHeightAt(x, z);
        const norm = terrain.getNormalAt(x, z);
        const chunk = this.getChunkCoords(x, z);
        addPlacement({
          modelName: chosen.name,
          x,
          y,
          z,
          yaw: Math.atan2(ps.tangentX, ps.tangentZ) + (rng() - 0.5) * 0.4,
          tiltX: norm.z * 0.3,
          tiltZ: -norm.x * 0.3,
          scale: 0.75 + rng() * 0.45,
          tier: 'macro',
          chunkKey: chunk.key,
        });
      }
    }

    // 4. Bushes clustered around tree anchors and biome edges
    const bushTargetCount = Math.round(1400 * this.config.treeDensity * densityMult);
    for (let i = 0; i < bushTargetCount; i++) {
      let x = 0;
      let z = 0;
      let nearAutumn = false;

      if (treeAnchors.length > 0 && rng() < 0.76) {
        const anchor = treeAnchors[Math.floor(rng() * treeAnchors.length)];
        const angle = rng() * Math.PI * 2;
        const dist = 2.6 + rng() * 4.5;
        x = anchor.x + Math.cos(angle) * dist;
        z = anchor.z + Math.sin(angle) * dist;
        nearAutumn = anchor.isAutumn;
      } else {
        [x, z] = sampleLandCoord(true);
      }

      if (!isDryVegetationSpot(x, z) || terrain.getSlopeAt(x, z) > 0.28) continue;
      if (!bushGrid.canPlace(x, z, 2.0)) continue;

      const chosen = nearAutumn
        ? pickFrom(this.catalog.autumnBushes) ?? pickFrom(this.catalog.greenBushes)
        : pickFrom(this.catalog.greenBushes) ?? pickFrom(this.catalog.autumnBushes);
      if (!chosen) continue;

      bushGrid.insert(x, z, 2.0);
      const y = sampleWorldTerrain(x, z).height;
      const chunk = this.getChunkCoords(x, z);

      addPlacement({
        modelName: chosen.name,
        x,
        y,
        z,
        yaw: rng() * Math.PI * 2,
        tiltX: (rng() - 0.5) * 0.08,
        tiltZ: (rng() - 0.5) * 0.08,
        scale: 0.8 + rng() * 0.55,
        tier: 'macro',
        chunkKey: chunk.key,
      });
    }

    // 5. Flower Clusters & Petals focused near spawn cove, lake shores, grasslands & clearings
    const flowerClusterCenters = Math.round(180 * this.config.flowerDensity * densityMult);
    for (let c = 0; c < flowerClusterCenters; c++) {
      const [cx, cz] = sampleLandCoord(true);
      if (!isDryVegetationSpot(cx, cz)) continue;
      const reg = regions.sample(cx, cz);
      if (reg.pathDistance < 3.0 || reg.weights['northern-highlands'] > 0.6) continue;

      const patchSpecies = pickFrom(this.catalog.flowers);
      if (!patchSpecies) continue;

      const patchCount = 4 + Math.floor(rng() * 7);
      for (let j = 0; j < patchCount; j++) {
        const angle = rng() * Math.PI * 2;
        const r = Math.pow(rng(), 0.7) * 5.8;
        const x = cx + Math.cos(angle) * r;
        const z = cz + Math.sin(angle) * r;
        if (!isDryVegetationSpot(x, z) || terrain.getSlopeAt(x, z) > 0.25) continue;
        const chosen = rng() < 0.75 ? patchSpecies : pickFrom(this.catalog.flowers);
        if (!chosen) continue;
        const [sMin, sMax] = getVegetationScaleRange(chosen.name);
        const y = sampleWorldTerrain(x, z).height;
        const chunk = this.getChunkCoords(x, z);
        addPlacement({
          modelName: chosen.name,
          x,
          y,
          z,
          yaw: rng() * Math.PI * 2,
          tiltX: (rng() - 0.5) * 0.1,
          tiltZ: (rng() - 0.5) * 0.1,
          scale: sMin + rng() * (sMax - sMin),
          tier: 'detail',
          chunkKey: chunk.key,
        });
      }
    }

    if (this.catalog.petals.length > 0) {
      const petalCount = Math.round(280 * this.config.flowerDensity * densityMult);
      for (let i = 0; i < petalCount; i++) {
        const [x, z] = sampleLandCoord(true);
        if (!isDryVegetationSpot(x, z) || terrain.getSlopeAt(x, z) > 0.25) continue;
        const chosen = pickFrom(this.catalog.petals);
        if (!chosen) continue;
        const y = sampleWorldTerrain(x, z).height;
        const chunk = this.getChunkCoords(x, z);
        addPlacement({
          modelName: chosen.name,
          x,
          y,
          z,
          yaw: rng() * Math.PI * 2,
          tiltX: 0,
          tiltZ: 0,
          scale: 0.78 + rng() * 0.5,
          tier: 'detail',
          chunkKey: chunk.key,
        });
      }
    }

    // 6. Grass, Ferns, Clovers, Plants & Mushrooms in explored hotspots and scenic meadows
    const grassCount = Math.round(3800 * this.config.grassDensity * densityMult);
    for (let i = 0; i < grassCount; i++) {
      const [x, z] = sampleLandCoord(true);
      if (!isDryVegetationSpot(x, z)) continue;
      if (terrain.getSlopeAt(x, z) > 0.25) continue;

      const reg = regions.sample(x, z);
      if (reg.pathFactor > 0.25) continue;

      let chosen: AssetRegistryEntry | null = null;
      if (
        (reg.dominant === 'western-jungle' || reg.dominant === 'redwood-forest') &&
        rng() < 0.38 &&
        this.catalog.otherVegetation.length > 0
      ) {
        chosen = pickFrom(this.catalog.otherVegetation);
      } else if (rng() < 0.16 && this.catalog.otherVegetation.length > 0) {
        chosen = pickFrom(this.catalog.otherVegetation);
      } else {
        chosen = pickFrom(this.catalog.grass);
      }

      if (!chosen) continue;
      const [sMin, sMax] = getVegetationScaleRange(chosen.name);
      const y = sampleWorldTerrain(x, z).height;
      const chunk = this.getChunkCoords(x, z);
      addPlacement({
        modelName: chosen.name,
        x,
        y,
        z,
        yaw: rng() * Math.PI * 2,
        tiltX: (rng() - 0.5) * 0.1,
        tiltZ: (rng() - 0.5) * 0.1,
        scale: sMin + rng() * (sMax - sMin),
        tier: 'detail',
        chunkKey: chunk.key,
      });
    }

    // Small pebbles around riverbanks, waterfall plunge pools & highlands
    if (this.catalog.pebbles.length > 0) {
      const pebbleCount = Math.round(550 * this.config.rockDensity * densityMult);
      for (let i = 0; i < pebbleCount; i++) {
        const biasWf = i < WATERFALL_DROPS.length * 10;
        const x = biasWf
          ? WATERFALL_DROPS[i % WATERFALL_DROPS.length].pool.x + (rng() - 0.5) * 75
          : sampleLandCoord(true)[0];
        const z = biasWf
          ? WATERFALL_DROPS[i % WATERFALL_DROPS.length].pool.z + (rng() - 0.5) * 75
          : sampleLandCoord(true)[1];
        const ts = sampleWorldTerrain(x, z);
        if (ts.height < 0.2) continue;
        const chosen = pickFrom(this.catalog.pebbles);
        if (!chosen) continue;
        const chunk = this.getChunkCoords(x, z);
        addPlacement({
          modelName: chosen.name,
          x,
          y: ts.height,
          z,
          yaw: rng() * Math.PI * 2,
          tiltX: (rng() - 0.5) * 0.16,
          tiltZ: (rng() - 0.5) * 0.16,
          scale: 0.75 + rng() * 0.75,
          tier: 'detail',
          chunkKey: chunk.key,
        });
      }
    }

    // 7. Stream-load unique used models lazily in priority batches and build InstancedMeshes
    const entryMap = new Map(assetRegistry.entries.map((e) => [e.name, e]));
    const uniqueModels = Array.from(placementsByModel.keys());
    const priorityOrder = (name: string): number => {
      if (name.includes('Tree') || name.startsWith('Pine_')) return 0;
      if (name.startsWith('Rock') || name.startsWith('Bush')) return 1;
      if (name.startsWith('Flower') || name.startsWith('Fern') || name.startsWith('Plant')) return 2;
      return 3;
    };
    uniqueModels.sort((a, b) => priorityOrder(a) - priorityOrder(b));

    let totalInstances = 0;
    for (const list of placementsByModel.values()) totalInstances += list.length;

    let loadedCount = 0;
    const totalCount = Math.max(uniqueModels.length, 1);

    const dummy = new THREE.Object3D();
    const euler = new THREE.Euler();
    const tempMatrix = new THREE.Matrix4();
    const chunkMap = new Map<string, ChunkGroup>();

    const getOrCreateChunk = (
      chunkKey: string,
      tier: 'macro' | 'detail',
    ): ChunkGroup => {
      const fullKey = `${chunkKey}_${tier}`;
      const existing = chunkMap.get(fullKey);
      if (existing) return existing;

      const [cxStr, czStr] = chunkKey.split('_');
      const cx = Number(cxStr);
      const cz = Number(czStr);
      const grid = this.quality.chunkGridCount;
      const chunkSize = WORLD_SIZE_METERS / grid;
      const centerX = -WORLD_HALF_METERS + (cx + 0.5) * chunkSize;
      const centerZ = -WORLD_HALF_METERS + (cz + 0.5) * chunkSize;

      const group = new THREE.Group();
      this.root.add(group);
      const created: ChunkGroup = {
        key: fullKey,
        centerX,
        centerZ,
        tier,
        group,
        meshes: [],
      };
      chunkMap.set(fullKey, created);
      this.chunks.push(created);
      return created;
    };

    if (this.disposed) return;
    beginCacheHold(this.ownerId);

    const BATCH_SIZE = 4;
    for (let i = 0; i < uniqueModels.length; i += BATCH_SIZE) {
      if (this.disposed) return;

      const batch = uniqueModels.slice(i, i + BATCH_SIZE);
      const batchEntries = batch
        .map((name) => entryMap.get(name))
        .filter((e): e is AssetRegistryEntry => Boolean(e));

      for (const e of batchEntries) {
        this.activeAssets.add(e.fileName);
      }

      onProgress({
        stage: `Streaming ${batchEntries.map((e) => e.name).join(', ')} (${loadedCount}/${totalCount})...`,
        percent: Math.round(15 + (loadedCount / totalCount) * 85),
        loadedAssets: loadedCount,
        totalAssets: totalCount,
        instanceCount: totalInstances,
        missingAssets: this.catalog.missingExpected,
        failedAssets: [...this.failedAssets],
        currentAsset: batchEntries[0]?.fileName ?? null,
      });

      await Promise.all(
        batch.map(async (modelName) => {
          const entry = entryMap.get(modelName);
          const placements = placementsByModel.get(modelName);
          if (!entry || !placements || placements.length === 0) {
            if (entry) this.activeAssets.delete(entry.fileName);
            return;
          }

          try {
            const { entry: cached } = await loadGltfWithCache(
              entry.url,
              {
                onManagerError: (failedUrl) => {
                  console.error(
                    `[VegetationSystem] Dependency failed while loading ${entry.fileName}: ${failedUrl}`,
                  );
                },
              },
              { ownerId: this.ownerId },
            );
            if (this.disposed) return;

            cached.gltf.scene.updateMatrixWorld(true);
            const modelBox = new THREE.Box3().setFromObject(cached.gltf.scene);
            const modelMinY = Number.isFinite(modelBox.min.y)
              ? modelBox.min.y
              : 0;

            const primitives: ExtractedPrimitive[] = [];
            cached.gltf.scene.traverse((child) => {
              if (child instanceof THREE.Mesh && child.geometry) {
                primitives.push({
                  geometry: child.geometry,
                  material: child.material,
                  localMatrix: child.matrixWorld.clone(),
                  minY: modelMinY,
                });
              }
            });

            if (primitives.length === 0) return;

            const byChunk = new Map<string, PlacementRecord[]>();
            for (const p of placements) {
              const k = `${p.chunkKey}|${p.tier}`;
              const arr = byChunk.get(k);
              if (arr) arr.push(p);
              else byChunk.set(k, [p]);
            }

            const isTreeOrRock =
              modelName.includes('Tree') ||
              modelName.startsWith('Pine_') ||
              modelName.startsWith('Rock_Medium') ||
              modelName.startsWith('Bush_');

            for (const [k, chunkList] of byChunk.entries()) {
              const [chunkKey, tierStr] = k.split('|');
              const tier = tierStr as 'macro' | 'detail';
              const chunkGroup = getOrCreateChunk(chunkKey, tier);

              for (const prim of primitives) {
                const inst = new THREE.InstancedMesh(
                  prim.geometry,
                  prim.material,
                  chunkList.length,
                );
                inst.castShadow = this.quality.shadowsEnabled && isTreeOrRock;
                inst.receiveShadow = this.quality.shadowsEnabled;
                inst.frustumCulled = true;

                for (let idx = 0; idx < chunkList.length; idx++) {
                  const p = chunkList[idx];
                  const sink = p.tier === 'macro' ? 0.1 : 0.03;
                  const groundedY = p.y - prim.minY * p.scale - sink;

                  dummy.position.set(p.x, groundedY, p.z);
                  euler.set(p.tiltX, p.yaw, p.tiltZ, 'YXZ');
                  dummy.quaternion.setFromEuler(euler);
                  dummy.scale.setScalar(p.scale);
                  dummy.updateMatrix();

                  tempMatrix.multiplyMatrices(dummy.matrix, prim.localMatrix);
                  inst.setMatrixAt(idx, tempMatrix);
                }

                inst.instanceMatrix.needsUpdate = true;
                inst.computeBoundingSphere();
                chunkGroup.group.add(inst);
                chunkGroup.meshes.push(inst);
              }
            }
          } catch (err) {
            const msg =
              err instanceof Error ? err.message : 'Failed to load asset';
            console.error(
              `[VegetationSystem] Failed loading ${entry.fileName}:`,
              err,
            );
            this.failedAssets.push(`${entry.fileName}: ${msg}`);
          } finally {
            this.activeAssets.delete(entry.fileName);
            loadedCount += 1;
          }
        }),
      );

      onProgress({
        stage:
          loadedCount < totalCount
            ? `Streaming ecosystem assets (${loadedCount}/${totalCount})...`
            : 'World ready',
        percent: Math.round(15 + (loadedCount / totalCount) * 85),
        loadedAssets: loadedCount,
        totalAssets: totalCount,
        instanceCount: totalInstances,
        missingAssets: this.catalog.missingExpected,
        failedAssets: [...this.failedAssets],
        currentAsset:
          loadedCount < totalCount ? this.getCurrentLoadingAssets()[0] ?? null : null,
      });

      await new Promise((r) => window.setTimeout(r, 8));
    }
  }

  public updateLod(playerX: number, playerZ: number): void {
    const macroMaxSq = this.quality.treeDrawDistance ** 2;
    const detailMaxSq = this.quality.detailDrawDistance ** 2;
    const halfChunkDiag =
      (WORLD_SIZE_METERS / this.quality.chunkGridCount) * 0.72;

    for (let i = 0; i < this.chunks.length; i++) {
      const ch = this.chunks[i];
      const dx = ch.centerX - playerX;
      const dz = ch.centerZ - playerZ;
      const dist = Math.max(0, Math.sqrt(dx * dx + dz * dz) - halfChunkDiag);
      const maxSq = ch.tier === 'macro' ? macroMaxSq : detailMaxSq;
      ch.group.visible = dist * dist <= maxSq;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.activeAssets.clear();
    this.colliderGrid.clear();
    try {
      for (const ch of this.chunks) {
        for (const mesh of ch.meshes) {
          mesh.dispose();
          ch.group.remove(mesh);
        }
        this.root.remove(ch.group);
      }
      this.chunks.length = 0;
    } finally {
      releaseCacheOwner(this.ownerId);
    }
  }
}
