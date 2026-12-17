import { smoothstep, ValueNoise2D } from './noise';
import {
  CENTRAL_LAKE_LEVEL_Y,
  CENTRAL_LAKE_SPEC,
  COASTAL_COVES,
  DEEP_RAVINES,
  MAINLAND_COASTLINE,
  MOUNTAIN_PASSES,
  MOUNTAIN_PEAKS,
  OCEAN_LEVEL_Y,
  OFFSHORE_ISLANDS,
  REDWOOD_TERRACE_SPEC,
  RIDGE_SPINES,
  STONE_BRIDGES,
  WATERFALL_DROPS,
  WATERWAYS,
  type Vec2,
  type WaterwayNode,
} from './worldBlueprint';

// Fixed deterministic noise fields — geography is 100% seed-independent
const COAST_NOISE = new ValueNoise2D(4109);
const RIDGE_WARP_NOISE = new ValueNoise2D(7331);
const GULLY_NOISE = new ValueNoise2D(9013);
const FOOTHILL_NOISE = new ValueNoise2D(5507);
const DETAIL_NOISE = new ValueNoise2D(2287);

export interface WaterwaySample {
  distance: number;
  waterY: number;
  bedY: number;
  halfWidth: number;
  depth: number;
  waterfallFactor: number;
  waterwayId: string;
}

export interface WorldTerrainSample {
  height: number;
  walkableHeight: number;
  landMask: number;
  coastDistance: number;
  lakeFactor: number;
  riverFactor: number;
  waterSurfaceY: number | null;
  snowFactor: number;
  obsidianRockFactor: number;
  terraceFactor: number;
  wetlandFactor: number;
  beachFactor: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothMax(a: number, b: number, k: number): number {
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return lerp(a, b, h) + k * h * (1 - h);
}

/**
 * Exact signed distance to a closed polygon in XZ.
 * Negative = inside polygon, Positive = outside polygon.
 */
function signedDistanceToPolygon(
  px: number,
  pz: number,
  poly: readonly Vec2[],
): number {
  let minDistSq = Infinity;
  let inside = false;
  const n = poly.length;

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;

    const intersect =
      zi > pz !== zj > pz &&
      px < ((xj - xi) * (pz - zi)) / (zj - zi || 1e-9) + xi;
    if (intersect) inside = !inside;

    const dx = xj - xi;
    const dz = zj - zi;
    const lenSq = dx * dx + dz * dz || 1e-9;
    const t = clamp(((px - xi) * dx + (pz - zi) * dz) / lenSq, 0, 1);
    const cx = xi + dx * t;
    const cz = zi + dz * t;
    const dSq = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
    if (dSq < minDistSq) minDistSq = dSq;
  }

  const dist = Math.sqrt(minDistSq);
  return inside ? -dist : dist;
}

function distanceToSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { dist: number; t: number; signedPerp: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz || 1e-9;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / lenSq, 0, 1);
  const projX = ax + dx * t;
  const projZ = az + dz * t;
  const rx = px - projX;
  const rz = pz - projZ;
  const dist = Math.hypot(rx, rz);
  const invLen = 1 / Math.sqrt(lenSq);
  // Left normal in XZ: (-dz, dx)
  const cross = rx * (-dz * invLen) + rz * (dx * invLen);
  return { dist, t, signedPerp: cross };
}

/**
 * Computes mainland & offshore island coastline mask + shallow coastal shelf.
 * Returns signed coastline distance (negative = inland, positive = ocean) and
 * the highest contributing offshore island mask (0..1).
 */
