import * as THREE from 'three';
import type { ColliderGrid } from './colliderGrid';
import { sampleWaterways, sampleWorldTerrain } from './heightfield';
import { createRng, ValueNoise2D } from './noise';
import type { WorldRegionMap } from './regions';
import type { TerrainCollider } from './terrain';
import type { QualityProfile, WorldConfig } from './types';
import {
  CENTRAL_LAKE_LEVEL_Y,
  OCEAN_LEVEL_Y,
  REDWOOD_TERRACE_SPEC,
  STONE_BRIDGES,
  WORLD_HALF_METERS,
} from './worldBlueprint';

export interface GrassPlacementEval {
  eligible: boolean;
  density: number;
  scale: number;
  tintColor: THREE.Color;
  groundY: number;
  isWetland: boolean;
}

export interface GrassStats {
  cellCount: number;
  lod0Instances: number;
  lod1Instances: number;
  visibleLod0Cells: number;
  visibleLod1Cells: number;
}

interface CachedGrassSlot {
  valid: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  tiltX: number;
  tiltZ: number;
  r: number;
  g: number;
  b: number;
}

/**
 * Deterministic integer-grid hash -> [0, 1). Zero heap allocations and locked
 * strictly to integer world lattice coordinates so grass never swims or pops.
 */
export function hashGrassLattice(
  ix: number,
  iz: number,
  seed: number,
  salt: number,
): number {
  let h =
    Math.imul(ix, 374761393) ^
    Math.imul(iz, 668265263) ^
    Math.imul(seed + salt, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/**
 * Builds a procedural 3D grass clump BufferGeometry containing multiple curved,
 * multi-segment tapered blades arranged at irregular radial offsets and yaw angles.
 * Never emits flat green triangles: every blade has 3D curvature, V-folded normal beveling,
 * root-to-tip UV height, and root-to-tip vertex ambient-occlusion gradient.
 */
export function buildGrassClumpGeometry(lod: 'high' | 'low'): THREE.BufferGeometry {
  const bladeCount = lod === 'high' ? 8 : 4;
  const segsPerBlade = lod === 'high' ? 3 : 2;
  const rowsPerBlade = segsPerBlade + 1;

  const vertsPerBlade = rowsPerBlade * 2;
  const trisPerBlade = segsPerBlade * 2;
  const totalVerts = bladeCount * vertsPerBlade;
  const totalIndices = bladeCount * trisPerBlade * 3;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint16Array(totalIndices);

  const rng = createRng(lod === 'high' ? 8421 : 5193);

  let vCursor = 0;
  let iCursor = 0;

  for (let b = 0; b < bladeCount; b++) {
    const baseAngle = (b / bladeCount) * Math.PI * 2 + (rng() - 0.5) * 0.65;
    const radialOffset = b === 0 ? 0.04 : 0.11 + rng() * 0.28;
    const rootX = Math.cos(baseAngle) * radialOffset;
    const rootZ = Math.sin(baseAngle) * radialOffset;

    const bladeYaw = baseAngle + (rng() - 0.5) * 0.95;
    const bladeHeight = (lod === 'high' ? 0.48 : 0.56) + rng() * 0.48;
    const baseWidth = (lod === 'high' ? 0.056 : 0.076) + rng() * 0.032;
    const bendOut = 0.16 + rng() * 0.30;
    const twist = (rng() - 0.5) * 0.36;

    const dirX = Math.cos(bladeYaw);
    const dirZ = Math.sin(bladeYaw);
    const perpX = -dirZ;
    const perpZ = dirX;

    const bladeStartVert = vCursor;

    for (let r = 0; r < rowsPerBlade; r++) {
      const t = r / segsPerBlade; // 0 at root -> 1 at tip
      const widthScale = Math.pow(1 - t, 0.85);
      const halfW = baseWidth * (0.10 + 0.90 * widthScale);

      // Parabolic outward arch with natural slight droop at the very tip
      const archDist = bendOut * t * t;
      const arcY = bladeHeight * (t - 0.14 * t * t * t);

      const cx = rootX + dirX * archDist;
      const cz = rootZ + dirZ * archDist;

      // Subtle mid-blade twist
      const tw = twist * t;
      const cosT = Math.cos(tw);
      const sinT = Math.sin(tw);
      const wx = perpX * cosT + dirX * sinT;
      const wz = perpZ * cosT + dirZ * sinT;

      // Root-to-tip ambient occlusion + warm sunlit tip gradient (linear space)
      const ao = 0.32 + 0.74 * Math.pow(t, 0.78);
      const tipWarm = 0.92 + 0.16 * t;

      for (let side = 0; side < 2; side++) {
        const s = side === 0 ? -1 : 1;
        const vx = cx + wx * halfW * s;
        const vz = cz + wz * halfW * s;

        positions[vCursor * 3] = vx;
        positions[vCursor * 3 + 1] = arcY;
        positions[vCursor * 3 + 2] = vz;

        // V-shaped split normal across blade width + upward bias for soft foliage shading
        const nx = dirX * 0.38 + wx * s * 0.42;
        const ny = 0.82 - t * 0.28;
        const nz = dirZ * 0.38 + wz * s * 0.42;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        normals[vCursor * 3] = nx / nLen;
        normals[vCursor * 3 + 1] = ny / nLen;
        normals[vCursor * 3 + 2] = nz / nLen;

        uvs[vCursor * 2] = side;
        uvs[vCursor * 2 + 1] = t;

        colors[vCursor * 3] = ao * tipWarm;
        colors[vCursor * 3 + 1] = ao * (0.98 + 0.08 * t);
        colors[vCursor * 3 + 2] = ao * 0.88;

        vCursor++;
      }
    }

    for (let s = 0; s < segsPerBlade; s++) {
      const r0 = bladeStartVert + s * 2;
      const r1 = r0 + 2;
      indices[iCursor++] = r0;
      indices[iCursor++] = r0 + 1;
      indices[iCursor++] = r1;
      indices[iCursor++] = r0 + 1;
      indices[iCursor++] = r1 + 1;
      indices[iCursor++] = r1;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export interface GrassMaterialUniforms {
  uTime: { value: number };
  uWindStrength: { value: number };
  uPlayerPos: { value: THREE.Vector3 };
}

/**
 * Creates an instanced PBR grass material with vertex-shader rolling wind sway,
 * blade arc preservation, interactive player grass-parting, and backlit translucency.
 */
export function createProceduralGrassMaterial(
  _quality: QualityProfile,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.76,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const uniforms: GrassMaterialUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 1.0 },
    uPlayerPos: { value: new THREE.Vector3(140, 0, 1340) },
  };
  mat.userData.grassUniforms = uniforms;
  mat.customProgramCacheKey = () => 'procedural-grass-wind-v1';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWindStrength = uniforms.uWindStrength;
    shader.uniforms.uPlayerPos = uniforms.uPlayerPos;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;
uniform float uWindStrength;
uniform vec3 uPlayerPos;
varying float vGrassTip;
varying vec3 vGrassWorldPos;
`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float gTip = clamp(uv.y, 0.0, 1.0);
vGrassTip = gTip;

vec3 gInstOrigin = vec3(0.0);
#ifdef USE_INSTANCING
  gInstOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
#endif
vec4 gWorldApprox = modelMatrix * vec4(gInstOrigin + transformed, 1.0);
vGrassWorldPos = gWorldApprox.xyz;

float tipBend = gTip * gTip;
float gustPhase = gInstOrigin.x * 0.14 + gInstOrigin.z * 0.10 + uTime * 1.95;
float flutterPhase = gInstOrigin.x * 0.62 - gInstOrigin.z * 0.48 + uTime * 4.10;
float windX = (sin(gustPhase) * 0.15 + sin(flutterPhase) * 0.05) * uWindStrength;
float windZ = (cos(gustPhase * 0.85 + 0.7) * 0.11 + cos(flutterPhase * 1.1) * 0.04) * uWindStrength;

// Interactive player grass-parting within 1.55 m radius
vec2 toBlade = gInstOrigin.xz - uPlayerPos.xz;
float pDist = length(toBlade);
float pushMask = (1.0 - smoothstep(0.25, 1.55, pDist)) * smoothstep(2.4, 0.2, abs(gInstOrigin.y - uPlayerPos.y));
vec2 pushDir = pDist > 0.001 ? (toBlade / pDist) : vec2(1.0, 0.0);

transformed.x += (windX + pushDir.x * pushMask * 0.48) * tipBend;
transformed.z += (windZ + pushDir.y * pushMask * 0.48) * tipBend;
transformed.y -= (abs(windX) + abs(windZ) + pushMask * 0.35) * 0.22 * gTip;
`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying float vGrassTip;
varying vec3 vGrassWorldPos;
`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// Subsurface sun-warmed blade tip lift
diffuseColor.rgb *= mix(0.80, 1.16, vGrassTip);
`,
      )
      .replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float grassHeightFogScale = mix(0.34, 1.0, exp(-max(vGrassWorldPos.y - 35.0, 0.0) * 0.0028));
    float gFogD = fogDensity * grassHeightFogScale * vFogDepth;
    float fogFactor = 1.0 - exp( - gFogD * gFogD );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,
      );
  };

  return mat;
}

