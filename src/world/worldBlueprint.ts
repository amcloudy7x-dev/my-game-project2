export const WORLD_SIZE_METERS = 4000;
export const WORLD_HALF_METERS = 2000;
export const OCEAN_LEVEL_Y = 0;
export const CENTRAL_LAKE_LEVEL_Y = 54;

export type BlueprintRegionId =
  | 'northern-highlands'
  | 'western-jungle'
  | 'eastern-forest'
  | 'central-lake'
  | 'southern-grasslands'
  | 'redwood-forest'
  | 'southern-wetlands'
  | 'coastal-region';

export interface Vec2 {
  x: number;
  z: number;
}

export interface MountainPeakSpec {
  id: string;
  name: string;
  x: number;
  z: number;
  elevation: number;
  summitRadius: number;
  hasSnowCap: boolean;
  snowLineY: number;
  rockTint: 'obsidian' | 'alpine' | 'granite';
}

export interface RidgeSpineNode {
  x: number;
  z: number;
  elevation: number;
  leftWidth: number;
  rightWidth: number;
}

export interface RidgeSpineSpec {
  id: string;
  nodes: RidgeSpineNode[];
  sharpness: number;
}

export interface MountainPassSpec {
  id: string;
  name: string;
  x: number;
  z: number;
  elevation: number;
  radius: number;
  azimuthRad: number;
}

export interface RavineSpec {
  id: string;
  name: string;
  points: Array<{ x: number; z: number; depth: number; halfWidth: number }>;
}

export interface OffshoreIslandSpec {
  id: string;
  name: string;
  x: number;
  z: number;
  radiusX: number;
  radiusZ: number;
  rotationRad: number;
  peakElevation: number;
  biomeBias: BlueprintRegionId;
}

export interface CoastalCoveSpec {
  id: string;
  name: string;
  center: Vec2;
  mouth: Vec2;
  radius: number;
  cliffHeight: number;
}

export interface WaterfallDropSpec {
  id: string;
  name: string;
  riverId: string;
  lip: Vec2;
  pool: Vec2;
  topY: number;
  bottomY: number;
  width: number;
  poolRadius: number;
  hasCaveBehind: boolean;
  caveAccessPoint?: Vec2;
}

export interface WaterwayNode {
  x: number;
  z: number;
  waterY: number;
  halfWidth: number;
  depth: number;
}

export interface WaterwaySpec {
  id: string;
  name: string;
  kind: 'tributary' | 'river' | 'distributary';
  nodes: WaterwayNode[];
}

export interface StoneBridgeSpec {
  id: string;
  name: string;
  start: Vec2;
  end: Vec2;
  deckY: number;
  width: number;
  clearanceHeight: number;
}

export interface LandmarkSpec {
  id: string;
  name: string;
  category:
    | 'spawn'
    | 'waterfall'
    | 'cave'
    | 'arch'
    | 'cove'
    | 'pass'
    | 'ravine'
    | 'island'
    | 'bridge'
    | 'ruins'
    | 'rock-formation';
  x: number;
  z: number;
  targetY: number;
  accessRadius: number;
  approachPoint?: Vec2;
  region: BlueprintRegionId;
  description: string;
}

/**
 * Irregular 20-vertex mainland boundary inside [-1720, +1660], leaving ample
 * ocean margin and room for the 3 separated offshore islands inside [-2000, +2000].
 * Clockwise winding in XZ (X east, Z south).
 */
export const MAINLAND_COASTLINE: readonly Vec2[] = [
  { x: 0, z: -1560 },
  { x: 520, z: -1480 },
  { x: 1120, z: -1340 },
  { x: 1480, z: -960 },
  { x: 1320, z: -690 },
  { x: 1520, z: -320 },
  { x: 1360, z: 70 },
  { x: 1540, z: 460 },
  { x: 1280, z: 1120 },
  { x: 780, z: 1420 },
  { x: 240, z: 1410 },
  { x: -180, z: 1510 },
  { x: -690, z: 1520 },
  { x: -1150, z: 1300 },
  { x: -1490, z: 860 },
  { x: -1380, z: 320 },
  { x: -1610, z: -150 },
  { x: -1440, z: -780 },
  { x: -980, z: -1340 },
  { x: -480, z: -1520 },
];