export function sampleCoastMetrics(
  x: number,
  z: number,
): {
  signedCoastDist: number;
  mainlandDist: number;
  islandMask: number;
  islandElevation: number;
  coveBeachFactor: number;
  headlandCliffFactor: number;
} {
  const polyDist = signedDistanceToPolygon(x, z, MAINLAND_COASTLINE);
  const coastWarp =
    COAST_NOISE.fbm(x * 0.0022 + 3.1, z * 0.0022 - 1.7, 3) * 58 +
    COAST_NOISE.fbm(x * 0.0065 - 2.4, z * 0.0065 + 4.8, 2) * 18;

  // Taper warp near offshore channels so islands remain 100% separated by water
  let channelGuard = 1;
  for (const isl of OFFSHORE_ISLANDS) {
    const dIsl = Math.hypot(x - isl.x, z - isl.z);
    channelGuard *= smoothstep(130, 290, dIsl);
  }

  let signedDist = polyDist + coastWarp * channelGuard;
  let coveBeachFactor = 0;

  // Carve the 2 hidden coastal coves with a smooth radial depth gradient from lagoon center to shoreline
  for (const cove of COASTAL_COVES) {
    const dCenter = Math.hypot(x - cove.center.x, z - cove.center.z);
    const { dist: dMouthSeg } = distanceToSegment2D(
      x,
      z,
      cove.center.x,
      cove.center.z,
      cove.mouth.x,
      cove.mouth.z,
    );
    const dLagoon = Math.min(dCenter, dMouthSeg + 22);
    const lagoonCut = 1 - smoothstep(cove.radius * 0.18, cove.radius * 0.72, dLagoon);
    if (lagoonCut > 0.01) {
      signedDist = Math.max(signedDist, lerp(signedDist, 42 * lagoonCut, lagoonCut));
    }
    const beachBand =
      smoothstep(cove.radius * 0.42, cove.radius * 0.72, dCenter) *
      (1 - smoothstep(cove.radius * 0.85, cove.radius * 1.25, dCenter));
    coveBeachFactor = Math.max(coveBeachFactor, beachBand);
  }

  // Evaluate 3 separated offshore islands
  let islandMask = 0;
  let islandElevation = 0;

  for (const isl of OFFSHORE_ISLANDS) {
    const dx = x - isl.x;
    const dz = z - isl.z;
    const cosR = Math.cos(isl.rotationRad);
    const sinR = Math.sin(isl.rotationRad);
    const lx = dx * cosR + dz * sinR;
    const lz = -dx * sinR + dz * cosR;

    const rNorm = Math.hypot(lx / isl.radiusX, lz / isl.radiusZ);
    const edgeNoise =
      COAST_NOISE.fbm(x * 0.014 + 8.2, z * 0.014 - 5.1, 2) *
      0.14 *
      smoothstep(0.15, 0.6, rNorm);
    const effR = rNorm + edgeNoise;

    const m = 1 - smoothstep(0.72, 1.05, effR);
    if (m > 0.001) {
      islandMask = Math.max(islandMask, m);
      const ridgeProfile = Math.pow(clamp(1 - effR * 0.92, 0, 1), 1.35);
      const crag =
        1 + GULLY_NOISE.ridged(x * 0.016, z * 0.016, 2) * 0.25;
      islandElevation = Math.max(
        islandElevation,
        isl.peakElevation * ridgeProfile * crag,
      );
    }

    // Pull effective signed coastline distance negative on the island itself
    const islSigned = (effR - 0.92) * Math.min(isl.radiusX, isl.radiusZ);
    signedDist = Math.min(signedDist, islSigned);
  }

  // Northern/NW headlands & coastal cliff spurs get steeper sea bluffs
  const northCliffMask = smoothstep(-580, -1080, z);
  const headlandCliffFactor = clamp(
    northCliffMask * 0.85 + coveBeachFactor * 0.35,
    0,
    1,
  );

  return {
    signedCoastDist: signedDist,
    mainlandDist: polyDist + coastWarp * channelGuard,
    islandMask,
    islandElevation,
    coveBeachFactor,
    headlandCliffFactor,
  };
}

/**
 * Computes asymmetrical connected northern mountain massifs (850 m, 720 m, 620 m),
 * 250–550 m connecting ridges, 100–250 m foothills, directional erosion gullies,
 * and traversable mountain pass saddles.
 */