function isNearBridgeOrRuins(x: number, z: number): boolean {
  for (const br of STONE_BRIDGES) {
    const mx = (br.start.x + br.end.x) * 0.5;
    const mz = (br.start.z + br.end.z) * 0.5;
    if (Math.hypot(x - mx, z - mz) < 28) return true;
  }
  const ruins = REDWOOD_TERRACE_SPEC.ruinsCourtyard;
  if (Math.hypot(x - ruins.x, z - ruins.z) < ruins.padRadius * 0.94) {
    return true;
  }
  return false;
}

// Biome-aligned linear grass tint palette (varied greens, moss, coastal olive, sedge)
const GRASS_PALETTE_GRASSLAND = [
  new THREE.Color(0x5a8c32),
  new THREE.Color(0x6e9d3b),
  new THREE.Color(0x4a7b2b),
  new THREE.Color(0x82a745),
];
const GRASS_PALETTE_FOREST = [
  new THREE.Color(0x3b6c2b),
  new THREE.Color(0x4a7b34),
  new THREE.Color(0x2f5b25),
  new THREE.Color(0x5a8032),
];
const GRASS_PALETTE_WETLAND = [
  new THREE.Color(0x457031),
  new THREE.Color(0x5d8439),
  new THREE.Color(0x385e2a),
];
const GRASS_PALETTE_COASTAL = [
  new THREE.Color(0x66863e),
  new THREE.Color(0x7a9448),
  new THREE.Color(0x527535),
];
const GRASS_PALETTE_HIGHLAND = [
  new THREE.Color(0x55643a),
  new THREE.Color(0x646f42),
  new THREE.Color(0x465632),
];

