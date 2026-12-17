import * as THREE from 'three';
import { CENTRAL_LAKE_LEVEL_Y, OCEAN_LEVEL_Y } from './worldBlueprint';

export interface ProceduralTerrainTextures {
  detailDataTex: THREE.DataTexture;
  detailNormalTex: THREE.DataTexture;
  dispose: () => void;
}

const TEX_SIZE = 512;

function hash2DPeriodic(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let n = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

function periodicValueNoise(
  u: number,
  v: number,
  period: number,
  seed: number,
): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const v00 = hash2DPeriodic(ix, iy, period, seed);
  const v10 = hash2DPeriodic(ix + 1, iy, period, seed);
  const v01 = hash2DPeriodic(ix, iy + 1, period, seed);
  const v11 = hash2DPeriodic(ix + 1, iy + 1, period, seed);

  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return a + (b - a) * sy;
}

function periodicFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;

  for (let o = 0; o < octaves; o++) {
    sum += periodicValueNoise(u, v, period, seed + o * 101) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / (norm || 1);
}

function periodicRidged(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;

  for (let o = 0; o < octaves; o++) {
    const n = periodicValueNoise(u, v, period, seed + o * 137);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += ridge * ridge * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / (norm || 1);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Generates two seamless 512x512 RGBA procedural surface textures:
 * - detailDataTex:
 *   R = fine grass-blade / organic foliage height
 *   G = wind-swept sand ripple + forest soil humus grain
 *   B = sharp fractured rock & layered mineral strata height
 *   A = micro cavity / ambient occlusion
 * - detailNormalTex:
 *   R,G = tangent micro-normal derivatives for grass / soil / sand
 *   B,A = tangent micro-normal derivatives for rock fractures & cliff strata
 */
export function createProceduralTerrainTextures(
  maxAnisotropy: number,
): ProceduralTerrainTextures {
  const count = TEX_SIZE * TEX_SIZE;
  const organicHeight = new Float32Array(count);
  const sandSoilHeight = new Float32Array(count);
  const rockHeight = new Float32Array(count);
  const cavity = new Float32Array(count);

  const twoPi = Math.PI * 2;

  for (let y = 0; y < TEX_SIZE; y++) {
    const v = y / TEX_SIZE;
    const rowOffset = y * TEX_SIZE;
    for (let x = 0; x < TEX_SIZE; x++) {
      const u = x / TEX_SIZE;
      const idx = rowOffset + x;

      // 1. Grass & fine organic tuft height (periodic across 10..128)
      const grassBroad = periodicFbm(u, v, 10, 3, 11);
      const grassTuft = periodicRidged(u, v, 28, 2, 37);
      const grassBladeFine = periodicValueNoise(u, v, 128, 73);
      const grassMicro = periodicValueNoise(u, v, 256, 89);
      const org = clamp01(
        grassBroad * 0.34 +
          grassTuft * 0.34 +
          grassBladeFine * 0.2 +
          grassMicro * 0.12,
      );
      organicHeight[idx] = org;

      // 2. Wind-rippled sand & moist soil clods (anisotropic ripple + fine pebbles/grains)
      const ripplePhase =
        (u * 12 + v * 5 + periodicFbm(u, v, 4, 2, 91) * 1.8) * twoPi;
      const ripple = 0.5 + 0.5 * Math.sin(ripplePhase);
      const clods = periodicFbm(u, v, 20, 3, 149);
      const grit = periodicValueNoise(u, v, 128, 193);
      const microSpeck = periodicValueNoise(u, v, 256, 223);
      const sandSoil = clamp01(
        ripple * 0.28 + clods * 0.42 + grit * 0.18 + microSpeck * 0.12,
      );
      sandSoilHeight[idx] = sandSoil;

      // 3. Sharp fractured rock, angular cracks & mineral strata grain
      const strataWarp = periodicFbm(u, v, 6, 3, 211) * 1.15;
      const rockStrata =
        0.5 + 0.5 * Math.sin((v * 8 + strataWarp) * twoPi);
      const rockCrack = periodicRidged(u, v, 14, 3, 257);
      const rockChip = periodicRidged(u, v, 56, 3, 307);
      const rockGrit = periodicValueNoise(u, v, 256, 353);
      const rockRaw =
        rockCrack * 0.48 +
        rockChip * 0.28 +
        rockStrata * 0.16 +
        rockGrit * 0.08;
      // Enhance fracture contrast with subtle S-curve
      const rock = clamp01((rockRaw - 0.12) * 1.24);
      rockHeight[idx] = rock;

      // 4. Micro cavity AO (darkens deep rock fissures & soil root hollows)
      const crevice = clamp01(
        0.24 + rock * 0.46 + org * 0.18 + sandSoil * 0.12,
      );
      cavity[idx] = crevice;
    }
  }

  const dataBytes = new Uint8Array(count * 4);
  const normalBytes = new Uint8Array(count * 4);

  const at = (arr: Float32Array, px: number, py: number): number => {
    const wx = (px + TEX_SIZE) & (TEX_SIZE - 1);
    const wy = (py + TEX_SIZE) & (TEX_SIZE - 1);
    return arr[wy * TEX_SIZE + wx];
  };

  for (let y = 0; y < TEX_SIZE; y++) {
    const rowOffset = y * TEX_SIZE;
    for (let x = 0; x < TEX_SIZE; x++) {
      const idx = rowOffset + x;
      const p4 = idx * 4;

      dataBytes[p4] = Math.round(organicHeight[idx] * 255);
      dataBytes[p4 + 1] = Math.round(sandSoilHeight[idx] * 255);
      dataBytes[p4 + 2] = Math.round(rockHeight[idx] * 255);
      dataBytes[p4 + 3] = Math.round(cavity[idx] * 255);

      // Finite-difference Sobel-style derivatives (0.5 centered) for crisp bump relief
      const orgBlendL =
        at(organicHeight, x - 1, y) * 0.55 + at(sandSoilHeight, x - 1, y) * 0.45;
      const orgBlendR =
        at(organicHeight, x + 1, y) * 0.55 + at(sandSoilHeight, x + 1, y) * 0.45;
      const orgBlendD =
        at(organicHeight, x, y - 1) * 0.55 + at(sandSoilHeight, x, y - 1) * 0.45;
      const orgBlendU =
        at(organicHeight, x, y + 1) * 0.55 + at(sandSoilHeight, x, y + 1) * 0.45;

      const dOrgX = clamp01(0.5 + (orgBlendR - orgBlendL) * 3.1);
      const dOrgY = clamp01(0.5 + (orgBlendU - orgBlendD) * 3.1);

      const dRockX = clamp01(
        0.5 + (at(rockHeight, x + 1, y) - at(rockHeight, x - 1, y)) * 3.8,
      );
      const dRockY = clamp01(
        0.5 + (at(rockHeight, x, y + 1) - at(rockHeight, x, y - 1)) * 3.8,
      );

      normalBytes[p4] = Math.round(dOrgX * 255);
      normalBytes[p4 + 1] = Math.round(dOrgY * 255);
      normalBytes[p4 + 2] = Math.round(dRockX * 255);
      normalBytes[p4 + 3] = Math.round(dRockY * 255);
    }
  }

  const aniso = Math.min(8, Math.max(1, maxAnisotropy));

  const detailDataTex = new THREE.DataTexture(
    dataBytes,
    TEX_SIZE,
    TEX_SIZE,
    THREE.RGBAFormat,
  );
  detailDataTex.colorSpace = THREE.NoColorSpace;
  detailDataTex.wrapS = THREE.RepeatWrapping;
  detailDataTex.wrapT = THREE.RepeatWrapping;
  detailDataTex.magFilter = THREE.LinearFilter;
  detailDataTex.minFilter = THREE.LinearMipmapLinearFilter;
  detailDataTex.generateMipmaps = true;
  detailDataTex.anisotropy = aniso;
  detailDataTex.needsUpdate = true;

  const detailNormalTex = new THREE.DataTexture(
    normalBytes,
    TEX_SIZE,
    TEX_SIZE,
    THREE.RGBAFormat,
  );
  detailNormalTex.colorSpace = THREE.NoColorSpace;
  detailNormalTex.wrapS = THREE.RepeatWrapping;
  detailNormalTex.wrapT = THREE.RepeatWrapping;
  detailNormalTex.magFilter = THREE.LinearFilter;
  detailNormalTex.minFilter = THREE.LinearMipmapLinearFilter;
  detailNormalTex.generateMipmaps = true;
  detailNormalTex.anisotropy = aniso;
  detailNormalTex.needsUpdate = true;

  return {
    detailDataTex,
    detailNormalTex,
    dispose: () => {
      detailDataTex.dispose();
      detailNormalTex.dispose();
    },
  };
}

const TERRAIN_SHADER_COMMON = /* glsl */ `
uniform sampler2D uDetailDataTex;
uniform sampler2D uDetailNormalTex;
uniform float uOceanLevel;
uniform float uLakeLevel;
uniform float uIsBridge;
uniform float uTime;
uniform float uCameraSubmerged;

varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;
varying vec4 vTerrainMeta;
varying vec3 vTerrainExtra;

vec3 terrainSrgbToLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

float terrainHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float terrainValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = terrainHash(i);
  float b = terrainHash(i + vec2(1.0, 0.0));
  float c = terrainHash(i + vec2(0.0, 1.0));
  float d = terrainHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec2 terrainRotUV(vec2 uv) {
  return mat2(0.80, -0.60, 0.60, 0.80) * uv;
}

vec4 sampleDualDetail(vec2 worldPlane) {
  // Micro (~0.9m), fine (~4.5m), and rotated medium (~27m) tri-scale blend
  vec4 micro = texture2D(uDetailDataTex, terrainRotUV(worldPlane) * 1.12);
  vec4 fine = texture2D(uDetailDataTex, worldPlane * 0.22);
  vec4 macro = texture2D(uDetailDataTex, terrainRotUV(worldPlane) * 0.037 + vec2(0.37, 0.61));
  return micro * 0.34 + fine * 0.38 + macro * 0.28;
}

vec4 sampleDualNormals(vec2 worldPlane) {
  vec4 micro = texture2D(uDetailNormalTex, terrainRotUV(worldPlane) * 1.12) * 2.0 - 1.0;
  vec4 fine = texture2D(uDetailNormalTex, worldPlane * 0.22) * 2.0 - 1.0;
  vec4 macro = texture2D(uDetailNormalTex, terrainRotUV(worldPlane) * 0.037 + vec2(0.37, 0.61)) * 2.0 - 1.0;
  return micro * 0.55 + fine * 0.58 + macro * 0.26;
}

float terrainCausticPattern(vec2 p, float t) {
  vec2 q = terrainRotUV(p * 0.24) + vec2(t * 0.14, -t * 0.11);
  vec2 r = p * 0.19 - vec2(t * 0.10, t * 0.15);
  float c1 = 1.0 - abs(sin(q.x + sin(q.y * 1.35 + t * 0.6)) * cos(q.y + cos(q.x * 1.25 - t * 0.5)));
  float c2 = 1.0 - abs(sin(r.x * 1.4 - cos(r.y + t * 0.4)) * cos(r.y * 1.3 + sin(r.x - t * 0.5)));
  return pow(clamp(min(c1, c2) * 1.18, 0.0, 1.0), 3.6);
}
`;

/**
 * Builds the procedural PBR MeshStandardMaterial with dual-scale anti-tiled ground blending,
 * steep cliff triplanar rock strata mapping, wet coastal sand sheen, moist forest soil,
 * scree slopes, and slope-based alpine snow accumulation.
 */
export function createProceduralTerrainMaterial(
  textures: ProceduralTerrainTextures,
  options?: { isBridge?: boolean },
): THREE.MeshStandardMaterial {
  const isBridge = options?.isBridge ?? false;

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: !isBridge,
    roughness: 0.88,
    metalness: 0.0,
  });

  mat.customProgramCacheKey = () =>
    isBridge ? 'procedural-terrain-bridge-v4' : 'procedural-terrain-island-v4';

  const sharedUniforms = {
    uTime: { value: 0 },
    uCameraSubmerged: { value: 0 },
  };
  mat.userData.terrainShaderUniforms = sharedUniforms;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDetailDataTex = { value: textures.detailDataTex };
    shader.uniforms.uDetailNormalTex = { value: textures.detailNormalTex };
    shader.uniforms.uOceanLevel = { value: OCEAN_LEVEL_Y };
    shader.uniforms.uLakeLevel = { value: CENTRAL_LAKE_LEVEL_Y };
    shader.uniforms.uIsBridge = { value: isBridge ? 1.0 : 0.0 };
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uCameraSubmerged = sharedUniforms.uCameraSubmerged;

    const bridgeDefine = isBridge ? '#define TERRAIN_IS_BRIDGE 1\n' : '';

    // Vertex shader injections
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
${bridgeDefine}
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;
#ifndef TERRAIN_IS_BRIDGE
attribute vec4 aTerrainMeta;
attribute vec3 aTerrainExtra;
varying vec4 vTerrainMeta;
varying vec3 vTerrainExtra;
#endif
`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vec4 tWorldPos4 = modelMatrix * vec4(transformed, 1.0);
vTerrainWorldPos = tWorldPos4.xyz;
vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
#ifndef TERRAIN_IS_BRIDGE
vTerrainMeta = aTerrainMeta;
vTerrainExtra = aTerrainExtra;
#endif
`,
      );

    // Fragment shader injections
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${bridgeDefine}
${TERRAIN_SHADER_COMMON}
`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 tWorldNorm = normalize(vTerrainWorldNormal);
float tSlope = clamp(1.0 - max(tWorldNorm.y, 0.0), 0.0, 1.0);
float tElev = vTerrainWorldPos.y;

// Multi-scale procedural breakup noise so large plains & mountain flanks never tile visibly
float tMacroA = terrainValueNoise(vTerrainWorldPos.xz * 0.011 + vec2(3.1, 7.4));
float tMacroB = terrainValueNoise(vTerrainWorldPos.xz * 0.047 - vec2(5.2, 2.9));
float tMacroC = terrainValueNoise(vTerrainWorldPos.xz * 0.16 + vec2(8.7, 1.4));
float tMacroMix = tMacroA * 0.52 + tMacroB * 0.30 + tMacroC * 0.18;

// Top-down planar samples (used on all flat/rolling terrain + Y axis of triplanar)
vec4 tPlanarData = sampleDualDetail(vTerrainWorldPos.xz);
vec4 tPlanarNorm = sampleDualNormals(vTerrainWorldPos.xz);

#ifdef TERRAIN_IS_BRIDGE
float tPathMask = 0.0;
float tSoilMask = 0.0;
float tBeachMask = 0.0;
float tSnowMask = 0.0;
float tObsidianMask = 0.0;
float tWetOrRuins = 0.0;
float tWaterDepth = 0.0;
float tRockWeight = 1.0;
float tScreeWeight = 0.0;
#else
// Unpack vertex attribute masks
float tPathMask = clamp(vTerrainMeta.x, 0.0, 1.0);
float tSoilMask = clamp(vTerrainMeta.y, 0.0, 1.0);
float tBeachMask = clamp(vTerrainMeta.z, 0.0, 1.0);
float tSnowMask = clamp(vTerrainMeta.w, 0.0, 1.0);
float tObsidianMask = clamp(vTerrainExtra.x, 0.0, 1.0);
float tWetOrRuins = vTerrainExtra.y; // <0: wet river/lake shore, >0: temple ruins stone
float tWaterDepth = max(vTerrainExtra.z, 0.0);

// Realistic slope thresholds: 1 - cos(23 deg) ~ 0.08, 1 - cos(36 deg) ~ 0.19
float tHighlandRockBias = smoothstep(230.0, 560.0, tElev) * 0.11;
float tObsidianCliffBias = tObsidianMask * 0.08;
float tSlopeRockEdge = (tMacroMix - 0.5) * 0.05 + (tPlanarData.b - 0.5) * 0.075;
float tSlopeMetric = tSlope + tHighlandRockBias + tObsidianCliffBias + tSlopeRockEdge;
float tRockWeight = smoothstep(0.082, 0.182, tSlopeMetric);
float tScreeWeight =
  smoothstep(0.045, 0.115, tSlope + tHighlandRockBias * 0.65) *
  (1.0 - smoothstep(0.145, 0.23, tSlopeMetric)) *
  smoothstep(45.0, 175.0, tElev);
#endif

// Triplanar projection ONLY when rock or scree contributes visibly
vec4 tRockData = tPlanarData;
vec2 tRockDerivX = vec2(0.0);
vec2 tRockDerivY = tPlanarNorm.zw;
vec2 tRockDerivZ = vec2(0.0);
vec3 tTriWeights = vec3(0.0, 1.0, 0.0);

if (tRockWeight > 0.015 || tScreeWeight > 0.015) {
  vec3 absN = max(abs(tWorldNorm), vec3(0.0001));
  tTriWeights = pow(absN, vec3(5.0));
  tTriWeights /= (tTriWeights.x + tTriWeights.y + tTriWeights.z);

  vec4 dataX = sampleDualDetail(vTerrainWorldPos.zy);
  vec4 dataZ = sampleDualDetail(vTerrainWorldPos.xy);
  tRockData = dataX * tTriWeights.x + tPlanarData * tTriWeights.y + dataZ * tTriWeights.z;

  tRockDerivX = sampleDualNormals(vTerrainWorldPos.zy).zw;
  tRockDerivZ = sampleDualNormals(vTerrainWorldPos.xy).zw;
}

// 1. Multi-shade Grass Turf, Irregular Exposed Soil Pockets & Small Stones
vec3 biomeGrassLinear = diffuseColor.rgb;
vec3 deepClover = biomeGrassLinear * vec3(0.42, 0.72, 0.38);
vec3 lushMeadow = biomeGrassLinear * vec3(0.98, 1.18, 0.60);
vec3 warmMeadow = biomeGrassLinear * vec3(1.26, 1.08, 0.50);
vec3 sunlitTip = biomeGrassLinear * vec3(1.16, 1.24, 0.66);

float grassHuePatch = terrainValueNoise(terrainRotUV(vTerrainWorldPos.xz) * 0.032 + vec2(4.2, -2.7));
vec3 grassCol = mix(
  deepClover,
  lushMeadow,
  smoothstep(0.18, 0.78, tMacroMix * 0.55 + tPlanarData.r * 0.45)
);
grassCol = mix(grassCol, warmMeadow, smoothstep(0.42, 0.88, grassHuePatch) * 0.62);
grassCol = mix(grassCol, sunlitTip, smoothstep(0.62, 0.94, tPlanarData.r) * 0.45);
grassCol *= mix(0.56, 1.28, tPlanarData.r);
grassCol *= mix(0.64, 1.14, tPlanarData.a);

// Irregular exposed soil & small stone patches breaking up flat grassland/forest turf
float soilPocketNoise = terrainValueNoise(vTerrainWorldPos.xz * 0.085 + vec2(1.9, 8.3));
float naturalSoilPatch = smoothstep(
  0.58,
  0.85,
  soilPocketNoise * 0.54 + tMacroB * 0.34 + (1.0 - tPlanarData.r) * 0.28
) * 0.48;
float soilNoiseMask = smoothstep(
  0.15,
  0.70,
  max(tSoilMask, naturalSoilPatch) + (tPlanarData.g - 0.5) * 0.38 + (tMacroB - 0.5) * 0.26
);
vec3 forestSoilCol = mix(
  terrainSrgbToLinear(vec3(0.13, 0.095, 0.06)),
  terrainSrgbToLinear(vec3(0.26, 0.19, 0.12)),
  tPlanarData.g
);
forestSoilCol *= mix(0.62, 1.16, tPlanarData.a);
vec3 groundCol = mix(grassCol, forestSoilCol, soilNoiseMask * 0.88);

// Scattered fine stones & gravel specks inside exposed soil & foothill turf
float pebbleSpeck =
  smoothstep(0.75, 0.90, tPlanarData.b * 0.62 + tMacroC * 0.38) *
  clamp(soilNoiseMask * 0.85 + 0.24, 0.0, 1.0);
vec3 pebbleTint = terrainSrgbToLinear(vec3(0.36, 0.34, 0.30)) * mix(0.75, 1.15, tPlanarData.a);
groundCol = mix(groundCol, pebbleTint, pebbleSpeck * 0.62);

// Winding dirt & pebble paths with irregular grass-tuft broken edges
float pathEdge = smoothstep(0.18, 0.64, tPathMask + (tPlanarData.r - 0.5) * 0.34);
vec3 dirtPathCol = mix(
  terrainSrgbToLinear(vec3(0.28, 0.21, 0.13)),
  terrainSrgbToLinear(vec3(0.44, 0.34, 0.22)),
  tPlanarData.g * 0.70 + tMacroC * 0.30
);
dirtPathCol *= mix(0.64, 1.18, tPlanarData.a);
groundCol = mix(groundCol, dirtPathCol, pathEdge * 0.90);

// 2. Beaches & Wet Coastal Sand Layer (true linear golden-tan sand, dark wet shore)
float coastWetZone = 1.0 - smoothstep(-0.35, 1.35, tElev - uOceanLevel);
float riverLakeWet = clamp(-tWetOrRuins, 0.0, 1.0);
float tWetness = clamp(
  max(coastWetZone * smoothstep(-3.2, 1.4, tElev), riverLakeWet * 0.92),
  0.0,
  1.0
);

float sandCoverage =
  smoothstep(0.14, 0.68, tBeachMask + (tPlanarData.g - 0.5) * 0.22) *
  (1.0 - smoothstep(0.06, 0.13, tSlope));
vec3 drySandCol = mix(
  terrainSrgbToLinear(vec3(0.49, 0.40, 0.27)),
  terrainSrgbToLinear(vec3(0.64, 0.54, 0.37)),
  smoothstep(0.22, 0.78, tPlanarData.g * 0.75 + tMacroB * 0.25)
);
drySandCol *= mix(0.78, 1.08, tPlanarData.a);
groundCol = mix(groundCol, drySandCol, sandCoverage * 0.95);

// Sunken Temple Courtyard weathered limestone terrace
float ruinsPad = clamp(tWetOrRuins, 0.0, 1.0);
if (ruinsPad > 0.01) {
  vec3 ruinsStone = mix(
    terrainSrgbToLinear(vec3(0.25, 0.24, 0.21)),
    terrainSrgbToLinear(vec3(0.41, 0.39, 0.34)),
    tRockData.b * 0.72 + tPlanarData.a * 0.28
  );
  ruinsStone = mix(ruinsStone, deepClover * 0.72, (1.0 - tPlanarData.a) * 0.48);
  groundCol = mix(groundCol, ruinsStone, smoothstep(0.08, 0.74, ruinsPad));
}

// 3. Scree / Talus & Irregular Layered Triplanar Mountain Rock (no uniform zebra rings)
float geoMega = terrainValueNoise(vTerrainWorldPos.xz * 0.0038 + vec2(11.3, 4.7));
float tiltedElev =
  tElev +
  vTerrainWorldPos.x * 0.045 -
  vTerrainWorldPos.z * 0.032 +
  geoMega * 65.0 +
  tMacroA * 28.0 +
  tRockData.b * 9.0;
float irregularLayer = terrainValueNoise(vec2(tiltedElev * 0.036, geoMega * 6.0 + tMacroB * 2.5));
float fineBedding = terrainValueNoise(vec2(tiltedElev * 0.14, tMacroA * 4.5 + tRockData.b * 1.5));
float strataFactor = clamp(irregularLayer * 0.62 + fineBedding * 0.38, 0.0, 1.0);

// Coastal/canyon sandstone vs alpine granite vs dark Mount Obsidian volcanic basalt
vec3 warmStone = mix(
  terrainSrgbToLinear(vec3(0.24, 0.20, 0.155)),
  terrainSrgbToLinear(vec3(0.40, 0.34, 0.265)),
  strataFactor
);
vec3 alpineGranite = mix(
  terrainSrgbToLinear(vec3(0.23, 0.25, 0.28)),
  terrainSrgbToLinear(vec3(0.39, 0.41, 0.45)),
  strataFactor
);
vec3 obsidianBasalt = mix(
  terrainSrgbToLinear(vec3(0.085, 0.09, 0.11)),
  terrainSrgbToLinear(vec3(0.185, 0.195, 0.225)),
  strataFactor
);

float alpineBlend = smoothstep(200.0, 480.0, tElev);
vec3 rockCol = mix(warmStone, alpineGranite, alpineBlend);
rockCol = mix(rockCol, obsidianBasalt, smoothstep(0.02, 0.38, tObsidianMask));

// Deep mineral fractures, macro crag shading, crevice AO & low-elevation shelf moss
rockCol *= mix(0.42, 1.34, tRockData.b);
rockCol *= mix(0.52, 1.12, tRockData.a);
rockCol *= mix(0.78, 1.18, geoMega * 0.6 + tMacroB * 0.4);
float mossInCrevices =
  smoothstep(0.58, 0.86, tWorldNorm.y) *
  (1.0 - smoothstep(95.0, 260.0, tElev)) *
  (1.0 - tObsidianMask) *
  (1.0 - uIsBridge);
rockCol = mix(rockCol, deepClover * 0.85, mossInCrevices * (1.0 - tRockData.b) * 0.42);

// Fine scree talus along cliff foothills & mountain gullies
vec3 screeCol =
  mix(rockCol * 0.82, terrainSrgbToLinear(vec3(0.34, 0.31, 0.27)), 0.35) *
  mix(0.68, 1.22, tRockData.g);
groundCol = mix(groundCol, screeCol, tScreeWeight * 0.72);

// Blend triplanar cliff rock cleanly over ground
vec3 terrainSurfCol = uIsBridge > 0.5
  ? mix(rockCol, terrainSrgbToLinear(vec3(0.36, 0.34, 0.30)) * mix(0.68, 1.22, tRockData.b), 0.38)
  : mix(groundCol, rockCol, tRockWeight);

// Apply wet darkening near ocean tide line, riverbanks, and lake edges
terrainSurfCol *= mix(1.0, 0.42, tWetness * (1.0 - tRockWeight * 0.25));

// 4. Elevation & Slope-Aware Alpine Snow Layer (Frostfang Crest cold zone; sheds off vertical cliffs!)
float snowSlopeMask = smoothstep(0.48, 0.72, tWorldNorm.y + (tRockData.b - 0.5) * 0.16);
float finalSnowMask = uIsBridge > 0.5
  ? 0.0
  : smoothstep(0.14, 0.56, tSnowMask * snowSlopeMask + (tPlanarData.r - 0.5) * 0.10 * tSnowMask);
vec3 snowCol = mix(
  terrainSrgbToLinear(vec3(0.76, 0.83, 0.91)),
  terrainSrgbToLinear(vec3(0.95, 0.97, 1.00)),
  tPlanarData.g * 0.6 + tMacroB * 0.4
);
terrainSurfCol = mix(terrainSurfCol, snowCol, finalSnowMask);

// 5. Underwater seabed/lakebed/riverbed depth absorption & animated sunlight caustics
if (uIsBridge < 0.5 && tWaterDepth > 0.02) {
  float uwMask = smoothstep(0.02, 0.45, tWaterDepth);
  float causticStrength = exp(-tWaterDepth * 0.14) * smoothstep(0.1, 0.65, tWorldNorm.y);
  float caustics = terrainCausticPattern(vTerrainWorldPos.xz, uTime) * causticStrength;
  vec3 uwAbsorptionTint = terrainSrgbToLinear(vec3(0.06, 0.28, 0.34));
  float depthTintFactor = clamp(1.0 - exp(-tWaterDepth * 0.095), 0.0, 0.72);
  terrainSurfCol = mix(terrainSurfCol, terrainSurfCol * uwAbsorptionTint * 1.65, uwMask * depthTintFactor * (0.45 + 0.55 * uCameraSubmerged));
  terrainSurfCol += vec3(0.32, 0.68, 0.76) * caustics * uwMask * (0.48 + 0.52 * uCameraSubmerged);
}

diffuseColor.rgb = terrainSurfCol;

// Compute dynamic PBR roughness and world-space micro-normal perturbation
float tComputedRoughness = mix(0.92, 0.80, tPlanarData.r);
tComputedRoughness = mix(tComputedRoughness, 0.68, soilNoiseMask * 0.78);
tComputedRoughness = mix(tComputedRoughness, 0.88, sandCoverage);
tComputedRoughness = mix(tComputedRoughness, 0.85 - tRockData.b * 0.12, max(tRockWeight, tScreeWeight * 0.75));
tComputedRoughness = mix(tComputedRoughness, mix(0.36, 0.24, tRockWeight), tWetness);
tComputedRoughness = mix(tComputedRoughness, 0.40, finalSnowMask);

vec2 orgD = tPlanarNorm.xy * (1.0 - finalSnowMask * 0.70);
vec3 worldPerturb = vec3(-orgD.x, 0.0, -orgD.y) * (0.64 * (1.0 - tRockWeight * 0.85));

if (tRockWeight > 0.015 || tScreeWeight > 0.015) {
  float strataGrad = (fineBedding - 0.5) * 0.45 + (irregularLayer - 0.5) * 0.25;
  vec3 triPerturb =
    vec3(0.0, -(tRockDerivX.y + strataGrad), -tRockDerivX.x) * tTriWeights.x +
    vec3(-tRockDerivY.x, 0.0, -tRockDerivY.y) * tTriWeights.y +
    vec3(-tRockDerivZ.x, -(tRockDerivZ.y + strataGrad), 0.0) * tTriWeights.z;
  float rockBumpAmp = mix(0.42, 1.05, tRockWeight) * (1.0 - finalSnowMask * 0.80);
  worldPerturb += triPerturb * rockBumpAmp;
}
`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(tComputedRoughness, 0.16, 0.97);
`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
normal = normalize(normal + (viewMatrix * vec4(worldPerturb, 0.0)).xyz);
`,
      )
      .replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float terrainHeightFogScale = mix(
      mix(0.34, 1.0, exp(-max(vTerrainWorldPos.y - 35.0, 0.0) * 0.0028)),
      1.0,
      uCameraSubmerged
    );
    float tFogD = fogDensity * terrainHeightFogScale * vFogDepth;
    float fogFactor = 1.0 - exp( - tFogD * tFogD );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,
      );
  };

  return mat;
}