export const OFFSHORE_ISLANDS: readonly OffshoreIslandSpec[] = [
  {
    id: 'westfang-isle',
    name: 'Westfang Sea Stack Isle',
    x: -1810,
    z: 240,
    radiusX: 105,
    radiusZ: 120,
    rotationRad: 0.35,
    peakElevation: 38,
    biomeBias: 'northern-highlands',
  },
  {
    id: 'southwatch-isle',
    name: 'Southwatch Vista Isle',
    x: 460,
    z: 1760,
    radiusX: 145,
    radiusZ: 110,
    rotationRad: -0.22,
    peakElevation: 28,
    biomeBias: 'southern-grasslands',
  },
  {
    id: 'eastmist-isle',
    name: 'Eastmist Cove Isle',
    x: 1790,
    z: -460,
    radiusX: 110,
    radiusZ: 130,
    rotationRad: 0.42,
    peakElevation: 32,
    biomeBias: 'coastal-region',
  },
];

export const COASTAL_COVES: readonly CoastalCoveSpec[] = [
  {
    id: 'emerald-smugglers-cove',
    name: "Emerald Smuggler's Cove",
    center: { x: 1335, z: -745 },
    mouth: { x: 1465, z: -835 },
    radius: 135,
    cliffHeight: 36,
  },
  {
    id: 'southwind-lagoon-cove',
    name: 'Southwind Lagoon Cove',
    center: { x: -1390, z: 685 },
    mouth: { x: -1535, z: 755 },
    radius: 130,
    cliffHeight: 28,
  },
];

export const MOUNTAIN_PEAKS: readonly MountainPeakSpec[] = [
  {
    id: 'mount-obsidian',
    name: 'Mount Obsidian',
    x: -680,
    z: -1120,
    elevation: 850,
    summitRadius: 85,
    hasSnowCap: false,
    snowLineY: 999,
    rockTint: 'obsidian',
  },
  {
    id: 'frostfang-crest',
    name: 'Frostfang Crest',
    x: 160,
    z: -1210,
    elevation: 720,
    summitRadius: 80,
    hasSnowCap: true,
    snowLineY: 535,
    rockTint: 'alpine',
  },
  {
    id: 'eastwatch-ridge',
    name: 'Eastwatch Ridge',
    x: 980,
    z: -880,
    elevation: 620,
    summitRadius: 75,
    hasSnowCap: false,
    snowLineY: 999,
    rockTint: 'granite',
  },
];

/**
 * Connected asymmetrical mountain ridge spines (250–550 m connecting ridges,
 * 100–250 m foothills, broader gentle southern slopes vs steep north flanks).
 */