/**
 * Evaluates whether a world (x, z) position should grow a procedural grass clump,
 * computing biome density, natural scale, and color tint without square patch artifacts.
 */
export function evaluateGrassSite(
  x: number,
  z: number,
  terrain: TerrainCollider,
  regions: WorldRegionMap,
  noiseA: ValueNoise2D,
  noiseB: ValueNoise2D,
  randRoll: number,
): GrassPlacementEval {
  const outColor = GRASS_PALETTE_GRASSLAND[0].clone();

  if (
    x < -WORLD_HALF_METERS + 30 ||
    x > WORLD_HALF_METERS - 30 ||
    z < -WORLD_HALF_METERS + 30 ||
    z > WORLD_HALF_METERS - 30
  ) {
    return { eligible: false, density: 0, scale: 1, tintColor: outColor, groundY: 0, isWetland: false };
  }

  const ts = sampleWorldTerrain(x, z);

  // Exclude water, underwater lake/ocean, snow, extreme peaks, and lower tide beaches
  if (
    ts.waterSurfaceY !== null ||
    ts.height <= OCEAN_LEVEL_Y + 0.95 ||
    ts.snowFactor > 0.12 ||
    ts.height > 440 ||
    ts.beachFactor > 0.58 ||
    (ts.lakeFactor > 0.25 && ts.height < CENTRAL_LAKE_LEVEL_Y + 0.36)
  ) {
    return { eligible: false, density: 0, scale: 1, tintColor: outColor, groundY: ts.height, isWetland: false };
  }

  // Exclude steep cliff faces
  const slope = terrain.getSlopeAt(x, z);
  if (slope > 0.24) {
    return { eligible: false, density: 0, scale: 1, tintColor: outColor, groundY: ts.height, isWetland: false };
  }

  // Exclude waterway interiors, bridges, temple courtyard, and immediate spawn stand pad
  const ww = sampleWaterways(x, z);
  if (ww.distance < ww.halfWidth + 0.85 || isNearBridgeOrRuins(x, z)) {
    return { eligible: false, density: 0, scale: 1, tintColor: outColor, groundY: ts.height, isWetland: false };
  }
  if (Math.hypot(x - 140, z - 1340) < 2.8) {
    return { eligible: false, density: 0, scale: 1, tintColor: outColor, groundY: ts.height, isWetland: false };
  }

  const reg = regions.sample(x, z, ts);
  if (reg.pathDistance < 3.6) {
    return { eligible: false, density: 0, scale: 1, tintColor: outColor, groundY: ts.height, isWetland: false };
  }

  const w = reg.weights;
  const riverbankBoost =
    ww.distance < ww.halfWidth + 14 && ts.height > ww.waterY + 0.32
      ? (1 - (ww.distance - ww.halfWidth) / 14) * 0.56
      : 0;
  const lakeshoreBoost =
    ts.lakeFactor > 0.02 && ts.height > CENTRAL_LAKE_LEVEL_Y + 0.32
      ? 0.48
      : 0;

  let baseDensity =
    w['southern-grasslands'] * 0.96 +
    w['central-lake'] * 0.84 +
    w['southern-wetlands'] * 0.80 +
    w['eastern-forest'] * 0.58 +
    w['western-jungle'] * 0.56 +
    w['redwood-forest'] * 0.46 +
    w['coastal-region'] * 0.58 +
    w['northern-highlands'] * 0.20;

  baseDensity = Math.min(1, baseDensity + riverbankBoost + lakeshoreBoost);

  // Fade gently near beaches, snowlines, trails, and cliff thresholds
  const beachFade = 1 - Math.max(0, (ts.beachFactor - 0.22) / 0.36);
  const slopeFade = 1 - Math.max(0, (slope - 0.14) / 0.10);
  const snowFade = 1 - Math.min(1, ts.snowFactor / 0.12);
  const pathEdgeFade = Math.min(1, Math.max(0, (reg.pathDistance - 3.6) / 2.2));
  baseDensity *=
    Math.max(0, Math.min(1, beachFade)) *
    Math.max(0, Math.min(1, slopeFade)) *
    snowFade *
    (0.30 + 0.70 * pathEdgeFade);

  // Organic non-square multi-octave clumping (keeps bare soil pockets in forests/grasslands)
  const macroPatch = (noiseA.fbm(x * 0.018 + 3.1, z * 0.018 - 5.4, 3) + 1) * 0.5;
  const microPatch = (noiseB.fbm(x * 0.075 - 2.3, z * 0.075 + 4.8, 2) + 1) * 0.5;
  const organicFactor = macroPatch * 0.56 + microPatch * 0.44;

  // Forest floors retain more exposed humus pockets; meadows sweep smoothly
  const threshold =
    w['redwood-forest'] > 0.35 || w['eastern-forest'] > 0.45 ? 0.30 : 0.15;
  const effectiveProb =
    baseDensity * Math.max(0, (organicFactor - threshold) / (1 - threshold));

  if (effectiveProb <= 0.04) {
    return { eligible: false, density: effectiveProb, scale: 1, tintColor: outColor, groundY: ts.height, isWetland: false };
  }

  const isWetland =
    riverbankBoost > 0.15 ||
    lakeshoreBoost > 0.15 ||
    w['southern-wetlands'] > 0.38;

  let palette = GRASS_PALETTE_GRASSLAND;
  if (isWetland) palette = GRASS_PALETTE_WETLAND;
  else if (w['northern-highlands'] > 0.42) palette = GRASS_PALETTE_HIGHLAND;
  else if (w['coastal-region'] > 0.48) palette = GRASS_PALETTE_COASTAL;
  else if (
    w['redwood-forest'] + w['eastern-forest'] + w['western-jungle'] >
    0.48
  ) {
    palette = GRASS_PALETTE_FOREST;
  }

  const pIdx = Math.min(palette.length - 1, Math.floor(randRoll * palette.length));
  outColor.copy(palette[pIdx]);
  // Subtle organic brightness/warmth variation per clump
  const shadeVar = 0.84 + microPatch * 0.34;
  outColor.multiplyScalar(shadeVar);

  const scaleBase = isWetland
    ? 1.05 + macroPatch * 0.52
    : w['northern-highlands'] > 0.42
      ? 0.72 + microPatch * 0.34
      : 0.86 + organicFactor * 0.56;

  return {
    eligible: true,
    density: effectiveProb,
    scale: scaleBase,
    tintColor: outColor,
    groundY: ts.height,
    isWetland,
  };
}