function sampleMountainMassifs(x: number, z: number): {
  elevation: number;
  obsidianProximity: number;
} {
  // Suppress noise warp strictly at exact peak centers and pass centers so control elevations hold
  let warpAtten = 1;
  for (const pk of MOUNTAIN_PEAKS) {
    const d = Math.hypot(x - pk.x, z - pk.z);
    warpAtten *= smoothstep(45, 190, d);
  }
  for (const pass of MOUNTAIN_PASSES) {
    const d = Math.hypot(x - pass.x, z - pass.z);
    warpAtten *= smoothstep(35, 130, d);
  }

  const warpX =
    RIDGE_WARP_NOISE.fbm(x * 0.0028 + 1.4, z * 0.0028 - 3.9, 3) *
    72 *
    warpAtten;
  const warpZ =
    RIDGE_WARP_NOISE.fbm(x * 0.0028 - 6.2, z * 0.0028 + 2.7, 3) *
    72 *
    warpAtten;
  const wx = x + warpX;
  const wz = z + warpZ;

  let massifH = 0;

  for (const spine of RIDGE_SPINES) {
    let spineH = 0;
    const nodes = spine.nodes;
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      const { dist, t, signedPerp } = distanceToSegment2D(
        wx,
        wz,
        a.x,
        a.z,
        b.x,
        b.z,
      );
      const centerElev = lerp(a.elevation, b.elevation, t);
      const width =
        signedPerp >= 0
          ? lerp(a.leftWidth, b.leftWidth, t)
          : lerp(a.rightWidth, b.rightWidth, t);

      const u = clamp(dist / width, 0, 1);
      if (u >= 1) continue;

      // Broad foothill skirt blending into crisp angled ridge crest
      const foothillBase = Math.pow(1 - u, 1.35) * 0.42;
      const ridgeCore = Math.pow(1 - smoothstep(0, 0.86, u), spine.sharpness) * 0.58;
      const h = centerElev * (foothillBase + ridgeCore);
      spineH = Math.max(spineH, h);
    }
    massifH = massifH === 0 ? spineH : smoothMax(massifH, spineH, 58);
  }

  // Add rocky escarpment steps + directional erosion gullies on mountain flanks (> 100 m)
  const flankMask = smoothstep(85, 220, massifH) * warpAtten;
  if (flankMask > 0.005) {
    const ridgedDetail = GULLY_NOISE.ridged(wx * 0.0065, wz * 0.0065, 3);
    const fineGully = GULLY_NOISE.ridged(x * 0.015 + 4.3, z * 0.015 - 2.1, 2);
    // Carve erosion channels while adding subtle rocky crag buttresses
    const gullyMod = (ridgedDetail - 0.42) * 85 + (fineGully - 0.45) * 26;
    massifH += gullyMod * flankMask * (0.45 + 0.55 * clamp(massifH / 650, 0, 1));

    // Terraced cliff ledges between 140 m and 520 m
    const terraceBand =
      smoothstep(130, 210, massifH) * (1 - smoothstep(460, 620, massifH));
    if (terraceBand > 0.01) {
      const stepSize = 55;
      const phase = (massifH % stepSize) / stepSize;
      const stepped =
        Math.floor(massifH / stepSize) * stepSize +
        smoothstep(0.18, 0.82, phase) * stepSize;
      massifH = lerp(massifH, stepped, terraceBand * 0.34);
    }
  }

  // Reinforce asymmetric peak summits cleanly at target elevations (850, 720, 620 m)
  let obsidianProximity = 0;
  for (const pk of MOUNTAIN_PEAKS) {
    const dx = x - pk.x;
    const dz = z - pk.z;
    // Slight directional anisotropy around peak summit
    const d = Math.hypot(dx * 0.92, dz * 1.08);
    const crown = 1 - smoothstep(0, pk.summitRadius * 1.4, d);
    if (crown > 0.001) {
      const crag =
        (GULLY_NOISE.ridged(x * 0.018, z * 0.018, 2) - 0.5) * 8 * smoothstep(8, 50, d);
      massifH = lerp(massifH, pk.elevation + crag, crown * 0.92);
    }
    if (pk.id === 'mount-obsidian') {
      obsidianProximity = 1 - smoothstep(140, 520, Math.hypot(dx, dz));
    }
  }

  // Carve traversable mountain pass saddles without lowering adjacent summits
  for (const pass of MOUNTAIN_PASSES) {
    const dx = x - pass.x;
    const dz = z - pass.z;
    const cosA = Math.cos(pass.azimuthRad);
    const sinA = Math.sin(pass.azimuthRad);
    const along = dx * cosA + dz * sinA;
    const across = -dx * sinA + dz * cosA;
    const ellipDist = Math.hypot(along / (pass.radius * 1.35), across / (pass.radius * 0.72));
    const m = 1 - smoothstep(0.3, 1.05, ellipDist);
    if (m > 0.001) {
      massifH = Math.min(massifH, lerp(massifH, pass.elevation, m * 0.85));
    }
  }

  return { elevation: Math.max(0, massifH), obsidianProximity };
}