export const RIDGE_SPINES: readonly RidgeSpineSpec[] = [
  {
    id: 'obsidian-frostfang-spine',
    sharpness: 1.55,
    nodes: [
      { x: -1240, z: -740, elevation: 215, leftWidth: 260, rightWidth: 320 },
      { x: -990, z: -920, elevation: 425, leftWidth: 290, rightWidth: 390 },
      { x: -680, z: -1120, elevation: 850, leftWidth: 340, rightWidth: 520 },
      { x: -450, z: -1085, elevation: 525, leftWidth: 270, rightWidth: 420 },
      { x: -250, z: -1040, elevation: 315, leftWidth: 230, rightWidth: 340 },
      { x: -45, z: -1120, elevation: 490, leftWidth: 270, rightWidth: 400 },
      { x: 160, z: -1210, elevation: 720, leftWidth: 320, rightWidth: 490 },
    ],
  },
  {
    id: 'frostfang-eastwatch-spine',
    sharpness: 1.5,
    nodes: [
      { x: 160, z: -1210, elevation: 720, leftWidth: 320, rightWidth: 490 },
      { x: 395, z: -1105, elevation: 495, leftWidth: 265, rightWidth: 400 },
      { x: 590, z: -1020, elevation: 290, leftWidth: 230, rightWidth: 345 },
      { x: 785, z: -945, elevation: 455, leftWidth: 260, rightWidth: 380 },
      { x: 980, z: -880, elevation: 620, leftWidth: 280, rightWidth: 440 },
      { x: 1210, z: -990, elevation: 340, leftWidth: 220, rightWidth: 310 },
    ],
  },
  {
    id: 'obsidian-south-shoulder',
    sharpness: 1.35,
    nodes: [
      { x: -680, z: -1120, elevation: 850, leftWidth: 380, rightWidth: 410 },
      { x: -610, z: -860, elevation: 430, leftWidth: 320, rightWidth: 340 },
      { x: -560, z: -590, elevation: 235, leftWidth: 280, rightWidth: 270 },
      { x: -720, z: -360, elevation: 145, leftWidth: 260, rightWidth: 250 },
    ],
  },
  {
    id: 'central-divide-spur',
    sharpness: 1.4,
    nodes: [
      { x: -45, z: -1120, elevation: 490, leftWidth: 240, rightWidth: 260 },
      { x: -20, z: -840, elevation: 340, leftWidth: 220, rightWidth: 240 },
      { x: -45, z: -570, elevation: 195, leftWidth: 200, rightWidth: 210 },
    ],
  },
  {
    id: 'eastwatch-south-spur',
    sharpness: 1.4,
    nodes: [
      { x: 980, z: -880, elevation: 620, leftWidth: 280, rightWidth: 310 },
      { x: 1120, z: -640, elevation: 365, leftWidth: 250, rightWidth: 290 },
      { x: 1090, z: -430, elevation: 185, leftWidth: 230, rightWidth: 260 },
      { x: 1210, z: -260, elevation: 235, leftWidth: 210, rightWidth: 230 },
    ],
  },
];

export const MOUNTAIN_PASSES: readonly MountainPassSpec[] = [
  {
    id: 'obsidian-frostfang-pass',
    name: 'Obsidian–Frostfang Saddle Pass',
    x: -250,
    z: -1040,
    elevation: 315,
    radius: 95,
    azimuthRad: 0.25,
  },
  {
    id: 'frostfang-high-pass',
    name: 'Frostfang High Pass',
    x: 590,
    z: -1020,
    elevation: 290,
    radius: 95,
    azimuthRad: -0.35,
  },
  {
    id: 'eastwatch-escarpment-pass',
    name: 'Eastwatch Escarpment Pass',
    x: 1090,
    z: -430,
    elevation: 185,
    radius: 90,
    azimuthRad: 1.45,
  },
];

export const DEEP_RAVINES: readonly RavineSpec[] = [
  {
    id: 'frostfang-glacial-ravine',
    name: 'Frostfang Glacial Ravine',
    points: [
      { x: 215, z: -900, depth: 28, halfWidth: 42 },
      { x: 245, z: -740, depth: 56, halfWidth: 52 },
      { x: 225, z: -575, depth: 44, halfWidth: 48 },
    ],
  },
  {
    id: 'serpent-gorge-ravine',
    name: 'Serpent Gorge Ravine',
    points: [
      { x: -585, z: 24, depth: 46, halfWidth: 48 },
      { x: -710, z: -15, depth: 52, halfWidth: 54 },
      { x: -835, z: -55, depth: 36, halfWidth: 50 },
    ],
  },
];