const LOD0_STEP = 1.28;
const LOD0_HALF_CELLS = 31; // ±39.68 m (~80 m x 80 m high-detail grass ring)
const LOD0_MAX_RADIUS = 39.5;
const LOD0_MAX_INSTANCES = (LOD0_HALF_CELLS * 2 + 1) ** 2; // 3,969

const LOD1_STEP = 3.2;
const LOD1_HALF_CELLS = 31; // ±99.2 m mid-range outer grass ring
const LOD1_MAX_RADIUS = 99.0;
const LOD1_MAX_INSTANCES = (LOD1_HALF_CELLS * 2 + 1) ** 2; // 3,969

const CACHE_CAP = 14000;

function encodeLatticeKey(ix: number, iz: number): number {
  return (ix + 8192) * 16384 + (iz + 8192);
}

/**
 * World-grid-locked sliding-ring InstancedMesh procedural 3D grass ecosystem.
 * Initializes synchronously in milliseconds with 2 fixed draw calls, zero swimming/popping
 * across movement, 2 geometry LOD tiers, vertex wind sway, and interactive player parting.
 */
export class ProceduralGrassSystem {
  public readonly root = new THREE.Group();

  private readonly config: WorldConfig;
  private readonly quality: QualityProfile;
  private readonly highGeo: THREE.BufferGeometry;
  private readonly lowGeo: THREE.BufferGeometry;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly lod0Mesh: THREE.InstancedMesh;
  private readonly lod1Mesh: THREE.InstancedMesh;

