import * as THREE from 'three';
import {
  sampleCentralLakeRadiusNorm,
  sampleCoastMetrics,
  sampleWaterways,
  sampleWorldHeight,
  sampleWorldTerrain,
} from './heightfield';
import { smoothstep } from './noise';
import type { QualityProfile, WorldConfig } from './types';
import {
  CENTRAL_LAKE_LEVEL_Y,
  CENTRAL_LAKE_SPEC,
  OCEAN_LEVEL_Y,
  WATERFALL_DROPS,
  WATERWAYS,
  WORLD_HALF_METERS,
} from './worldBlueprint';

export type WaterBodyType = 'ocean' | 'lake' | 'river';

export interface WaterSurfaceQuery {
  bodyType: WaterBodyType | null;
  surfaceY: number | null;
  waterDepth: number;
  groundY: number;
}

export interface SharedWaterUniforms {
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uFogColor: { value: THREE.Color };
  uFogDensity: { value: number };
  uCameraSubmerged: { value: number };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Deterministic analytical wave displacement matching the ocean/lake GLSL vertex wave sum.
 * Used by both surface rendering and buoyancy / camera submersion checks.
 */
export function getWaveDisplacementAt(
  x: number,
  z: number,
  elapsedSec: number,
  waterDepth: number,
  bodyType: WaterBodyType,
): number {
  if (waterDepth <= 0.02) return 0;
  const shoreAtten = clamp(waterDepth / 2.2, 0.08, 1.0);
  if (bodyType === 'ocean') {
    const w1 = Math.sin(x * 0.042 + z * 0.028 + elapsedSec * 1.45) * 0.14;
    const w2 = Math.sin(-x * 0.026 + z * 0.068 + elapsedSec * 2.05) * 0.09;
    const w3 = Math.cos(x * 0.095 - z * 0.082 - elapsedSec * 2.65) * 0.045;
    return (w1 + w2 + w3) * shoreAtten;
  }
  if (bodyType === 'lake') {
    const w1 = Math.sin(x * 0.075 + z * 0.062 + elapsedSec * 1.35) * 0.048;
    const w2 = Math.cos(-x * 0.11 + z * 0.095 + elapsedSec * 1.9) * 0.028;
    return (w1 + w2) * shoreAtten;
  }
  // Flowing river micro-chop
  return Math.sin(x * 0.18 + z * 0.16 + elapsedSec * 3.1) * 0.022 * shoreAtten;
}

/**
 * Evaluates water surface elevation, water body type, and water depth at world (x, z).
 */
export function queryWaterSurfaceAt(
  x: number,
  z: number,
  elapsedSec: number,
): WaterSurfaceQuery {
  const ts = sampleWorldTerrain(x, z);
  const ww = sampleWaterways(x, z);

  if (ww.distance <= ww.halfWidth && ts.height < ww.waterY + 0.15) {
    const depth = Math.max(0, ww.waterY - ts.height);
    const wave = getWaveDisplacementAt(x, z, elapsedSec, depth, 'river');
    return {
      bodyType: 'river',
      surfaceY: ww.waterY + wave,
      waterDepth: Math.max(0, depth + wave),
      groundY: ts.height,
    };
  }

  if (ts.waterSurfaceY !== null) {
    const bodyType: WaterBodyType =
      ts.waterSurfaceY > OCEAN_LEVEL_Y + 5 ? 'lake' : 'ocean';
    const depth = Math.max(0, ts.waterSurfaceY - ts.height);
    const wave = getWaveDisplacementAt(x, z, elapsedSec, depth, bodyType);
    return {
      bodyType,
      surfaceY: ts.waterSurfaceY + wave,
      waterDepth: Math.max(0, depth + wave),
      groundY: ts.height,
    };
  }

  if (ts.height < OCEAN_LEVEL_Y) {
    const depth = OCEAN_LEVEL_Y - ts.height;
    const wave = getWaveDisplacementAt(x, z, elapsedSec, depth, 'ocean');
    return {
      bodyType: 'ocean',
      surfaceY: OCEAN_LEVEL_Y + wave,
      waterDepth: Math.max(0, depth + wave),
      groundY: ts.height,
    };
  }

  return {
    bodyType: null,
    surfaceY: null,
    waterDepth: 0,
    groundY: ts.height,
  };
}

/**
 * Generates a tileable procedural tangent-space water ripple normal texture.
 */
export function createWaterNormalTexture(maxAnisotropy: number): THREE.DataTexture {
  const size = 256;
  const h = new Float32Array(size * size);
  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Superposition of periodic capillary ripples
      const w1 = Math.sin((u * 3 + v * 2) * twoPi) * 0.34;
      const w2 = Math.cos((u * -5 + v * 4) * twoPi) * 0.25;
      const w3 = Math.sin((u * 9 + v * -7) * twoPi) * 0.16;
      const w4 = Math.cos((u * 13 + v * 11) * twoPi) * 0.10;
      const w5 = Math.sin((u * -19 + v * 17) * twoPi) * 0.06;
      h[y * size + x] = w1 + w2 + w3 + w4 + w5;
    }
  }

  const data = new Uint8Array(size * size * 4);
  const sampleH = (ix: number, iy: number): number => {
    const wx = ((ix % size) + size) % size;
    const wy = ((iy % size) + size) % size;
    return h[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (sampleH(x + 1, y) - sampleH(x - 1, y)) * 2.2;
      const dy = (sampleH(x, y + 1) - sampleH(x, y - 1)) * 2.2;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);

      const p = (y * size + x) * 4;
      data[p] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      data[p + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      data[p + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      data[p + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

function createSoftMistTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(new Uint8Array([240, 248, 255, 160]), 1, 1);
    fallback.colorSpace = THREE.SRGBColorSpace;
    fallback.needsUpdate = true;
    return fallback;
  }
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      8,
      size / 2,
      size / 2,
      size * 0.48,
    );
    grad.addColorStop(0, 'rgba(244, 250, 255, 0.72)');
    grad.addColorStop(0.45, 'rgba(226, 242, 250, 0.36)');
    grad.addColorStop(1, 'rgba(226, 242, 250, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a physical shader water material with multi-directional wave displacement,
 * dual-layer scrolling normals, Fresnel sky reflection, GGX-style sun specular,
 * shallow turquoise-to-abyssal depth absorption, shoreline/rapids foam,
 * and Snell's window + total internal reflection when viewed from underwater.
 */
export function createRealisticWaterMaterial(
  bodyType: WaterBodyType,
  normalMap: THREE.Texture,
  sharedUniforms: SharedWaterUniforms,
): THREE.ShaderMaterial {
  const modeNum = bodyType === 'ocean' ? 0.0 : bodyType === 'lake' ? 1.0 : 2.0;

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: sharedUniforms.uTime,
      uSunDir: sharedUniforms.uSunDir,
      uFogColor: sharedUniforms.uFogColor,
      uFogDensity: sharedUniforms.uFogDensity,
      uCameraSubmerged: sharedUniforms.uCameraSubmerged,
      uNormalMap: { value: normalMap },
      uWaterMode: { value: modeNum },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaterMode;
      attribute vec4 color;
      attribute float aWaterDepth;

      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying vec4 vWaterColor;
      varying float vDepth;
      varying float vWaveSlopeX;
      varying float vWaveSlopeZ;

      void main() {
        vUv = uv;
        vWaterColor = color;
        vDepth = aWaterDepth;

        vec4 worldPos4 = modelMatrix * vec4(position, 1.0);
        float x = worldPos4.x;
        float z = worldPos4.z;
        float shoreAtten = clamp(aWaterDepth / 2.2, 0.08, 1.0);

        float dispY = 0.0;
        float dHx = 0.0;
        float dHz = 0.0;

        if (aWaterDepth > 0.02) {
          if (uWaterMode < 0.5) {
            // Ocean swells + cross-chop matching getWaveDisplacementAt
            float p1 = x * 0.042 + z * 0.028 + uTime * 1.45;
            float p2 = -x * 0.026 + z * 0.068 + uTime * 2.05;
            float p3 = x * 0.095 - z * 0.082 - uTime * 2.65;
            dispY = (sin(p1) * 0.14 + sin(p2) * 0.09 + cos(p3) * 0.045) * shoreAtten;
            dHx = (cos(p1) * 0.0058 - cos(p2) * 0.0023 - sin(p3) * 0.0042) * shoreAtten;
            dHz = (cos(p1) * 0.0039 + cos(p2) * 0.0061 + sin(p3) * 0.0037) * shoreAtten;
          } else if (uWaterMode < 1.5) {
            // Central freshwater lake breeze ripples
            float p1 = x * 0.075 + z * 0.062 + uTime * 1.35;
            float p2 = -x * 0.11 + z * 0.095 + uTime * 1.9;
            dispY = (sin(p1) * 0.048 + cos(p2) * 0.028) * shoreAtten;
            dHx = (cos(p1) * 0.0036 + sin(p2) * 0.0030) * shoreAtten;
            dHz = (cos(p1) * 0.0030 - sin(p2) * 0.0026) * shoreAtten;
          } else {
            // Flowing river micro-chop
            float p1 = x * 0.18 + z * 0.16 + uTime * 3.1;
            dispY = sin(p1) * 0.022 * shoreAtten;
            dHx = cos(p1) * 0.004 * shoreAtten;
            dHz = cos(p1) * 0.0035 * shoreAtten;
          }
        }

        worldPos4.y += dispY;
        vWorldPos = worldPos4.xyz;
        vWaveSlopeX = dHx;
        vWaveSlopeZ = dHz;

        gl_Position = projectionMatrix * viewMatrix * worldPos4;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uCameraSubmerged;
      uniform sampler2D uNormalMap;
      uniform float uWaterMode;

      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying vec4 vWaterColor;
      varying float vDepth;
      varying float vWaveSlopeX;
      varying float vWaveSlopeZ;

      vec3 waterLinear(vec3 srgb) {
        return pow(max(srgb, vec3(0.0)), vec3(2.2));
      }

      void main() {
        if (vWaterColor.a <= 0.01) discard;

        vec3 toCam = cameraPosition - vWorldPos;
        float viewDist = length(toCam);
        vec3 V = toCam / max(viewDist, 0.001);
        vec3 L = normalize(uSunDir);

        // Layered dual-scrolling ripple normals
        vec2 nUv1;
        vec2 nUv2;
        if (uWaterMode > 1.5) {
          // Rivers flow downhill along -vUv.y direction
          nUv1 = vec2(vUv.x * 2.2, vUv.y * 1.45 - uTime * 0.42);
          nUv2 = vec2(vUv.x * 3.8 + 0.35, vUv.y * 2.3 - uTime * 0.68);
        } else {
          nUv1 = vWorldPos.xz * 0.045 + vec2(uTime * 0.032, uTime * 0.021);
          nUv2 = vWorldPos.xz * 0.115 + vec2(-uTime * 0.041, uTime * 0.034);
        }

        vec3 nm1 = texture2D(uNormalMap, nUv1).xyz * 2.0 - 1.0;
        vec3 nm2 = texture2D(uNormalMap, nUv2).xyz * 2.0 - 1.0;
        float rippleScale = mix(0.28, 0.14, smoothstep(80.0, 600.0, viewDist));
        vec3 N = normalize(vec3(
          -vWaveSlopeX + (nm1.x + nm2.x * 0.65) * rippleScale,
          1.0,
          -vWaveSlopeZ + (nm1.y + nm2.y * 0.65) * rippleScale
        ));

        float sunVis = clamp(L.y * 2.2, 0.15, 1.0);
        vec3 finalCol;
        float finalAlpha;

        if (gl_FrontFacing) {
          // --- ABOVE-WATER SURFACE ---
          float NdotV = max(dot(N, V), 0.02);
          float fresnel = clamp(0.03 + 0.97 * pow(1.0 - NdotV, 4.5), 0.03, 0.96);

          // Sky reflection gradient
          vec3 R = reflect(-V, N);
          float skyT = smoothstep(-0.05, 0.55, max(R.y, 0.0));
          vec3 skyHorizon = waterLinear(vec3(0.76, 0.87, 0.94));
          vec3 skyZenith = waterLinear(vec3(0.24, 0.52, 0.82));
          vec3 skyReflect = mix(skyHorizon, skyZenith, skyT);

          // Dual-lobe sun specular glitter
          vec3 H = normalize(L + V);
          float NdotH = max(dot(N, H), 0.0);
          float specTight = pow(NdotH, 240.0) * 2.4;
          float specBroad = pow(NdotH, 28.0) * 0.24;
          vec3 sunSpec = waterLinear(vec3(1.0, 0.96, 0.86)) * (specTight + specBroad) * sunVis;

          // Bathymetric turquoise shallow -> rich deep marine sapphire
          float depthT = clamp(1.0 - exp(-vDepth * 0.26), 0.0, 1.0);
          vec3 shallowTint = uWaterMode > 0.5 && uWaterMode < 1.5
            ? waterLinear(vec3(0.18, 0.60, 0.64))
            : waterLinear(vec3(0.16, 0.65, 0.68));
          vec3 deepTint = uWaterMode > 0.5 && uWaterMode < 1.5
            ? waterLinear(vec3(0.04, 0.24, 0.34))
            : waterLinear(vec3(0.02, 0.16, 0.30));
          vec3 bodyCol = mix(shallowTint, deepTint, depthT);

          // Blend slightly with river vertex foam tint
          if (uWaterMode > 1.5) {
            bodyCol = mix(bodyCol, vWaterColor.rgb * 0.72, 0.42);
          }

          // Shoreline breaking wavelets + river rapids foam
          float shoreWaveBand = (1.0 - smoothstep(0.04, 1.35, vDepth)) * smoothstep(0.0, 0.08, vDepth);
          float shoreRipple = 0.5 + 0.5 * sin(vDepth * 9.5 - uTime * 2.9 + nm1.x * 3.0);
          float shoreFoam = shoreWaveBand * smoothstep(0.35, 0.88, shoreRipple + nm2.y * 0.35) * 0.72;
          float rapidFoam = uWaterMode > 1.5
            ? smoothstep(0.45, 0.92, vWaterColor.r + (nm1.x + nm2.y) * 0.24) * 0.75
            : 0.0;
          float foamMask = clamp(shoreFoam + rapidFoam, 0.0, 0.88);
          vec3 foamCol = waterLinear(vec3(0.90, 0.96, 0.99));

          finalCol = mix(bodyCol, skyReflect, fresnel * 0.82) + sunSpec;
          finalCol = mix(finalCol, foamCol, foamMask);

          float baseOpacity = mix(0.28, 0.94, depthT);
          finalAlpha = clamp(max(baseOpacity, max(fresnel * 0.75, foamMask)) * vWaterColor.a, 0.0, 0.97);
        } else {
          // --- UNDERSIDE VIEW (SNELL'S WINDOW + TOTAL INTERNAL REFLECTION) ---
          vec3 Ndown = -N;
          float cosTheta = max(dot(Ndown, V), 0.0);
          // Critical angle of water (~48.6 deg -> cos ~ 0.66) softened across wave ripples
          float snellMask = smoothstep(0.55, 0.74, cosTheta + (nm1.x + nm2.y) * 0.08);

          vec3 snellSky = mix(
            waterLinear(vec3(0.34, 0.72, 0.84)),
            waterLinear(vec3(0.84, 0.96, 1.00)),
            smoothstep(0.68, 0.95, cosTheta)
          );
          vec3 Hup = normalize(L + V);
          float snellSun = pow(max(dot(N, Hup), 0.0), 48.0) * 0.9 * sunVis;
          snellSky += waterLinear(vec3(1.0, 0.96, 0.86)) * snellSun;

          // Outside Snell cone: total internal reflection of deep underwater turquoise
          vec3 tirCol = mix(
            waterLinear(vec3(0.03, 0.19, 0.27)),
            waterLinear(vec3(0.07, 0.34, 0.42)),
            clamp(nm1.x * 0.5 + 0.5, 0.0, 1.0)
          );

          finalCol = mix(tirCol, snellSky, snellMask);
          finalAlpha = clamp(mix(0.86, 0.46, snellMask) * vWaterColor.a, 0.2, 0.92);
        }

        // Exponential distance fog (respects dynamic underwater fog color & density)
        float fogFactor = 1.0 - exp(-pow(uFogDensity * viewDist, 2.0));
        finalCol = mix(finalCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(finalCol, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

function createWaterfallCurtainMaterial(
  normalMap: THREE.Texture,
  mistTexture: THREE.Texture,
  sharedUniforms: SharedWaterUniforms,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: sharedUniforms.uTime,
      uFogColor: sharedUniforms.uFogColor,
      uFogDensity: sharedUniforms.uFogDensity,
      uNormalMap: { value: normalMap },
      uMistTex: { value: mistTexture },
    },
    vertexShader: /* glsl */ `
      attribute vec4 color;
      varying vec2 vUv;
      varying vec4 vWfColor;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vWfColor = color;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform sampler2D uNormalMap;
      uniform sampler2D uMistTex;
      varying vec2 vUv;
      varying vec4 vWfColor;
      varying vec3 vWorldPos;

      void main() {
        vec2 flowA = vec2(vUv.x * 2.5, vUv.y * 1.4 - uTime * 1.85);
        vec2 flowB = vec2(vUv.x * 4.2 + 0.3, vUv.y * 2.1 - uTime * 2.65);
        float streakA = texture2D(uNormalMap, flowA).x;
        float streakB = texture2D(uNormalMap, flowB).y;
        float spray = clamp((streakA * 0.55 + streakB * 0.45) * 1.25, 0.0, 1.0);

        vec3 baseCol = mix(
          pow(vec3(0.42, 0.72, 0.84), vec3(2.2)),
          pow(vec3(0.92, 0.98, 1.0), vec3(2.2)),
          spray * 0.78 + 0.22
        );
        vec3 col = mix(pow(max(vWfColor.rgb, vec3(0.0)), vec3(2.2)), baseCol, 0.65);

        float dist = length(cameraPosition - vWorldPos);
        float fogF = 1.0 - exp(-pow(uFogDensity * dist, 2.0));
        col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));

        float alpha = clamp(vWfColor.a * (0.68 + spray * 0.38), 0.14, 0.94);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Builds the Ocean & Shallow Coastal Water sheet (Y = 0 m) around the island,
 * coves, and offshore channels, omitting deep-inland quads so terrain valleys stay dry.
 */
function buildOceanGeometry(segments: number): THREE.BufferGeometry {
  const extent = WORLD_HALF_METERS + 1100;
  const size = extent * 2;
  const cols = segments + 1;

  const groundH = new Float32Array(cols * cols);
  const depths = new Float32Array(cols * cols);
  const posX = new Float32Array(cols * cols);
  const posZ = new Float32Array(cols * cols);
  const colors = new Float32Array(cols * cols * 4);
  const uvs = new Float32Array(cols * cols * 2);

  for (let iz = 0; iz < cols; iz++) {
    const wz = -extent + (iz / segments) * size;
    for (let ix = 0; ix < cols; ix++) {
      const wx = -extent + (ix / segments) * size;
      const idx = iz * cols + ix;
      posX[idx] = wx;
      posZ[idx] = wz;

      const h =
        Math.abs(wx) <= WORLD_HALF_METERS && Math.abs(wz) <= WORLD_HALF_METERS
          ? sampleWorldHeight(wx, wz)
          : -32;
      groundH[idx] = h;

      const depth = Math.max(0, OCEAN_LEVEL_Y - h);
      depths[idx] = depth;
      const shallowT = 1 - smoothstep(0.2, 9.5, depth);
      const r = lerp(0.05, 0.25, shallowT);
      const g = lerp(0.32, 0.72, shallowT);
      const b = lerp(0.47, 0.73, shallowT);

      const alpha =
        h > 0.16 ? 0 : lerp(0.24, 0.96, smoothstep(-0.12, 5.5, depth));

      colors[idx * 4] = r;
      colors[idx * 4 + 1] = g;
      colors[idx * 4 + 2] = b;
      colors[idx * 4 + 3] = alpha;

      uvs[idx * 2] = wx * 0.032;
      uvs[idx * 2 + 1] = wz * 0.032;
    }
  }

  const positions = new Float32Array(cols * cols * 3);
  const normals = new Float32Array(cols * cols * 3);
  for (let i = 0; i < cols * cols; i++) {
    positions[i * 3] = posX[i];
    positions[i * 3 + 1] = OCEAN_LEVEL_Y;
    positions[i * 3 + 2] = posZ[i];
    normals[i * 3] = 0;
    normals[i * 3 + 1] = 1;
    normals[i * 3 + 2] = 0;
  }

  const indices: number[] = [];
  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = (iz + 1) * cols + ix;
      const d = c + 1;
      const minH = Math.min(groundH[a], groundH[b], groundH[c], groundH[d]);
      const cx = (posX[a] + posX[d]) * 0.5;
      const cz = (posZ[a] + posZ[d]) * 0.5;
      const coast =
        Math.abs(cx) <= WORLD_HALF_METERS && Math.abs(cz) <= WORLD_HALF_METERS
          ? sampleCoastMetrics(cx, cz)
          : null;

      if (minH > 1.2 && (!coast || coast.signedCoastDist < -38)) continue;

      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geo.setAttribute('aWaterDepth', new THREE.BufferAttribute(depths, 1));
  geo.setIndex(indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds the Central Freshwater Lake surface mesh (Y = 54.0 m) tightly clipped to the basin.
 */
function buildCentralLakeGeometry(): THREE.BufferGeometry {
  const segs = 64;
  const cols = segs + 1;
  const minX = CENTRAL_LAKE_SPEC.center.x - CENTRAL_LAKE_SPEC.radiusX * 1.2;
  const maxX = CENTRAL_LAKE_SPEC.center.x + CENTRAL_LAKE_SPEC.radiusX * 1.2;
  const minZ = CENTRAL_LAKE_SPEC.center.z - CENTRAL_LAKE_SPEC.radiusZ * 1.2;
  const maxZ = CENTRAL_LAKE_SPEC.center.z + CENTRAL_LAKE_SPEC.radiusZ * 1.2;

  const positions = new Float32Array(cols * cols * 3);
  const normals = new Float32Array(cols * cols * 3);
  const uvs = new Float32Array(cols * cols * 2);
  const colors = new Float32Array(cols * cols * 4);
  const depths = new Float32Array(cols * cols);
  const groundH = new Float32Array(cols * cols);
  const lakeNormArr = new Float32Array(cols * cols);

  for (let iz = 0; iz <= segs; iz++) {
    const wz = lerp(minZ, maxZ, iz / segs);
    for (let ix = 0; ix <= segs; ix++) {
      const wx = lerp(minX, maxX, ix / segs);
      const idx = iz * cols + ix;
      const h = sampleWorldHeight(wx, wz);
      const lNorm = sampleCentralLakeRadiusNorm(wx, wz);
      groundH[idx] = h;
      lakeNormArr[idx] = lNorm;

      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = CENTRAL_LAKE_LEVEL_Y;
      positions[idx * 3 + 2] = wz;
      normals[idx * 3] = 0;
      normals[idx * 3 + 1] = 1;
      normals[idx * 3 + 2] = 0;
      uvs[idx * 2] = wx * 0.04;
      uvs[idx * 2 + 1] = wz * 0.04;

      const depth = Math.max(0, CENTRAL_LAKE_LEVEL_Y - h);
      depths[idx] = depth;
      const shallowT = 1 - smoothstep(0.4, 10.0, depth);
      colors[idx * 4] = lerp(0.08, 0.24, shallowT);
      colors[idx * 4 + 1] = lerp(0.42, 0.68, shallowT);
      colors[idx * 4 + 2] = lerp(0.52, 0.68, shallowT);
      colors[idx * 4 + 3] =
        h > CENTRAL_LAKE_LEVEL_Y + 0.14 || lNorm > 1.07
          ? 0
          : lerp(0.28, 0.94, smoothstep(-0.08, 3.8, depth));
    }
  }

  const indices: number[] = [];
  for (let iz = 0; iz < segs; iz++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = (iz + 1) * cols + ix;
      const d = c + 1;
      const minH = Math.min(groundH[a], groundH[b], groundH[c], groundH[d]);
      const minL = Math.min(lakeNormArr[a], lakeNormArr[b], lakeNormArr[c], lakeNormArr[d]);
      if (minH > CENTRAL_LAKE_LEVEL_Y + 0.35 || minL > 1.08) continue;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geo.setAttribute('aWaterDepth', new THREE.BufferAttribute(depths, 1));
  geo.setIndex(indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds continuous downhill waterway ribbons aligned with WATERWAYS and
 * sampleWaterways(), tapering smoothly inside carved channels so banks never clip.
 */
function buildWaterwaysGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const depths: number[] = [];
  const indices: number[] = [];

  let vertexOffset = 0;

  for (const ww of WATERWAYS) {
    const samples: Array<{
      x: number;
      z: number;
      y: number;
      halfW: number;
      isRapid: boolean;
      distAlong: number;
    }> = [];

    let distAlong = 0;
    for (let i = 0; i < ww.nodes.length - 1; i++) {
      const a = ww.nodes[i];
      const b = ww.nodes[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      const drop = a.waterY - b.waterY;
      const isWaterfallSeg = drop >= 14;
      const subSteps = Math.max(4, Math.ceil(segLen / 18));

      const startS = i === 0 ? 0 : 1;
      for (let s = startS; s <= subSteps; s++) {
        const t = s / subSteps;
        const elevT = isWaterfallSeg ? smoothstep(0.18, 0.72, t) : t;
        const x = lerp(a.x, b.x, t);
        const z = lerp(a.z, b.z, t);
        const y = lerp(a.waterY, b.waterY, elevT);
        const halfW = lerp(a.halfWidth, b.halfWidth, t) * 0.9;
        samples.push({
          x,
          z,
          y,
          halfW,
          isRapid: isWaterfallSeg || drop / (segLen || 1) > 0.08,
          distAlong: distAlong + segLen * t,
        });
      }
      distAlong += segLen;
    }

    const fracs = [-0.95, -0.5, 0, 0.5, 0.95];
    for (let i = 0; i < samples.length; i++) {
      const cur = samples[i];
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(samples.length - 1, i + 1)];
      const tx = next.x - prev.x;
      const tz = next.z - prev.z;
      const tLen = Math.hypot(tx, tz) || 1;
      const nx = -tz / tLen;
      const nz = tx / tLen;

      for (let fIdx = 0; fIdx < fracs.length; fIdx++) {
        const frac = fracs[fIdx];
        const vx = cur.x + nx * cur.halfW * frac;
        const vz = cur.z + nz * cur.halfW * frac;
        const terrH = sampleWorldHeight(vx, vz);
        const vy = cur.y;
        const depth = Math.max(0, vy - terrH);
        const edgeFade = 1 - Math.abs(frac);
        const bankClipAlpha = terrH > vy + 0.12 ? 0 : 1;

        positions.push(vx, vy, vz);
        normals.push(0, 1, 0);
        uvs.push((frac + 1) * 0.5, cur.distAlong * 0.06);
        depths.push(depth);

        const foam = cur.isRapid ? 0.62 : edgeFade < 0.25 ? 0.24 : 0.05;
        const r = lerp(0.14, 0.85, foam);
        const g = lerp(0.55, 0.94, foam);
        const b = lerp(0.66, 0.97, foam);
        const a = clamp((0.46 + edgeFade * 0.46) * bankClipAlpha, 0, 0.92);
        colors.push(r, g, b, a);
      }
    }

    const rowWidth = fracs.length;
    for (let i = 0; i < samples.length - 1; i++) {
      const r0 = vertexOffset + i * rowWidth;
      const r1 = vertexOffset + (i + 1) * rowWidth;
      for (let c = 0; c < rowWidth - 1; c++) {
        const a = r0 + c;
        const b = a + 1;
        const cVert = r1 + c;
        const d = cVert + 1;
        indices.push(a, b, cVert, b, d, cVert);
      }
    }

    vertexOffset += samples.length * rowWidth;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geo.setAttribute('aWaterDepth', new THREE.Float32BufferAttribute(depths, 1));
  geo.setIndex(indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds arched parabolic waterfall cascade curtains & plunge pool foam rings
 * aligned precisely to WATERFALL_DROPS lip and pool coordinates.
 */
function buildWaterfallCurtainsGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  let vertOffset = 0;

  for (const wf of WATERFALL_DROPS) {
    const dx = wf.pool.x - wf.lip.x;
    const dz = wf.pool.z - wf.lip.z;
    const horizDist = Math.hypot(dx, dz) || 1;
    const ux = dx / horizDist;
    const uz = dz / horizDist;
    const nx = -uz;
    const nz = ux;

    const vSegs = 14;
    const uSegs = 6;
    const cols = uSegs + 1;

    const curtainForwardReach = Math.min(horizDist * 0.78, 34);

    for (let iv = 0; iv <= vSegs; iv++) {
      const vt = iv / vSegs;
      const forwardFrac = Math.pow(vt, 0.58) * curtainForwardReach;
      const dropFrac = Math.pow(vt, 1.55);
      const cy = lerp(wf.topY + 0.15, wf.bottomY - 0.5, dropFrac);
      const cx = wf.lip.x + ux * forwardFrac;
      const cz = wf.lip.z + uz * forwardFrac;
      const halfW = wf.width * (0.5 + vt * 0.24);

      for (let iu = 0; iu <= uSegs; iu++) {
        const ut = (iu / uSegs) * 2 - 1;
        const archBow = (1 - ut * ut) * 1.4;
        const wx = cx + nx * ut * halfW + ux * archBow;
        const wz = cz + nz * ut * halfW + uz * archBow;

        positions.push(wx, cy, wz);
        uvs.push(iu / uSegs, vt * 2.5);

        const edgeSoft = 1 - Math.pow(Math.abs(ut), 3.0);
        const crestWhite = smoothstep(0.05, 0.45, vt);
        const r = lerp(0.68, 0.94, crestWhite);
        const g = lerp(0.88, 0.98, crestWhite);
        const b = 1.0;
        const alpha = clamp((0.55 + crestWhite * 0.35) * edgeSoft, 0.12, 0.92);
        colors.push(r, g, b, alpha);
      }
    }

    for (let iv = 0; iv < vSegs; iv++) {
      for (let iu = 0; iu < uSegs; iu++) {
        const a = vertOffset + iv * cols + iu;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    vertOffset += (vSegs + 1) * cols;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export class WaterSystem {
  public readonly group = new THREE.Group();

  private readonly normalTexture: THREE.DataTexture;
  private readonly mistTexture: THREE.Texture;
  private readonly sharedUniforms: SharedWaterUniforms;

  private readonly oceanMaterial: THREE.ShaderMaterial;
  private readonly lakeMaterial: THREE.ShaderMaterial;
  private readonly riverMaterial: THREE.ShaderMaterial;
  private readonly waterfallMaterial: THREE.ShaderMaterial;
  private readonly poolFoamMaterial: THREE.MeshBasicMaterial;
  private readonly mistMaterial: THREE.MeshBasicMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly mistMeshes: THREE.Mesh[] = [];
  private disposed = false;

  constructor(
    quality: QualityProfile,
    maxAnisotropy: number,
    config?: Partial<WorldConfig>,
  ) {
    this.group.name = 'FixedIslandWaterSystem';

    this.normalTexture = createWaterNormalTexture(maxAnisotropy);
    this.mistTexture = createSoftMistTexture();

    this.sharedUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.42, 0.74, 0.52).normalize() },
      uFogColor: { value: new THREE.Color(0xd2e2ea) },
      uFogDensity: { value: quality.fogDensity },
      uCameraSubmerged: { value: 0 },
    };

    if (
      typeof config?.sunAzimuth === 'number' &&
      typeof config?.sunElevation === 'number'
    ) {
      this.setSunDirection(config.sunAzimuth, config.sunElevation);
    }

    this.oceanMaterial = createRealisticWaterMaterial(
      'ocean',
      this.normalTexture,
      this.sharedUniforms,
    );
    this.lakeMaterial = createRealisticWaterMaterial(
      'lake',
      this.normalTexture,
      this.sharedUniforms,
    );
    this.riverMaterial = createRealisticWaterMaterial(
      'river',
      this.normalTexture,
      this.sharedUniforms,
    );
    this.waterfallMaterial = createWaterfallCurtainMaterial(
      this.normalTexture,
      this.mistTexture,
      this.sharedUniforms,
    );

    this.poolFoamMaterial = new THREE.MeshBasicMaterial({
      map: this.mistTexture,
      color: 0xeaf8ff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });

    this.mistMaterial = new THREE.MeshBasicMaterial({
      map: this.mistTexture,
      color: 0xf0f8ff,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // 1. Ocean & shallow coastal bay water
    const oceanSegs = quality.lodSegments[0] >= 48 ? 128 : 92;
    const oceanGeo = buildOceanGeometry(oceanSegs);
    this.geometries.push(oceanGeo);
    const oceanMesh = new THREE.Mesh(oceanGeo, this.oceanMaterial);
    oceanMesh.name = 'IslandOceanMesh';
    oceanMesh.renderOrder = 1;
    oceanMesh.matrixAutoUpdate = false;
    oceanMesh.updateMatrix();
    this.group.add(oceanMesh);

    // 2. Central Freshwater Lake (Y = 54 m)
    const lakeGeo = buildCentralLakeGeometry();
    this.geometries.push(lakeGeo);
    const lakeMesh = new THREE.Mesh(lakeGeo, this.lakeMaterial);
    lakeMesh.name = 'CentralLakeMesh';
    lakeMesh.renderOrder = 2;
    lakeMesh.matrixAutoUpdate = false;
    lakeMesh.updateMatrix();
    this.group.add(lakeMesh);

    // 3. Six Monotonic Waterways & Tributaries
    const riverGeo = buildWaterwaysGeometry();
    this.geometries.push(riverGeo);
    const riverMesh = new THREE.Mesh(riverGeo, this.riverMaterial);
    riverMesh.name = 'WaterwaysRibbonMesh';
    riverMesh.renderOrder = 2;
    riverMesh.matrixAutoUpdate = false;
    riverMesh.updateMatrix();
    this.group.add(riverMesh);

    // 4. Four Waterfall Drops + Plunge Pool Splash Discs + Mist Cards
    const wfGeo = buildWaterfallCurtainsGeometry();
    this.geometries.push(wfGeo);
    const wfMesh = new THREE.Mesh(wfGeo, this.waterfallMaterial);
    wfMesh.name = 'WaterfallCascadesMesh';
    wfMesh.renderOrder = 3;
    wfMesh.matrixAutoUpdate = false;
    wfMesh.updateMatrix();
    this.group.add(wfMesh);

    for (const wf of WATERFALL_DROPS) {
      const poolGeo = new THREE.CircleGeometry(wf.poolRadius * 0.78, 24);
      poolGeo.rotateX(-Math.PI / 2);
      this.geometries.push(poolGeo);
      const poolMesh = new THREE.Mesh(poolGeo, this.poolFoamMaterial);
      poolMesh.position.set(wf.pool.x, wf.bottomY + 0.08, wf.pool.z);
      poolMesh.renderOrder = 3;
      poolMesh.matrixAutoUpdate = false;
      poolMesh.updateMatrix();
      this.group.add(poolMesh);

      const mistW = wf.width * 1.9;
      const mistH = Math.min(26, Math.max(12, (wf.topY - wf.bottomY) * 0.42));
      const mistGeo = new THREE.PlaneGeometry(mistW, mistH);
      this.geometries.push(mistGeo);

      for (let m = 0; m < 2; m++) {
        const mistCard = new THREE.Mesh(mistGeo, this.mistMaterial);
        mistCard.position.set(
          wf.pool.x,
          wf.bottomY + mistH * 0.35,
          wf.pool.z,
        );
        mistCard.rotation.y = m === 0 ? 0.35 : Math.PI * 0.5 + 0.35;
        mistCard.renderOrder = 4;
        this.group.add(mistCard);
        this.mistMeshes.push(mistCard);
      }
    }
  }

  public setSunDirection(azimuthDeg: number, elevationDeg: number): void {
    const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
    const theta = THREE.MathUtils.degToRad(azimuthDeg);
    this.sharedUniforms.uSunDir.value.setFromSphericalCoords(1, phi, theta).normalize();
  }

  public update(
    elapsedSec: number,
    fogColor?: THREE.Color,
    fogDensity?: number,
    cameraSubmerged = 0,
  ): void {
    if (this.disposed) return;
    this.sharedUniforms.uTime.value = elapsedSec;
    if (fogColor) this.sharedUniforms.uFogColor.value.copy(fogColor);
    if (typeof fogDensity === 'number') {
      this.sharedUniforms.uFogDensity.value = fogDensity;
    }
    this.sharedUniforms.uCameraSubmerged.value = cameraSubmerged;
    this.mistMaterial.opacity = 0.36 + Math.sin(elapsedSec * 1.6) * 0.06;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.group.clear();
    for (const geo of this.geometries) {
      geo.dispose();
    }
    this.geometries.length = 0;
    this.mistMeshes.length = 0;

    this.oceanMaterial.dispose();
    this.lakeMaterial.dispose();
    this.riverMaterial.dispose();
    this.waterfallMaterial.dispose();
    this.poolFoamMaterial.dispose();
    this.mistMaterial.dispose();

    this.normalTexture.dispose();
    this.mistTexture.dispose();
  }
}