/**
 * Evaluates closest point on all fixed waterways with smooth waterfall drop interpolation.
 */
export function sampleWaterways(x: number, z: number): WaterwaySample {
  let bestDist = Infinity;
  let bestWaterY = 0;
  let bestBedY = 0;
  let bestHalfWidth = 10;
  let bestDepth = 3;
  let bestWaterfallFactor = 0;
  let bestId = '';

  for (const w of WATERWAYS) {
    const nodes = w.nodes;
    for (let i = 0; i < nodes.length - 1; i++) {
      const a: WaterwayNode = nodes[i];
      const b: WaterwayNode = nodes[i + 1];
      const { dist, t } = distanceToSegment2D(x, z, a.x, a.z, b.x, b.z);

      const segHalfW = lerp(a.halfWidth, b.halfWidth, t);
      const effectiveDist = dist - segHalfW;
      if (effectiveDist < bestDist - segHalfW || dist < bestDist) {
        // Detect steep waterfall segment (> 14 m vertical drop) for sharp S-curve profile
        const drop = a.waterY - b.waterY;
        const isWaterfallSeg = drop >= 14;
        const elevT = isWaterfallSeg
          ? smoothstep(0.18, 0.72, t)
          : t;
        const waterY = lerp(a.waterY, b.waterY, elevT);
        const depth = lerp(a.depth, b.depth, t);
        const wfFactor = isWaterfallSeg
          ? Math.sin(clamp((t - 0.15) / 0.65, 0, 1) * Math.PI)
          : 0;

        if (dist < bestDist) {
          bestDist = dist;
          bestWaterY = waterY;
          bestBedY = waterY - depth;
          bestHalfWidth = segHalfW;
          bestDepth = depth;
          bestWaterfallFactor = wfFactor;
          bestId = w.id;
        }
      }
    }
  }

  return {
    distance: bestDist,
    waterY: bestWaterY,
    bedY: bestBedY,
    halfWidth: bestHalfWidth,
    depth: bestDepth,
    waterfallFactor: bestWaterfallFactor,
    waterwayId: bestId,
  };
}

/**
 * Computes organic radial factor for Central Lake (0 at center, 1 at shoreline).
 */
export function sampleCentralLakeRadiusNorm(x: number, z: number): number {
  const dx = x - CENTRAL_LAKE_SPEC.center.x;
  const dz = z - CENTRAL_LAKE_SPEC.center.z;
  const baseR = Math.hypot(
    dx / CENTRAL_LAKE_SPEC.radiusX,
    dz / CENTRAL_LAKE_SPEC.radiusZ,
  );
  const coveWarp =
    COAST_NOISE.fbm(x * 0.0055 + 7.2, z * 0.0055 - 3.4, 3) * 0.19;
  return baseR + coveWarp;
}