  private readonly noiseA: ValueNoise2D;
  private readonly noiseB: ValueNoise2D;

  private terrain: TerrainCollider | null = null;
  private regions: WorldRegionMap | null = null;
  private colliderGrid: ColliderGrid | null = null;

  private readonly lod0Cache = new Map<number, CachedGrassSlot>();
  private readonly lod1Cache = new Map<number, CachedGrassSlot>();
  private readonly nearbyObs: Array<{ x: number; z: number; radius: number }> = [];
  private readonly dummy = new THREE.Object3D();
  private readonly euler = new THREE.Euler();
  private readonly colorTmp = new THREE.Color();

  private prevCenterIx0 = Number.NaN;
  private prevCenterIz0 = Number.NaN;
  private prevCenterIx1 = Number.NaN;
  private prevCenterIz1 = Number.NaN;
  private lastColliderSize = -1;
  private disposed = false;

  constructor(config: WorldConfig, quality: QualityProfile) {
    this.root.name = 'ProceduralGrassEcosystem';
    this.config = config;
    this.quality = quality;
    this.noiseA = new ValueNoise2D(config.seed + 617);
    this.noiseB = new ValueNoise2D(config.seed + 971);

    this.highGeo = buildGrassClumpGeometry('high');
    this.lowGeo = buildGrassClumpGeometry('low');
    this.material = createProceduralGrassMaterial(quality);

    const makeRingMesh = (
      geo: THREE.BufferGeometry,
      maxInstances: number,
      name: string,
    ): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(geo, this.material, maxInstances);
      mesh.name = name;
      mesh.castShadow = false;
      mesh.receiveShadow = quality.shadowsEnabled;
      mesh.frustumCulled = false;
      mesh.instanceColor = new THREE.InstancedBufferAttribute(
        new Float32Array(maxInstances * 3),
        3,
      );
      mesh.count = 0;
      mesh.visible = false;
      this.root.add(mesh);
      return mesh;
    };