export const WATERFALL_DROPS: readonly WaterfallDropSpec[] = [
  {
    id: 'obsidian-cascade-falls',
    name: 'Obsidian Cascade Falls',
    riverId: 'west-glacier-creek',
    lip: { x: -310, z: -590 },
    pool: { x: -285, z: -545 },
    topY: 148,
    bottomY: 92,
    width: 14,
    poolRadius: 28,
    hasCaveBehind: true,
    caveAccessPoint: { x: -248, z: -522 },
  },
  {
    id: 'serpent-gorge-falls',
    name: 'Serpent Gorge Falls',
    riverId: 'western-river',
    lip: { x: -560, z: 15 },
    pool: { x: -595, z: 30 },
    topY: 45,
    bottomY: 19,
    width: 16,
    poolRadius: 26,
    hasCaveBehind: false,
  },
  {
    id: 'frostfang-twin-veil',
    name: 'Frostfang Twin Veil Cascade',
    riverId: 'frostfang-brook',
    lip: { x: 215, z: -520 },
    pool: { x: 190, z: -475 },
    topY: 124,
    bottomY: 86,
    width: 11,
    poolRadius: 22,
    hasCaveBehind: false,
  },
  {
    id: 'redwood-terrace-cascade',
    name: 'Redwood Terrace Cascade',
    riverId: 'eastern-river',
    lip: { x: 590, z: -55 },
    pool: { x: 630, z: -35 },
    topY: 43,
    bottomY: 22,
    width: 14,
    poolRadius: 24,
    hasCaveBehind: false,
  },
];

export const WATERWAYS: readonly WaterwaySpec[] = [
  {
    id: 'west-glacier-creek',
    name: 'West Glacier Creek',
    kind: 'tributary',
    nodes: [
      { x: -450, z: -920, waterY: 240, halfWidth: 5.5, depth: 2.2 },
      { x: -380, z: -760, waterY: 178, halfWidth: 6.5, depth: 2.6 },
      { x: -310, z: -590, waterY: 148, halfWidth: 7.5, depth: 3.0 },
      { x: -285, z: -545, waterY: 92, halfWidth: 18.0, depth: 7.0 },
      { x: -240, z: -410, waterY: 72, halfWidth: 8.5, depth: 3.0 },
      { x: -185, z: -265, waterY: 54, halfWidth: 11.0, depth: 4.0 },
    ],
  },
  {
    id: 'frostfang-brook',
    name: 'Frostfang Brook',
    kind: 'tributary',
    nodes: [
      { x: 210, z: -930, waterY: 260, halfWidth: 5.0, depth: 2.2 },
      { x: 245, z: -720, waterY: 165, halfWidth: 6.5, depth: 2.8 },
      { x: 215, z: -520, waterY: 124, halfWidth: 7.0, depth: 2.8 },
      { x: 190, z: -475, waterY: 86, halfWidth: 14.0, depth: 5.5 },
      { x: 165, z: -350, waterY: 66, halfWidth: 8.5, depth: 3.0 },
      { x: 135, z: -245, waterY: 54, halfWidth: 11.0, depth: 4.0 },
    ],
  },
  {
    id: 'western-river',
    name: 'Serpent Gorge River',
    kind: 'river',
    nodes: [
      { x: -285, z: -70, waterY: 54, halfWidth: 13.0, depth: 4.5 },
      { x: -440, z: -25, waterY: 48, halfWidth: 12.0, depth: 4.2 },
      { x: -560, z: 15, waterY: 45, halfWidth: 12.0, depth: 4.2 },
      { x: -595, z: 30, waterY: 19, halfWidth: 20.0, depth: 7.5 },
      { x: -780, z: -35, waterY: 14.5, halfWidth: 13.0, depth: 4.8 },
      { x: -840, z: -55, waterY: 13.0, halfWidth: 14.0, depth: 4.5 },
      { x: -1120, z: 95, waterY: 7.5, halfWidth: 17.0, depth: 4.5 },
      { x: -1390, z: -20, waterY: 2.8, halfWidth: 22.0, depth: 5.0 },
      { x: -1620, z: -145, waterY: 0.0, halfWidth: 32.0, depth: 6.5 },
    ],
  },
  {
    id: 'eastern-river',
    name: 'Redwood Run',
    kind: 'river',
    nodes: [
      { x: 235, z: -95, waterY: 54, halfWidth: 12.5, depth: 4.5 },
      { x: 420, z: -110, waterY: 47, halfWidth: 12.0, depth: 4.0 },
      { x: 590, z: -55, waterY: 43, halfWidth: 11.5, depth: 4.0 },
      { x: 630, z: -35, waterY: 22, halfWidth: 18.0, depth: 6.5 },
      { x: 860, z: 55, waterY: 14, halfWidth: 14.0, depth: 4.4 },
      { x: 1120, z: 40, waterY: 6.0, halfWidth: 18.0, depth: 4.5 },
      { x: 1290, z: 65, waterY: 1.8, halfWidth: 22.0, depth: 5.0 },
      { x: 1400, z: 75, waterY: 0.0, halfWidth: 28.0, depth: 6.0 },
    ],
  },
  {
    id: 'southern-spillway-river',
    name: 'Marshflow Channel',
    kind: 'river',
    nodes: [
      { x: -90, z: 135, waterY: 54, halfWidth: 11.0, depth: 4.0 },
      { x: -170, z: 295, waterY: 31, halfWidth: 10.0, depth: 3.6 },
      { x: -255, z: 460, waterY: 18, halfWidth: 10.0, depth: 3.6 },
      { x: -340, z: 610, waterY: 8.5, halfWidth: 11.5, depth: 3.6 },
      { x: -480, z: 780, waterY: 4.2, halfWidth: 13.0, depth: 3.5 },
      { x: -640, z: 940, waterY: 2.4, halfWidth: 15.0, depth: 3.5 },
      { x: -880, z: 1130, waterY: 1.0, halfWidth: 19.0, depth: 4.0 },
      { x: -1140, z: 1310, waterY: 0.0, halfWidth: 26.0, depth: 5.0 },
    ],
  },
  {
    id: 'southern-delta-branch',
    name: 'Wetlands Delta Distributary',
    kind: 'distributary',
    nodes: [
      { x: -480, z: 780, waterY: 4.2, halfWidth: 9.5, depth: 3.0 },
      { x: -510, z: 1040, waterY: 1.9, halfWidth: 12.0, depth: 3.2 },
      { x: -660, z: 1360, waterY: 0.7, halfWidth: 16.0, depth: 3.6 },
      { x: -730, z: 1535, waterY: 0.0, halfWidth: 22.0, depth: 4.5 },
    ],
  },
];

