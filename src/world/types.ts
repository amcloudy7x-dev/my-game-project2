export type GraphicsQuality = 'low' | 'medium' | 'high';

export type RegionId =
  | 'northern-highlands'
  | 'western-jungle'
  | 'eastern-forest'
  | 'central-lake'
  | 'southern-grasslands'
  | 'redwood-forest'
  | 'southern-wetlands'
  | 'coastal-region';

export interface WorldConfig {
  worldSize: number;
  terrainHeight: number;
  treeDensity: number;
  grassDensity: number;
  flowerDensity: number;
  rockDensity: number;
  forestRegionSize: number;
  /** Decorative variation seed only — island geography is fixed and deterministic. */
  seed: number;
  graphicsQuality: GraphicsQuality;
  sunAzimuth: number;
  sunElevation: number;
}

export const DEFAULT_WORLD_CONFIG: WorldConfig = {
  worldSize: 4000,
  terrainHeight: 850,
  treeDensity: 1.0,
  grassDensity: 1.0,
  flowerDensity: 1.0,
  rockDensity: 1.0,
  forestRegionSize: 1.0,
  seed: 2026,
  graphicsQuality: 'medium',
  sunAzimuth: 38,
  sunElevation: 48,
};

export interface QualityProfile {
  /** Number of chunks per axis (16 => 16 x 16 = 256 chunks of 250 m each). */
  chunkGridCount: number;
  /** Segment counts for LOD0 (nearest), LOD1, LOD2, LOD3 (farthest). All divide 48 cleanly. */
  lodSegments: readonly [number, number, number, number];
  /** Distance thresholds (meters from player to chunk center) switching LOD0->1->2->3. */
  lodDistances: readonly [number, number, number];
  /** Maximum chunk geometry rebuilds allowed per animation frame. */
  maxChunkRebuildsPerFrame: number;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  maxPixelRatio: number;
  densityScale: number;
  treeDrawDistance: number;
  detailDrawDistance: number;
  fogDensity: number;
}

export const QUALITY_PROFILES: Record<GraphicsQuality, QualityProfile> = {
  low: {
    chunkGridCount: 16,
    lodSegments: [32, 16, 8, 8],
    lodDistances: [280, 620, 1180],
    maxChunkRebuildsPerFrame: 4,
    shadowsEnabled: false,
    shadowMapSize: 512,
    maxPixelRatio: 1,
    densityScale: 0.45,
    treeDrawDistance: 210,
    detailDrawDistance: 85,
    fogDensity: 0.00072,
  },
  medium: {
    chunkGridCount: 16,
    lodSegments: [48, 24, 12, 6],
    lodDistances: [380, 820, 1480],
    maxChunkRebuildsPerFrame: 6,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    maxPixelRatio: 1.5,
    densityScale: 0.85,
    treeDrawDistance: 340,
    detailDrawDistance: 135,
    fogDensity: 0.00056,
  },
  high: {
    chunkGridCount: 16,
    lodSegments: [64, 32, 16, 8],
    lodDistances: [460, 960, 1720],
    maxChunkRebuildsPerFrame: 8,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    maxPixelRatio: 2,
    densityScale: 1.2,
    treeDrawDistance: 440,
    detailDrawDistance: 175,
    fogDensity: 0.00044,
  },
};

export interface RegionSample {
  dominant: RegionId;
  label: string;
  weights: Record<RegionId, number>;
  // Backward-compatible summary channels for vegetation & legacy readers
  denseForest: number;
  openWoodland: number;
  grassland: number;
  rockyHighlands: number;
  clearing: number;
  pathFactor: number;
  pathDistance: number;
}

export interface ObstacleCollider {
  x: number;
  z: number;
  radius: number;
  height: number;
  minY: number;
}

export interface WorldLoadProgress {
  stage: string;
  percent: number;
  loadedAssets: number;
  totalAssets: number;
  instanceCount: number;
  missingAssets: string[];
  failedAssets: string[];
  currentAsset?: string | null;
  contextLost?: boolean;
  fatalError?: string | null;
}