    this.lod0Mesh = makeRingMesh(
      this.highGeo,
      LOD0_MAX_INSTANCES,
      'GrassSlidingRingLOD0',
    );
    this.lod1Mesh = makeRingMesh(
      this.lowGeo,
      LOD1_MAX_INSTANCES,
      'GrassSlidingRingLOD1',
    );
  }

  public getStats(): GrassStats {
    const c0 = this.lod0Mesh.visible ? this.lod0Mesh.count : 0;
    const c1 = this.lod1Mesh.visible ? this.lod1Mesh.count : 0;
    return {
      cellCount: 2,
      lod0Instances: c0,
      lod1Instances: c1,
      visibleLod0Cells: c0 > 0 ? 1 : 0,
      visibleLod1Cells: c1 > 0 ? 1 : 0,
    };
  }

  public async populate(
    terrain: TerrainCollider,
    regions: WorldRegionMap,
    colliderGrid: ColliderGrid,
    initialPos?: THREE.Vector3,
  ): Promise<void> {
    if (this.disposed) return;
    this.terrain = terrain;
    this.regions = regions;
    this.colliderGrid = colliderGrid;
    this.lastColliderSize = colliderGrid.size;
    this.lod0Cache.clear();
    this.lod1Cache.clear();
    this.prevCenterIx0 = Number.NaN;
    this.prevCenterIx1 = Number.NaN;

    const origin = initialPos ?? new THREE.Vector3(140, 0, 1340);
    this.update(0, origin, colliderGrid);
  }

  private evaluateSlot(
    ix: number,
    iz: number,
    step: number,
    isLod1: boolean,
    densityMult: number,
  ): CachedGrassSlot {
    const terrain = this.terrain!;
    const regions = this.regions!;
    const seed = this.config.seed;

    const hX = hashGrassLattice(ix, iz, seed, isLod1 ? 101 : 11);
    const hZ = hashGrassLattice(ix, iz, seed, isLod1 ? 103 : 23);
    const hRoll = hashGrassLattice(ix, iz, seed, isLod1 ? 107 : 37);
    const hKeep = hashGrassLattice(ix, iz, seed, isLod1 ? 109 : 47);

    const wx = (ix + 0.5 + (hX - 0.5) * 0.84) * step;
    const wz = (iz + 0.5 + (hZ - 0.5) * 0.84) * step;

    const evalRes = evaluateGrassSite(
      wx,
      wz,
      terrain,
      regions,
      this.noiseA,
      this.noiseB,
      hRoll,
    );

    const spawnProb = Math.min(
      0.95,
      evalRes.density * (isLod1 ? 0.92 : 1.18) * Math.min(1.3, densityMult),
    );

    if (!evalRes.eligible || hKeep > spawnProb) {
      return {
        valid: false,
        x: wx,
        y: 0,
        z: wz,
        yaw: 0,
        scale: 1,
        tiltX: 0,
        tiltZ: 0,
        r: 1,
        g: 1,
        b: 1,
      };
    }

    if (this.colliderGrid && this.colliderGrid.size > 0) {
      const obs = this.colliderGrid.queryRadius(
        wx,
        wz,
        1.45,
        this.nearbyObs as never,
      );
      for (let k = 0; k < obs.length; k++) {
        const c = obs[k];
        if (Math.hypot(wx - c.x, wz - c.z) < c.radius * 0.85 + 0.28) {
          return {
            valid: false,
            x: wx,
            y: 0,
            z: wz,
            yaw: 0,
            scale: 1,
            tiltX: 0,
            tiltZ: 0,
            r: 1,
            g: 1,
            b: 1,
          };
        }
      }
    }

    const hYaw = hashGrassLattice(ix, iz, seed, isLod1 ? 113 : 59);
    const hScale = hashGrassLattice(ix, iz, seed, isLod1 ? 127 : 67);
    const hTiltA = hashGrassLattice(ix, iz, seed, isLod1 ? 131 : 73);
    const hTiltB = hashGrassLattice(ix, iz, seed, isLod1 ? 137 : 89);

    const norm = terrain.getNormalAt(wx, wz);
    const scaleBoost = isLod1 ? 1.24 + hScale * 0.36 : 0.88 + hScale * 0.36;

    return {
      valid: true,
      x: wx,
      y: evalRes.groundY - 0.035,
      z: wz,
      yaw: hYaw * Math.PI * 2,
      scale: evalRes.scale * scaleBoost,
      tiltX: norm.z * 0.35 + (hTiltA - 0.5) * 0.14,
      tiltZ: -norm.x * 0.35 + (hTiltB - 0.5) * 0.14,
      r: evalRes.tintColor.r,
      g: evalRes.tintColor.g,
      b: evalRes.tintColor.b,
    };
  }

  private rebuildRing(
    mesh: THREE.InstancedMesh,
    cache: Map<number, CachedGrassSlot>,
    centerIx: number,
    centerIz: number,
    halfCells: number,
    step: number,
    minRadius: number,
    maxRadius: number,
    isLod1: boolean,
    playerPos: THREE.Vector3,
    densityMult: number,
  ): void {
    if (cache.size > CACHE_CAP) {
      cache.clear();
    }

    const minR2 = minRadius * minRadius;
    const maxR2 = maxRadius * maxRadius;
    let count = 0;

    for (let dz = -halfCells; dz <= halfCells; dz++) {
      const iz = centerIz + dz;
      for (let dx = -halfCells; dx <= halfCells; dx++) {
        const ix = centerIx + dx;
        const key = encodeLatticeKey(ix, iz);
        let slot = cache.get(key);
        if (!slot) {
          slot = this.evaluateSlot(ix, iz, step, isLod1, densityMult);
          cache.set(key, slot);
        }
        if (!slot.valid) continue;

        const rdx = slot.x - playerPos.x;
        const rdz = slot.z - playerPos.z;
        const distSq = rdx * rdx + rdz * rdz;
        if (distSq < minR2 || distSq > maxR2) continue;

        this.dummy.position.set(slot.x, slot.y, slot.z);
        this.euler.set(slot.tiltX, slot.yaw, slot.tiltZ, 'YXZ');
        this.dummy.quaternion.setFromEuler(this.euler);
        this.dummy.scale.setScalar(slot.scale);
        this.dummy.updateMatrix();

        mesh.setMatrixAt(count, this.dummy.matrix);
        this.colorTmp.setRGB(slot.r, slot.g, slot.b);
        mesh.setColorAt(count, this.colorTmp);
        count++;
      }
    }

    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  /**
   * Per-frame wind animation & world-locked sliding-ring updates.
   * Only rebuilds a ring when the player crosses a 1.28 m / 3.2 m lattice boundary
   * or when obstacle colliders finish streaming in.
   */
  public update(
    elapsedSec: number,
    playerPos: THREE.Vector3,
    colliderGrid?: ColliderGrid,
  ): void {
    if (this.disposed) return;

    const u = this.material.userData.grassUniforms as GrassMaterialUniforms | undefined;
    if (u) {
      u.uTime.value = elapsedSec;
      u.uPlayerPos.value.copy(playerPos);
    }

    if (!this.terrain || !this.regions) return;

    const densityMult = this.config.grassDensity * this.quality.densityScale;
    if (densityMult <= 0.02) {
      this.lod0Mesh.visible = false;
      this.lod1Mesh.visible = false;
      this.lod0Mesh.count = 0;
      this.lod1Mesh.count = 0;
      return;
    }

    if (colliderGrid) {
      this.colliderGrid = colliderGrid;
    }
    const curColliderSize = this.colliderGrid ? this.colliderGrid.size : 0;
    if (curColliderSize !== this.lastColliderSize) {
      this.lastColliderSize = curColliderSize;
      this.lod0Cache.clear();
      this.lod1Cache.clear();
      this.prevCenterIx0 = Number.NaN;
      this.prevCenterIx1 = Number.NaN;
    }

    const detailRatio = Math.min(
      1.0,
      Math.max(0.55, this.quality.detailDrawDistance / 135),
    );
    const lod0MaxR = LOD0_MAX_RADIUS * detailRatio;
    const lod1MaxR = LOD1_MAX_RADIUS * Math.min(1.0, detailRatio + 0.12);
    const lod1MinR = Math.max(22.0, lod0MaxR - 8.5);

    const cx0 = Math.floor(playerPos.x / LOD0_STEP);
    const cz0 = Math.floor(playerPos.z / LOD0_STEP);
    if (cx0 !== this.prevCenterIx0 || cz0 !== this.prevCenterIz0) {
      this.prevCenterIx0 = cx0;
      this.prevCenterIz0 = cz0;
      this.rebuildRing(
        this.lod0Mesh,
        this.lod0Cache,
        cx0,
        cz0,
        LOD0_HALF_CELLS,
        LOD0_STEP,
        0,
        lod0MaxR,
        false,
        playerPos,
        densityMult,
      );
    }

    const cx1 = Math.floor(playerPos.x / LOD1_STEP);
    const cz1 = Math.floor(playerPos.z / LOD1_STEP);
    if (cx1 !== this.prevCenterIx1 || cz1 !== this.prevCenterIz1) {
      this.prevCenterIx1 = cx1;
      this.prevCenterIz1 = cz1;
      this.rebuildRing(
        this.lod1Mesh,
        this.lod1Cache,
        cx1,
        cz1,
        LOD1_HALF_CELLS,
        LOD1_STEP,
        lod1MinR,
        lod1MaxR,
        true,
        playerPos,
        densityMult,
      );
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lod0Cache.clear();
    this.lod1Cache.clear();
    this.lod0Mesh.dispose();
    this.lod1Mesh.dispose();
    this.root.remove(this.lod0Mesh);
    this.root.remove(this.lod1Mesh);
    this.highGeo.dispose();
    this.lowGeo.dispose();
    this.material.dispose();
  }
}
