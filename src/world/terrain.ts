import * as THREE from 'three';
import {
  sampleWorldTerrain,
  sampleWalkableHeight,
  sampleWorldHeight,
  type WorldTerrainSample,
} from './heightfield';
import { smoothstep } from './noise';
import type { WorldRegionMap } from './regions';
import {
  createProceduralTerrainMaterial,
  createProceduralTerrainTextures,
  type ProceduralTerrainTextures,
} from './terrainMaterial';
import type { QualityProfile, WorldConfig } from './types';
import {
  CENTRAL_LAKE_LEVEL_Y,
  MOUNTAIN_PEAKS,
  OCEAN_LEVEL_Y,
  OFFSHORE_ISLANDS,
  REDWOOD_TERRACE_SPEC,
  STONE_BRIDGES,
  WORLD_HALF_METERS,
  WORLD_SIZE_METERS,
} from './worldBlueprint';

export interface TerrainCollider {
  getHeightAt(x: number, z: number): number;
  getNormalAt(x: number, z: number, target?: THREE.Vector3): THREE.Vector3;
  getSlopeAt(x: number, z: number): number;
  getWorldHalfSize(): number;
}

export interface TerrainChunkRecord {
  cx: number;
  cz: number;
  key: string;
  centerX: number;
  centerZ: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  lod: number;
  minLodAllowed: number;
  segments: number;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
}

export interface TerrainChunkStats {
  totalChunks: number;
  gridCount: number;
  chunkSize: number;
  lodCounts: [number, number, number, number];
  totalVertices: number;
  totalTriangles: number;
  rebuildsPerformed: number;
}

function sampleAnalyticalNormal(
  x: number,
  z: number,
  eps: number,
  outNxNyNz: [number, number, number],
): void {
  const hL = sampleWorldHeight(x - eps, z);
  const hR = sampleWorldHeight(x + eps, z);
  const hD = sampleWorldHeight(x, z - eps);
  const hU = sampleWorldHeight(x, z + eps);
  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
  outNxNyNz[0] = nx * inv;
  outNxNyNz[1] = ny * inv;
  outNxNyNz[2] = nz * inv;
}

// Biome foliage/meadow tint colors (pixel-level rock, sand, snow, soil, and paths blend in GLSL)
const COL_GRASSLAND = new THREE.Color(0x456b2b);
const COL_EASTERN_WOODS = new THREE.Color(0x365b25);
const COL_JUNGLE = new THREE.Color(0x235229);
const COL_REDWOOD_FLOOR = new THREE.Color(0x3f3c22);
const COL_WETLAND = new THREE.Color(0x314a28);
const COL_LAKE_MEADOW = new THREE.Color(0x416b30);
const COL_BEACH_MEADOW = new THREE.Color(0x4e7232);
const COL_HIGHLAND_MOSS = new THREE.Color(0x3f4c34);
const COL_WORK = new THREE.Color();