/**
 * Full deterministic terrain & biome feature sampler at (x, z).
 * Completely independent of any user seed.
 */
export function sampleWorldTerrain(x: number, z: number): WorldTerrainSample {
  const coast = sampleCoastMetrics(x, z);
  const distInland = -coast.signedCoastDist;
  const mainlandInland = -coast.mainlandDist;

  // Seafloor outside island & outside offshore islands
  if (distInland <= -75 && coast.islandMask <= 0.001) {
    const deepFloor =
      -4.5 -
      smoothstep(-75, -360, distInland) * 26 +
      FOOTHILL_NOISE.fbm(x * 0.005, z * 0.005, 2) * 2.5;
    return {
      height: deepFloor,
      walkableHeight: deepFloor,
      landMask: 0,
      coastDistance: coast.signedCoastDist,
      lakeFactor: 0,
      riverFactor: 0,
      waterSurfaceY: OCEAN_LEVEL_Y,
      snowFactor: 0,
      obsidianRockFactor: 0,
      terraceFactor: 0,
      wetlandFactor: 0,
      beachFactor: 0,
    };
  }

  // Smooth land ramp from underwater shelf -> shoreline -> mainland interior
  const landMask = smoothstep(-5, 32, distInland);
  const shelfBlend = smoothstep(-75, 0, distInland);

  // 1. Broad rolling lowland / foothill terrain (non-periodic rotated multi-octave FBM)
  const rx = x * 0.866 - z * 0.5;
  const rz = x * 0.5 + z * 0.866;
  const broadHills =
    FOOTHILL_NOISE.fbm(rx * 0.0017 + 4.2, rz * 0.0017 - 2.8, 4) * 24 +
    FOOTHILL_NOISE.fbm(x * 0.0045 - 1.9, z * 0.0045 + 6.4, 3) * 8;
  const microUndulation = DETAIL_NOISE.fbm(x * 0.024, z * 0.024, 2) * 1.45;

  // Coastal slope transition: cliffs along north coast vs gentle sandy beaches south/east/west
  const coastBaseH = lerp(
    2.8 + smoothstep(0, 320, distInland) * 18,
    24 + smoothstep(0, 160, distInland) * 48,
    coast.headlandCliffFactor * 0.72,
  );

  // Inland Foothill Rise + Northern Highland Escarpment (100–240 m foothills feeding the mountain massifs)
  const northGradient = smoothstep(750, -780, z);
  const foothillEscarpment =
    smoothstep(-470, -610, z) *
    (78 + smoothstep(-610, -980, z) * 65) *
    smoothstep(90, 310, distInland);
  let h =
    coastBaseH +
    northGradient * 72 +
    foothillEscarpment +
    broadHills * smoothstep(20, 160, distInland) +
    microUndulation * landMask;

  // 2. Redwood Terrace Plateau (east-central elevated shelf 95–138 m with western cliff escarpment)
  const rtDx = Math.abs(x - REDWOOD_TERRACE_SPEC.center.x) / REDWOOD_TERRACE_SPEC.halfWidth;
  const rtDz = Math.abs(z - REDWOOD_TERRACE_SPEC.center.z) / REDWOOD_TERRACE_SPEC.halfDepth;
  const rtWarp =
    FOOTHILL_NOISE.fbm(x * 0.0038 + 2.1, z * 0.0038 - 4.4, 2) * 0.14;
  const rtBoxDist = Math.max(rtDx, rtDz) + rtWarp;
  const terraceFactor = 1 - smoothstep(0.68, 1.06, rtBoxDist);
  if (terraceFactor > 0.001) {
    const steppedShelf =
      REDWOOD_TERRACE_SPEC.elevation +
      FOOTHILL_NOISE.fbm(x * 0.006, z * 0.006, 2) * 11;
    h = lerp(h, Math.max(h, steppedShelf), terraceFactor * 0.88);
  }

  // Smoothly integrate Sunken Temple Courtyard pad (480, 460) onto Redwood Terrace
  const ruins = REDWOOD_TERRACE_SPEC.ruinsCourtyard;
  const dRuins = Math.hypot(x - ruins.x, z - ruins.z);
  const ruinsBlend = 1 - smoothstep(ruins.padRadius, ruins.blendRadius, dRuins);
  if (ruinsBlend > 0.001) {
    h = lerp(h, ruins.elevation, ruinsBlend);
  }

  // 3. Connected Asymmetric Northern Mountain Massifs (850 m, 720 m, 620 m + 250–550 m ridges)
  const mountain = sampleMountainMassifs(x, z);
  const mountainMask = smoothstep(25, 110, distInland);
  if (mountain.elevation > 0.1) {
    h = smoothMax(h, mountain.elevation * mountainMask, 32);
  }

  // 4. Southern Wetlands low delta basin (-1080..-280, +620..+1340)
  const wetDx = (x - -660) / 430;
  const wetDz = (z - 960) / 380;
  const wetWarp = DETAIL_NOISE.fbm(x * 0.003, z * 0.003, 2) * 0.16;
  const wetlandFactor =
    (1 - smoothstep(0.55, 1.08, Math.hypot(wetDx, wetDz) + wetWarp)) * landMask;
  if (wetlandFactor > 0.001) {
    const marshFloor =
      2.6 +
      Math.max(0, DETAIL_NOISE.fbm(x * 0.015, z * 0.015, 2)) * 2.2;
    h = lerp(h, marshFloor, wetlandFactor * 0.9);
  }

  // 5. Starter Beach gentle coastal meadow (140, 1340) with unobstructed northern vista
  const dSpawn = Math.hypot(x - 140, z - 1340);
  const spawnPad = 1 - smoothstep(45, 195, dSpawn);
  if (spawnPad > 0.001) {
    const gentleVistaTarget = 4.8 + smoothstep(1355, 1120, z) * 14;
    h = lerp(h, Math.min(h, gentleVistaTarget), spawnPad * 0.88);
  }

  // 6. Carve the 2 Deep Ravines (keeping canyon floor realistic and never below nearby river surface on banks)
  const wwPre = sampleWaterways(x, z);
  for (const rav of DEEP_RAVINES) {
    const pts = rav.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const { dist, t } = distanceToSegment2D(x, z, a.x, a.z, b.x, b.z);
      const halfW = lerp(a.halfWidth, b.halfWidth, t);
      const depth = lerp(a.depth, b.depth, t);
      if (dist < halfW * 1.4) {
        const carve = 1 - smoothstep(halfW * 0.15, halfW * 1.35, dist);
        let carvedH = h - depth * carve;
        if (wwPre.distance < wwPre.halfWidth * 4.5 && wwPre.waterY > 1) {
          const minSideFloor =
            wwPre.distance <= wwPre.halfWidth
              ? wwPre.waterY - wwPre.depth
              : wwPre.waterY + 1.5;
          carvedH = Math.max(carvedH, minSideFloor);
        }
        h = carvedH;
      }
    }
  }

  // 7. Carve Central Freshwater Lake basin (surface Y = 54 m) + containment rim
  const lakeNorm = sampleCentralLakeRadiusNorm(x, z);
  const lakeFactor = 1 - smoothstep(0.84, 1.06, lakeNorm);
  const ww = wwPre;

  // Allow river corridors to pass freely through lake rim without blocking outlets
  const waterwayCorridor =
    1 - smoothstep(ww.halfWidth * 0.7, ww.halfWidth * 2.4, ww.distance);

  if (lakeNorm < 1.34) {
    const rimMask =
      smoothstep(0.96, 1.12, lakeNorm) * (1 - smoothstep(1.16, 1.34, lakeNorm));
    if (rimMask > 0.01 && waterwayCorridor < 0.85) {
      const minRimY = CENTRAL_LAKE_LEVEL_Y + 4.2;
      h = Math.max(h, lerp(h, minRimY, rimMask * (1 - waterwayCorridor)));
    }
    if (lakeFactor > 0.001) {
      const centerDepthFactor = clamp(1 - lakeNorm * lakeNorm, 0, 1);
      const lakeBedY =
        lerp(CENTRAL_LAKE_LEVEL_Y - 1.5, CENTRAL_LAKE_SPEC.bedFloorY, Math.pow(centerDepthFactor, 0.7)) +
        DETAIL_NOISE.sample(x * 0.02, z * 0.02) * 1.2;
      h = lerp(h, lakeBedY, lakeFactor);
    }
  }

  // 8. Carve monotonic continuous rivers, tributaries, waterfall plunge pools & Grotto cave alcove
  const bankMargin = Math.max(18, ww.halfWidth * 1.65);
  let riverFactor = 0;
  if (ww.distance < ww.halfWidth + bankMargin && landMask > 0.02) {
    if (ww.distance <= ww.halfWidth) {
      const crossFrac = ww.distance / (ww.halfWidth || 1);
      const profileDepth = ww.depth * (1 - crossFrac * crossFrac * 0.82);
      const targetBedY = ww.waterY - profileDepth;
      const bedBlend = 1 - smoothstep(ww.halfWidth * 0.72, ww.halfWidth * 1.02, ww.distance);
      h = lerp(h, targetBedY, bedBlend);
      riverFactor = 1 - crossFrac * 0.2;
    } else if (lakeNorm > 1.04 && ww.waterY > 0.8) {
      const bankT =
        (ww.distance - ww.halfWidth) / bankMargin;
      const bankFade = 1 - smoothstep(0, 1, bankT);
      riverFactor = bankFade * 0.45;
      // Ensure containment banks stay cleanly above water surface outside the Central Lake
      const minBankY = ww.waterY + 1.4 + bankT * 2.4;
      const carvedShoulder = Math.min(h, ww.waterY + 4 + bankT * 18);
      h = lerp(h, Math.max(carvedShoulder, minBankY), bankFade * 0.92);
      if (bankT < 0.75) {
        h = Math.max(h, ww.waterY + 0.85);
      }
    }
  }

  // Plunge pools & Obsidian Grotto cave alcove behind Waterfall 1
  for (const wf of WATERFALL_DROPS) {
    const dPool = Math.hypot(x - wf.pool.x, z - wf.pool.z);
    if (dPool < wf.poolRadius * 1.35) {
      const pBlend = 1 - smoothstep(wf.poolRadius * 0.35, wf.poolRadius * 1.25, dPool);
      const poolBed = wf.bottomY - 6.5 * (1 - clamp(dPool / wf.poolRadius, 0, 1));
      h = lerp(h, poolBed, pBlend * 0.9);
      riverFactor = Math.max(riverFactor, pBlend);
    }
    if (wf.hasCaveBehind && wf.caveAccessPoint) {
      const { dist: dPath } = distanceToSegment2D(
        x,
        z,
        wf.caveAccessPoint.x,
        wf.caveAccessPoint.z,
        wf.pool.x,
        wf.pool.z,
      );
      const bankClearance = smoothstep(wf.poolRadius * 0.55, wf.poolRadius * 0.95, dPool);
      const accessPad = (1 - smoothstep(6, 18, dPath)) * bankClearance;
      if (accessPad > 0.01) {
        h = lerp(h, wf.bottomY + 1.4, accessPad * 0.85);
      }
    }
  }

  // 9. Coastal shelf, hidden cove walkable beaches & offshore island final blend
  if (mainlandInland <= 0 && coast.islandMask > 0.001) {
    // Offshore island rises strictly out of the seafloor channel
    const seaFloor = lerp(-12, -2.5, coast.islandMask);
    h = lerp(seaFloor, coast.islandElevation, smoothstep(0.08, 0.42, coast.islandMask));
  } else if (distInland <= 0) {
    // Smooth underwater slope from 0 at shoreline to -5.5 m shelf
    const shallowShelf = -5.5 * (1 - shelfBlend);
    h = Math.min(h, shallowShelf);
  } else if (distInland > 0 && distInland < 32) {
    // Smooth transition across sandy/rocky shoreline
    h = lerp(-0.8, Math.max(0.2, h), landMask);
  }

  // Smooth crescent beach shelf & gentle shallow-water slope around the 2 hidden coves
  for (const cove of COASTAL_COVES) {
    const dCenter = Math.hypot(x - cove.center.x, z - cove.center.z);
    if (dCenter < cove.radius * 1.38) {
      const outerFade = 1 - smoothstep(cove.radius * 0.92, cove.radius * 1.36, dCenter);
      const radialT = smoothstep(cove.radius * 0.25, cove.radius * 1.08, dCenter);
      const beachTarget = lerp(-3.4, 11.5, radialT);
      h = lerp(h, Math.min(h, beachTarget), outerFade * 0.96);
    }
  }

  // 10. Natural Stone Bridge walkable deck collision height
  let walkableHeight = h;
  for (const br of STONE_BRIDGES) {
    const { dist, t } = distanceToSegment2D(
      x,
      z,
      br.start.x,
      br.start.z,
      br.end.x,
      br.end.z,
    );
    if (dist <= br.width * 0.55) {
      const archLift = Math.sin(t * Math.PI) * 2.2;
      const deckH = br.deckY + archLift;
      // Blend smoothly at bridge abutments where terrain meets start/end
      const abutmentFade =
        smoothstep(0, 0.14, t) * smoothstep(1, 0.86, t);
      const bridgeY = lerp(h, deckH, abutmentFade);
      walkableHeight = Math.max(walkableHeight, bridgeY);
    }
  }

  // 11. Regional Snow Rule: ONLY cold Frostfang Crest zone > ~530 m; Mount Obsidian & Eastwatch stay bare rock
  const frostfangDist = Math.hypot((x - 160) / 420, (z - -1140) / 360);
  const coldZone = 1 - smoothstep(0.65, 1.15, frostfangDist);
  const snowLine = 532 + DETAIL_NOISE.sample(x * 0.01, z * 0.01) * 22;
  const snowFactor = clamp(
    coldZone * smoothstep(snowLine, snowLine + 65, h) * (1 - mountain.obsidianProximity),
    0,
    1,
  );

  // Determine active surface water elevation if submerged
  let waterSurfaceY: number | null = null;
  if (h <= OCEAN_LEVEL_Y + 0.05) {
    waterSurfaceY = OCEAN_LEVEL_Y;
  } else if (lakeFactor > 0.25 && h <= CENTRAL_LAKE_LEVEL_Y + 0.25) {
    waterSurfaceY = CENTRAL_LAKE_LEVEL_Y;
  } else if (ww.distance <= ww.halfWidth * 1.1 && h <= ww.waterY + 0.25) {
    waterSurfaceY = ww.waterY;
  }

  const beachFactor = clamp(
    (1 - smoothstep(0, 38, Math.abs(distInland))) *
      (1 - coast.headlandCliffFactor * 0.75) +
      coast.coveBeachFactor,
    0,
    1,
  );

  return {
    height: h,
    walkableHeight,
    landMask,
    coastDistance: coast.signedCoastDist,
    lakeFactor,
    riverFactor,
    waterSurfaceY,
    snowFactor,
    obsidianRockFactor: mountain.obsidianProximity,
    terraceFactor,
    wetlandFactor,
    beachFactor,
  };
}

export function sampleWorldHeight(x: number, z: number): number {
  return sampleWorldTerrain(x, z).height;
}

export function sampleWalkableHeight(x: number, z: number): number {
  return sampleWorldTerrain(x, z).walkableHeight;
}