export const STONE_BRIDGES: readonly StoneBridgeSpec[] = [
  {
    id: 'serpent-gorge-bridge',
    name: 'Serpent Gorge Natural Stone Bridge',
    start: { x: -796, z: -64 },
    end: { x: -764, z: -6 },
    deckY: 22,
    width: 7.5,
    clearanceHeight: 7.5,
  },
  {
    id: 'redwood-run-bridge',
    name: 'Redwood Run Arch Bridge',
    start: { x: 856, z: 24 },
    end: { x: 864, z: 86 },
    deckY: 18.5,
    width: 7.5,
    clearanceHeight: 4.5,
  },
];

export const WORLD_LANDMARKS: readonly LandmarkSpec[] = [
  {
    id: 'starter-beach',
    name: 'Southern Starter Beach',
    category: 'spawn',
    x: 140,
    z: 1340,
    targetY: 5.5,
    accessRadius: 48,
    region: 'coastal-region',
    description: 'Sunlit southern sandy bay facing Mount Obsidian, Frostfang Crest, and Eastwatch Ridge.',
  },
  {
    id: 'obsidian-cascade-falls',
    name: 'Obsidian Cascade Falls',
    category: 'waterfall',
    x: -298,
    z: -568,
    targetY: 92,
    accessRadius: 42,
    approachPoint: { x: -248, z: -522 },
    region: 'northern-highlands',
    description: '56 m alpine waterfall dropping down into a deep glacial plunge pool.',
  },
  {
    id: 'serpent-gorge-falls',
    name: 'Serpent Gorge Falls',
    category: 'waterfall',
    x: -578,
    z: 22,
    targetY: 19,
    accessRadius: 38,
    approachPoint: { x: -625, z: 62 },
    region: 'western-jungle',
    description: '26 m jungle gorge waterfall feeding the Serpent Gorge canyon.',
  },
  {
    id: 'obsidian-grotto-cave',
    name: 'Obsidian Cascade Grotto',
    category: 'cave',
    x: -285,
    z: -545,
    targetY: 92,
    accessRadius: 24,
    approachPoint: { x: -248, z: -522 },
    region: 'northern-highlands',
    description: 'Accessible recessed cavern alcove tucked behind Obsidian Cascade Falls.',
  },
  {
    id: 'sunspire-stone-arch',
    name: 'Sunspire Coastal Stone Arch',
    category: 'arch',
    x: 1390,
    z: 430,
    targetY: 14,
    accessRadius: 36,
    approachPoint: { x: 1330, z: 435 },
    region: 'coastal-region',
    description: 'Monumental natural stone archway bridging a rocky southeast tidal cove.',
  },
  {
    id: 'emerald-smugglers-cove',
    name: "Emerald Smuggler's Cove",
    category: 'cove',
    x: 1335,
    z: -745,
    targetY: 1.5,
    accessRadius: 65,
    approachPoint: { x: 1235, z: -690 },
    region: 'coastal-region',
    description: 'Hidden northeast lagoon cove ring-fenced by rocky headlands.',
  },
  {
    id: 'southwind-lagoon-cove',
    name: 'Southwind Lagoon Cove',
    category: 'cove',
    x: -1390,
    z: 685,
    targetY: 1.5,
    accessRadius: 65,
    approachPoint: { x: -1275, z: 640 },
    region: 'coastal-region',
    description: 'Sheltered southwest jungle cove tucked behind coastal cliff arms.',
  },
  {
    id: 'obsidian-frostfang-pass',
    name: 'Obsidian–Frostfang Saddle Pass',
    category: 'pass',
    x: -250,
    z: -1040,
    targetY: 315,
    accessRadius: 55,
    region: 'northern-highlands',
    description: 'Traversable mountain saddle between Mount Obsidian and Frostfang Crest.',
  },
  {
    id: 'frostfang-high-pass',
    name: 'Frostfang High Pass',
    category: 'pass',
    x: 590,
    z: -1020,
    targetY: 290,
    accessRadius: 55,
    region: 'northern-highlands',
    description: 'High alpine ridge pass between Frostfang Crest and Eastwatch Ridge.',
  },
  {
    id: 'eastwatch-escarpment-pass',
    name: 'Eastwatch Escarpment Pass',
    category: 'pass',
    x: 1090,
    z: -430,
    targetY: 185,
    accessRadius: 55,
    region: 'northern-highlands',
    description: 'Winding trail descent linking the northeast highlands to the Eastern Forest.',
  },
  {
    id: 'frostfang-glacial-ravine',
    name: 'Frostfang Glacial Ravine',
    category: 'ravine',
    x: 245,
    z: -740,
    targetY: 165,
    accessRadius: 60,
    region: 'northern-highlands',
    description: 'Deep glacial gorge carved down Frostfang Crest’s southern flank.',
  },
  {
    id: 'serpent-gorge-ravine',
    name: 'Serpent Gorge Ravine',
    category: 'ravine',
    x: -710,
    z: -15,
    targetY: 16,
    accessRadius: 65,
    region: 'western-jungle',
    description: 'Deep jungle canyon carrying the Western River below Serpent Gorge Falls.',
  },
  {
    id: 'westfang-isle',
    name: 'Westfang Sea Stack Isle',
    category: 'island',
    x: -1810,
    z: 240,
    targetY: 38,
    accessRadius: 85,
    region: 'coastal-region',
    description: 'Offshore western sea-stack island separated by a deep coastal channel.',
  },
  {
    id: 'southwatch-isle',
    name: 'Southwatch Vista Isle',
    category: 'island',
    x: 460,
    z: 1760,
    targetY: 28,
    accessRadius: 95,
    region: 'coastal-region',
    description: 'Southern offshore island visible across the starter bay horizon.',
  },
  {
    id: 'eastmist-isle',
    name: 'Eastmist Cove Isle',
    category: 'island',
    x: 1790,
    z: -460,
    targetY: 32,
    accessRadius: 85,
    region: 'coastal-region',
    description: 'Eastern offshore rocky islet guarding the East Bay approaches.',
  },
  {
    id: 'serpent-gorge-bridge',
    name: 'Serpent Gorge Natural Stone Bridge',
    category: 'bridge',
    x: -780,
    z: -35,
    targetY: 22,
    accessRadius: 34,
    approachPoint: { x: -796, z: -64 },
    region: 'western-jungle',
    description: 'Walkable natural rock arch bridge spanning Serpent Gorge.',
  },
  {
    id: 'redwood-run-bridge',
    name: 'Redwood Run Arch Bridge',
    category: 'bridge',
    x: 860,
    z: 55,
    targetY: 18.5,
    accessRadius: 34,
    approachPoint: { x: 856, z: 24 },
    region: 'eastern-forest',
    description: 'Walkable stone crossing connecting Eastern Forest and Redwood foothills.',
  },
  {
    id: 'sunken-temple-courtyard',
    name: 'Sunken Temple Courtyard',
    category: 'ruins',
    x: 480,
    z: 460,
    targetY: 112,
    accessRadius: 48,
    approachPoint: { x: 430, z: 460 },
    region: 'redwood-forest',
    description: 'Terraced ancient stone courtyard integrated smoothly into the Redwood Terrace.',
  },
  {
    id: 'three-sisters-monoliths',
    name: 'Three Sisters Monoliths',
    category: 'rock-formation',
    x: -40,
    z: 820,
    targetY: 42,
    accessRadius: 35,
    region: 'southern-grasslands',
    description: 'Trio of weathered stone spires rising above the Southern Grasslands.',
  },
  {
    id: 'basalt-needle-crags',
    name: 'Basalt Needle Crags',
    category: 'rock-formation',
    x: -940,
    z: -960,
    targetY: 365,
    accessRadius: 40,
    region: 'northern-highlands',
    description: 'Dark volcanic rock pillars jutting along Mount Obsidian’s western shoulder.',
  },
  {
    id: 'twin-sea-pillars',
    name: 'Twin Sea Pillars',
    category: 'rock-formation',
    x: 340,
    z: -1580,
    targetY: 24,
    accessRadius: 40,
    region: 'coastal-region',
    description: 'Dramatic coastal sea stacks anchoring the northern cliff shoreline.',
  },
  {
    id: 'highland-cairn-tor',
    name: 'Highland Cairn Tor',
    category: 'rock-formation',
    x: 40,
    z: -740,
    targetY: 215,
    accessRadius: 35,
    region: 'northern-highlands',
    description: 'Granite tor formation overlooking the Central Rift Basin.',
  },
];

export const CENTRAL_LAKE_SPEC = {
  center: { x: -30, z: -90 },
  radiusX: 270,
  radiusZ: 215,
  surfaceY: CENTRAL_LAKE_LEVEL_Y,
  bedFloorY: 34,
};

export const REDWOOD_TERRACE_SPEC = {
  center: { x: 520, z: 420 },
  halfWidth: 265,
  halfDepth: 255,
  elevation: 112,
  ruinsCourtyard: {
    x: 480,
    z: 460,
    padRadius: 42,
    blendRadius: 85,
    elevation: 112,
  },
};