function computeTerrainSurfaceAttributes(
  x: number,
  z: number,
  ts: WorldTerrainSample,
  regions: WorldRegionMap,
  outColor: THREE.Color,
  outMeta4: [number, number, number, number],
  outExtra3: [number, number, number],
): void {
  const reg = regions.sample(x, z, ts);
  const w = reg.weights;

  outColor.setRGB(
    COL_HIGHLAND_MOSS.r * w['northern-highlands'] +
      COL_JUNGLE.r * w['western-jungle'] +
      COL_EASTERN_WOODS.r * w['eastern-forest'] +
      COL_LAKE_MEADOW.r * w['central-lake'] +
      COL_GRASSLAND.r * w['southern-grasslands'] +
      COL_REDWOOD_FLOOR.r * w['redwood-forest'] +
      COL_WETLAND.r * w['southern-wetlands'] +
      COL_BEACH_MEADOW.r * w['coastal-region'],
    COL_HIGHLAND_MOSS.g * w['northern-highlands'] +
      COL_JUNGLE.g * w['western-jungle'] +
      COL_EASTERN_WOODS.g * w['eastern-forest'] +
      COL_LAKE_MEADOW.g * w['central-lake'] +
      COL_GRASSLAND.g * w['southern-grasslands'] +
      COL_REDWOOD_FLOOR.g * w['redwood-forest'] +
      COL_WETLAND.g * w['southern-wetlands'] +
      COL_BEACH_MEADOW.g * w['coastal-region'],
    COL_HIGHLAND_MOSS.b * w['northern-highlands'] +
      COL_JUNGLE.b * w['western-jungle'] +
      COL_EASTERN_WOODS.b * w['eastern-forest'] +
      COL_LAKE_MEADOW.b * w['central-lake'] +
      COL_GRASSLAND.b * w['southern-grasslands'] +
      COL_REDWOOD_FLOOR.b * w['redwood-forest'] +
      COL_WETLAND.b * w['southern-wetlands'] +
      COL_BEACH_MEADOW.b * w['coastal-region'],
  );

  // Dark moist forest humus & wetland floor intensity
  const soilMoisture = Math.min(
    1,
    w['redwood-forest'] * 0.88 +
      w['western-jungle'] * 0.62 +
      w['eastern-forest'] * 0.36 +
      ts.wetlandFactor * 0.68,
  );

  // Beach sand blend (expanded subtly right along ocean shoreline)
  const shoreSand =
    ts.beachFactor > 0.02 || ts.height < 2.2
      ? Math.max(ts.beachFactor, 1 - smoothstep(-1.5, 2.8, ts.height))
      : 0;

  outMeta4[0] = reg.pathFactor;
  outMeta4[1] = soilMoisture;
  outMeta4[2] = Math.min(1, shoreSand);
  outMeta4[3] = ts.snowFactor;

  // Ruins stone terrace pad vs river/lake wet shoreline darkening
  const ruins = REDWOOD_TERRACE_SPEC.ruinsCourtyard;
  const dRuins = Math.hypot(x - ruins.x, z - ruins.z);
  const ruinsPad =
    dRuins < ruins.blendRadius
      ? 1 - smoothstep(ruins.padRadius * 0.72, ruins.padRadius * 1.12, dRuins)
      : 0;

  const wetRiverLake = Math.min(
    1,
    Math.max(
      ts.lakeFactor * 0.85,
      ts.riverFactor * 0.95,
      ts.height < OCEAN_LEVEL_Y + 0.6 ? 0.75 : 0,
    ),
  );

  const waterDepth =
    ts.waterSurfaceY !== null
      ? Math.max(0, ts.waterSurfaceY - ts.height)
      : ts.height < OCEAN_LEVEL_Y
        ? OCEAN_LEVEL_Y - ts.height
        : 0;

  outExtra3[0] = ts.obsidianRockFactor;
  outExtra3[1] = ruinsPad > 0.02 ? ruinsPad : -wetRiverLake;
  outExtra3[2] = waterDepth;
}

/**
 * Builds an indexed BufferGeometry for one terrain chunk with boundary skirts
 * to seal cracks between adjacent chunks at different LOD resolutions.
 */
function buildChunkGeometry(
  minX: number,
  minZ: number,
  chunkSize: number,
  segments: number,
  regions: WorldRegionMap,
): THREE.BufferGeometry {
  const cols = segments + 1;
  const topVertCount = cols * cols;
  const skirtVertCount = cols * 4;
  const totalVerts = topVertCount + skirtVertCount;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);
  const meta4 = new Float32Array(totalVerts * 4);
  const extra3 = new Float32Array(totalVerts * 3);

  const step = chunkSize / segments;
  const normalEps = 2.0;
  const skirtDepth = Math.max(18, step * 0.85);
  const nTmp: [number, number, number] = [0, 1, 0];
  const mTmp: [number, number, number, number] = [0, 0, 0, 0];
  const eTmp: [number, number, number] = [0, 0, 0];

  // Top surface vertices
  for (let iz = 0; iz <= segments; iz++) {
    const wz = minZ + (iz / segments) * chunkSize;
    for (let ix = 0; ix <= segments; ix++) {
      const wx = minX + (ix / segments) * chunkSize;
      const idx = iz * cols + ix;
      const ts = sampleWorldTerrain(wx, wz);

      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = ts.height;
      positions[idx * 3 + 2] = wz;

      sampleAnalyticalNormal(wx, wz, normalEps, nTmp);
      normals[idx * 3] = nTmp[0];
      normals[idx * 3 + 1] = nTmp[1];
      normals[idx * 3 + 2] = nTmp[2];

      uvs[idx * 2] = wx * 0.045;
      uvs[idx * 2 + 1] = wz * 0.045;

      computeTerrainSurfaceAttributes(wx, wz, ts, regions, COL_WORK, mTmp, eTmp);
      colors[idx * 3] = COL_WORK.r;
      colors[idx * 3 + 1] = COL_WORK.g;
      colors[idx * 3 + 2] = COL_WORK.b;

      meta4[idx * 4] = mTmp[0];
      meta4[idx * 4 + 1] = mTmp[1];
      meta4[idx * 4 + 2] = mTmp[2];
      meta4[idx * 4 + 3] = mTmp[3];

      extra3[idx * 3] = eTmp[0];
      extra3[idx * 3 + 1] = eTmp[1];
      extra3[idx * 3 + 2] = eTmp[2];
    }
  }

  // Helper to copy a boundary top vertex straight down by skirtDepth
  let skirtCursor = topVertCount;
  const copySkirtVert = (src: number, dst: number) => {
    positions[dst * 3] = positions[src * 3];
    positions[dst * 3 + 1] = positions[src * 3 + 1] - skirtDepth;
    positions[dst * 3 + 2] = positions[src * 3 + 2];
    normals[dst * 3] = normals[src * 3];
    normals[dst * 3 + 1] = normals[src * 3 + 1];
    normals[dst * 3 + 2] = normals[src * 3 + 2];
    uvs[dst * 2] = uvs[src * 2];
    uvs[dst * 2 + 1] = uvs[src * 2 + 1];
    colors[dst * 3] = colors[src * 3] * 0.86;
    colors[dst * 3 + 1] = colors[src * 3 + 1] * 0.86;
    colors[dst * 3 + 2] = colors[src * 3 + 2] * 0.86;
    meta4[dst * 4] = meta4[src * 4];
    meta4[dst * 4 + 1] = meta4[src * 4 + 1];
    meta4[dst * 4 + 2] = meta4[src * 4 + 2];
    meta4[dst * 4 + 3] = meta4[src * 4 + 3];
    extra3[dst * 3] = extra3[src * 3];
    extra3[dst * 3 + 1] = extra3[src * 3 + 1];
    extra3[dst * 3 + 2] = extra3[src * 3 + 2];
  };

  const northSkirtStart = skirtCursor;
  for (let ix = 0; ix < cols; ix++) {
    copySkirtVert(ix, skirtCursor++);
  }

  const southSkirtStart = skirtCursor;
  for (let ix = 0; ix < cols; ix++) {
    copySkirtVert(segments * cols + ix, skirtCursor++);
  }

  const westSkirtStart = skirtCursor;
  for (let iz = 0; iz < cols; iz++) {
    copySkirtVert(iz * cols, skirtCursor++);
  }

  const eastSkirtStart = skirtCursor;
  for (let iz = 0; iz < cols; iz++) {
    copySkirtVert(iz * cols + segments, skirtCursor++);
  }

  // Indices: top grid + 4 outward-facing perimeter skirts
  const topTriCount = segments * segments * 2;
  const skirtTriCount = segments * 4 * 2;
  const indexArray =
    totalVerts > 65535
      ? new Uint32Array((topTriCount + skirtTriCount) * 3)
      : new Uint16Array((topTriCount + skirtTriCount) * 3);

  let p = 0;
  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = (iz + 1) * cols + ix;
      const d = c + 1;
      // CCW winding when viewed from +Y above
      indexArray[p++] = a;
      indexArray[p++] = c;
      indexArray[p++] = b;
      indexArray[p++] = b;
      indexArray[p++] = c;
      indexArray[p++] = d;
    }
  }

  // North skirt (outward normal -Z)
  for (let ix = 0; ix < segments; ix++) {
    const t0 = ix;
    const t1 = ix + 1;
    const b0 = northSkirtStart + ix;
    const b1 = northSkirtStart + ix + 1;
    indexArray[p++] = t0;
    indexArray[p++] = t1;
    indexArray[p++] = b0;
    indexArray[p++] = t1;
    indexArray[p++] = b1;
    indexArray[p++] = b0;
  }

  // South skirt (outward normal +Z)
  for (let ix = 0; ix < segments; ix++) {
    const t0 = segments * cols + ix;
    const t1 = t0 + 1;
    const b0 = southSkirtStart + ix;
    const b1 = southSkirtStart + ix + 1;
    indexArray[p++] = t0;
    indexArray[p++] = b0;
    indexArray[p++] = t1;
    indexArray[p++] = t1;
    indexArray[p++] = b0;
    indexArray[p++] = b1;
  }

  // West skirt (outward normal -X)
  for (let iz = 0; iz < segments; iz++) {
    const t0 = iz * cols;
    const t1 = (iz + 1) * cols;
    const b0 = westSkirtStart + iz;
    const b1 = westSkirtStart + iz + 1;
    indexArray[p++] = t0;
    indexArray[p++] = b0;
    indexArray[p++] = t1;
    indexArray[p++] = t1;
    indexArray[p++] = b0;
    indexArray[p++] = b1;
  }

  // East skirt (outward normal +X)
  for (let iz = 0; iz < segments; iz++) {
    const t0 = iz * cols + segments;
    const t1 = (iz + 1) * cols + segments;
    const b0 = eastSkirtStart + iz;
    const b1 = eastSkirtStart + iz + 1;
    indexArray[p++] = t0;
    indexArray[p++] = t1;
    indexArray[p++] = b0;
    indexArray[p++] = t1;
    indexArray[p++] = b1;
    indexArray[p++] = b0;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aTerrainMeta', new THREE.BufferAttribute(meta4, 4));
  geo.setAttribute('aTerrainExtra', new THREE.BufferAttribute(extra3, 3));
  geo.setIndex(new THREE.BufferAttribute(indexArray, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds walkable natural stone arch bridge geometry matching STONE_BRIDGES
 * and sampleWalkableHeight() so bridges connect shores smoothly over rivers.
 */
function buildStoneBridgeGeometry(
  start: { x: number; z: number },
  end: { x: number; z: number },
  deckY: number,
  width: number,
): THREE.BufferGeometry {
  const segs = 16;
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const len = Math.hypot(dx, dz) || 1;
  const nx = -dz / len;
  const nz = dx / len;
  const halfW = width * 0.5;

  // Cross-section around bridge deck (top-left, top-right, bottom-right, bottom-left)
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const cx = start.x + dx * t;
    const cz = start.z + dz * t;
    const archLift = Math.sin(t * Math.PI) * 2.2;
    const terrainEdgeY = sampleWorldHeight(cx, cz);
    const abutmentFade = smoothstep(0, 0.14, t) * smoothstep(1, 0.86, t);
    const topY = terrainEdgeY + (deckY + archLift - terrainEdgeY) * abutmentFade;
    // Deep arch thickness at ends, slimmer curved arch crown in middle
    const thickness = 1.6 + (1 - Math.sin(t * Math.PI)) * 5.2;
    const botY = topY - thickness;

    const lx = cx - nx * halfW;
    const lz = cz - nz * halfW;
    const rx = cx + nx * halfW;
    const rz = cz + nz * halfW;

    // 4 vertices per ring: 0=topLeft, 1=topRight, 2=botRight, 3=botLeft
    positions.push(lx, topY, lz, rx, topY, rz, rx, botY, rz, lx, botY, lz);
    const v = t * (len * 0.15);
    uvs.push(0, v, 1, v, 1, v + 0.5, 0, v + 0.5);
  }

  for (let i = 0; i < segs; i++) {
    const r0 = i * 4;
    const r1 = (i + 1) * 4;
    // Top face (0,1 -> 4,5)
    indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
    // Right side (1,2 -> 5,6)
    indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
    // Bottom arch (2,3 -> 6,7)
    indices.push(r0 + 2, r0 + 3, r1 + 2, r0 + 3, r1 + 3, r1 + 2);
    // Left side (3,0 -> 7,4)
    indices.push(r0 + 3, r0, r1 + 3, r0, r1, r1 + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export class TerrainSystem implements TerrainCollider {
  public readonly mesh = new THREE.Group();
  private readonly regions: WorldRegionMap;
  private readonly quality: QualityProfile;
  private readonly gridCount: number;
  private readonly chunkSize: number;
  private readonly worldSize: number;
  private readonly halfSize: number;

  private readonly material: THREE.MeshStandardMaterial;
  private readonly bridgeMaterial: THREE.MeshStandardMaterial;
  private readonly surfaceTextures: ProceduralTerrainTextures;
  private readonly chunks: TerrainChunkRecord[] = [];
  private readonly bridgeMeshes: THREE.Mesh[] = [];
  private readonly normalScratch = new THREE.Vector3();

  private rebuildsPerformed = 0;
  private disposed = false;

  constructor(
    _config: WorldConfig,
    quality: QualityProfile,
    regions: WorldRegionMap,
    maxAnisotropy: number,
    initialFocusX = 140,
    initialFocusZ = 1340,
  ) {
    this.mesh.name = 'FixedIslandTerrainGroup';
    this.regions = regions;
    this.quality = quality;
    this.gridCount = quality.chunkGridCount;
    this.worldSize = WORLD_SIZE_METERS;
    this.halfSize = WORLD_HALF_METERS;
    this.chunkSize = this.worldSize / this.gridCount;

    this.surfaceTextures = createProceduralTerrainTextures(maxAnisotropy);
    this.material = createProceduralTerrainMaterial(this.surfaceTextures);
    this.bridgeMaterial = createProceduralTerrainMaterial(this.surfaceTextures, {
      isBridge: true,
    });

    // Build 16 x 16 chunked terrain grid initialized to distance-appropriate LOD
    for (let cz = 0; cz < this.gridCount; cz++) {
      for (let cx = 0; cx < this.gridCount; cx++) {
        const minX = -this.halfSize + cx * this.chunkSize;
        const maxX = minX + this.chunkSize;
        const minZ = -this.halfSize + cz * this.chunkSize;
        const maxZ = minZ + this.chunkSize;
        const centerX = (minX + maxX) * 0.5;
        const centerZ = (minZ + maxZ) * 0.5;

        // Preserve dramatic peak & offshore island silhouettes at distant LODs
        let minLodAllowed = 3;
        for (const pk of MOUNTAIN_PEAKS) {
          if (
            pk.x >= minX - 180 &&
            pk.x <= maxX + 180 &&
            pk.z >= minZ - 180 &&
            pk.z <= maxZ + 180
          ) {
            minLodAllowed = 2;
            break;
          }
        }
        if (minLodAllowed > 2) {
          for (const isl of OFFSHORE_ISLANDS) {
            if (
              isl.x >= minX - 140 &&
              isl.x <= maxX + 140 &&
              isl.z >= minZ - 140 &&
              isl.z <= maxZ + 140
            ) {
              minLodAllowed = 2;
              break;
            }
          }
        }

        const initialLod = this.computeTargetLod(
          centerX,
          centerZ,
          initialFocusX,
          initialFocusZ,
          minLodAllowed,
        );
        const segs = this.quality.lodSegments[initialLod];
        const geometry = buildChunkGeometry(
          minX,
          minZ,
          this.chunkSize,
          segs,
          this.regions,
        );
        const chunkMesh = new THREE.Mesh(geometry, this.material);
        chunkMesh.name = `TerrainChunk_${cx}_${cz}`;
        chunkMesh.receiveShadow = this.quality.shadowsEnabled;
        chunkMesh.castShadow = false;
        chunkMesh.matrixAutoUpdate = false;
        chunkMesh.updateMatrix();

        this.mesh.add(chunkMesh);
        this.chunks.push({
          cx,
          cz,
          key: `${cx}_${cz}`,
          centerX,
          centerZ,
          minX,
          maxX,
          minZ,
          maxZ,
          lod: initialLod,
          minLodAllowed,
          segments: segs,
          mesh: chunkMesh,
          geometry,
        });
      }
    }

    // Build visible walkable Natural Stone Bridges aligned with sampleWalkableHeight()
    for (const br of STONE_BRIDGES) {
      const bridgeGeo = buildStoneBridgeGeometry(
        br.start,
        br.end,
        br.deckY,
        br.width,
      );
      const bridgeMesh = new THREE.Mesh(bridgeGeo, this.bridgeMaterial);
      bridgeMesh.name = `StoneBridge_${br.id}`;
      bridgeMesh.castShadow = this.quality.shadowsEnabled;
      bridgeMesh.receiveShadow = this.quality.shadowsEnabled;
      bridgeMesh.matrixAutoUpdate = false;
      bridgeMesh.updateMatrix();
      this.mesh.add(bridgeMesh);
      this.bridgeMeshes.push(bridgeMesh);
    }
  }

  private computeTargetLod(
    chunkCenterX: number,
    chunkCenterZ: number,
    focusX: number,
    focusZ: number,
    maxCoarseLod: number,
  ): number {
    const dist = Math.hypot(chunkCenterX - focusX, chunkCenterZ - focusZ);
    const [d0, d1, d2] = this.quality.lodDistances;
    let target = 3;
    if (dist <= d0) target = 0;
    else if (dist <= d1) target = 1;
    else if (dist <= d2) target = 2;
    return Math.min(target, maxCoarseLod);
  }

  /**
   * Streams LOD updates as the player traverses the 4 km island.
   * Uses a ±32 m hysteresis deadband and caps chunk geometry rebuilds per frame.
   */
  public update(
    focusX: number,
    focusZ: number,
    maxRebuilds = this.quality.maxChunkRebuildsPerFrame,
  ): number {
    if (this.disposed) return 0;

    const hysteresis = 32;
    const [d0, d1, d2] = this.quality.lodDistances;

    const pending: Array<{ chunk: TerrainChunkRecord; targetLod: number; dist: number }> = [];

    for (let i = 0; i < this.chunks.length; i++) {
      const ch = this.chunks[i];
      const dist = Math.hypot(ch.centerX - focusX, ch.centerZ - focusZ);

      let desired = ch.lod;
      if (ch.lod > 0 && dist < (ch.lod === 1 ? d0 : ch.lod === 2 ? d1 : d2) - hysteresis) {
        desired = this.computeTargetLod(ch.centerX, ch.centerZ, focusX, focusZ, ch.minLodAllowed);
      } else if (
        ch.lod < ch.minLodAllowed &&
        dist > (ch.lod === 0 ? d0 : ch.lod === 1 ? d1 : d2) + hysteresis
      ) {
        desired = this.computeTargetLod(ch.centerX, ch.centerZ, focusX, focusZ, ch.minLodAllowed);
      }

      if (desired !== ch.lod) {
        pending.push({ chunk: ch, targetLod: desired, dist });
      }
    }

    if (pending.length === 0) return 0;

    // Prioritize nearest chunks to player so detail arrives smoothly ahead of travel
    pending.sort((a, b) => a.dist - b.dist);

    const limit = Math.min(maxRebuilds, pending.length);
    for (let i = 0; i < limit; i++) {
      const { chunk, targetLod } = pending[i];
      const segs = this.quality.lodSegments[targetLod];
      const nextGeo = buildChunkGeometry(
        chunk.minX,
        chunk.minZ,
        this.chunkSize,
        segs,
        this.regions,
      );
      chunk.mesh.geometry = nextGeo;
      chunk.geometry.dispose();
      chunk.geometry = nextGeo;
      chunk.lod = targetLod;
      chunk.segments = segs;
      this.rebuildsPerformed += 1;
    }

    return limit;
  }

  public updateShaderState(elapsedSec: number, cameraSubmerged: number): void {
    const u = this.material.userData.terrainShaderUniforms as
      | { uTime: { value: number }; uCameraSubmerged: { value: number } }
      | undefined;
    if (u) {
      u.uTime.value = elapsedSec;
      u.uCameraSubmerged.value = cameraSubmerged;
    }
    const bu = this.bridgeMaterial.userData.terrainShaderUniforms as
      | { uTime: { value: number }; uCameraSubmerged: { value: number } }
      | undefined;
    if (bu) {
      bu.uTime.value = elapsedSec;
      bu.uCameraSubmerged.value = cameraSubmerged;
    }
  }

  public getChunk(cx: number, cz: number): TerrainChunkRecord | undefined {
    if (cx < 0 || cx >= this.gridCount || cz < 0 || cz >= this.gridCount) {
      return undefined;
    }
    return this.chunks[cz * this.gridCount + cx];
  }

  public getChunkStats(): TerrainChunkStats {
    const lodCounts: [number, number, number, number] = [0, 0, 0, 0];
    let totalVertices = 0;
    let totalTriangles = 0;

    for (const ch of this.chunks) {
      lodCounts[ch.lod] += 1;
      const pos = ch.geometry.getAttribute('position');
      const idx = ch.geometry.getIndex();
      if (pos) totalVertices += pos.count;
      if (idx) totalTriangles += idx.count / 3;
    }

    return {
      totalChunks: this.chunks.length,
      gridCount: this.gridCount,
      chunkSize: this.chunkSize,
      lodCounts,
      totalVertices,
      totalTriangles,
      rebuildsPerformed: this.rebuildsPerformed,
    };
  }

  public getWorldHalfSize(): number {
    return this.halfSize;
  }

  /** Walkable terrain height including natural stone bridge arch decks. */
  public getHeightAt(x: number, z: number): number {
    return sampleWalkableHeight(x, z);
  }

  /** Raw ground terrain height (excluding bridge decks, useful for water/rock grounding). */
  public getRawGroundHeightAt(x: number, z: number): number {
    return sampleWorldHeight(x, z);
  }

  /** Lake surface elevation constant helper for gameplay/swimming checks. */
  public getWaterSurfaceAt(x: number, z: number): number | null {
    return sampleWorldTerrain(x, z).waterSurfaceY ?? (sampleWorldHeight(x, z) <= OCEAN_LEVEL_Y ? OCEAN_LEVEL_Y : null);
  }

  public isLakeOrOcean(x: number, z: number): boolean {
    const s = sampleWorldTerrain(x, z);
    return s.waterSurfaceY !== null && s.height <= CENTRAL_LAKE_LEVEL_Y;
  }

  public getNormalAt(
    x: number,
    z: number,
    target = new THREE.Vector3(),
  ): THREE.Vector3 {
    const eps = 0.8;
    const hL = this.getHeightAt(x - eps, z);
    const hR = this.getHeightAt(x + eps, z);
    const hD = this.getHeightAt(x, z - eps);
    const hU = this.getHeightAt(x, z + eps);
    return target.set(hL - hR, 2 * eps, hD - hU).normalize();
  }

  public getSlopeAt(x: number, z: number): number {
    const n = this.getNormalAt(x, z, this.normalScratch);
    return 1 - Math.max(0, Math.min(1, n.y));
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const ch of this.chunks) {
      this.mesh.remove(ch.mesh);
      ch.geometry.dispose();
    }
    this.chunks.length = 0;

    for (const bm of this.bridgeMeshes) {
      this.mesh.remove(bm);
      bm.geometry.dispose();
    }
    this.bridgeMeshes.length = 0;

    this.material.dispose();
    this.bridgeMaterial.dispose();
    this.surfaceTextures.dispose();
  }
}
