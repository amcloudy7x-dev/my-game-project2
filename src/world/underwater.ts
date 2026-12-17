import * as THREE from 'three';
import { createRng } from './noise';
import type { QualityProfile } from './types';
import { queryWaterSurfaceAt, type WaterBodyType } from './water';

export interface CameraSubmersionState {
  isSubmerged: boolean;
  submersionBlend: number;
  cameraDepth: number;
  surfaceY: number | null;
  bodyType: WaterBodyType | null;
}

const ENTER_SUBMERGE_DEPTH = 0.04;
const EXIT_SUBMERGE_CLEARANCE = 0.07;

/**
 * Evaluates camera-only underwater submersion with wave-chop hysteresis so surface
 * ripples never cause rapid dry/underwater visual flickering.
 */
export function evaluateCameraSubmersion(
  wasSubmerged: boolean,
  prevBlend: number,
  cameraY: number,
  surfaceY: number | null,
  bodyType: WaterBodyType | null,
  delta: number,
): CameraSubmersionState {
  let isSubmerged = false;
  let cameraDepth = 0;

  if (surfaceY !== null) {
    const rawDepth = surfaceY - cameraY;
    if (wasSubmerged) {
      isSubmerged = rawDepth > -EXIT_SUBMERGE_CLEARANCE;
    } else {
      isSubmerged = rawDepth > ENTER_SUBMERGE_DEPTH;
    }
    cameraDepth = Math.max(0, rawDepth);
  }

  const targetBlend = isSubmerged ? 1 : 0;
  const speed = isSubmerged ? 26 : 12;
  const alpha = 1 - Math.exp(-speed * Math.max(delta, 0.001));
  let submersionBlend = prevBlend + (targetBlend - prevBlend) * alpha;
  if (isSubmerged && cameraDepth > 0.08) {
    submersionBlend = Math.max(submersionBlend, Math.min(1, 0.55 + cameraDepth * 1.4));
  }

  return {
    isSubmerged,
    submersionBlend:
      submersionBlend < 0.004 ? 0 : submersionBlend > 0.996 ? 1 : submersionBlend,
    cameraDepth: isSubmerged ? cameraDepth : 0,
    surfaceY,
    bodyType,
  };
}

/**
 * GPU-driven underwater visual atmosphere:
 * - Volumetric animated sunlight ray shafts anchored around submerged camera
 * - Infinite GPU-wrapped marine silt & rising micro-bubbles (zero per-frame allocations)
 */
export class UnderwaterEffectsSystem {
  public readonly group = new THREE.Group();

  private readonly rayGeo: THREE.CylinderGeometry;
  private readonly rayMat: THREE.ShaderMaterial;
  private readonly rayOffsets: Array<{ x: number; z: number; phase: number; tiltX: number; tiltZ: number }> = [];
  private readonly rayMeshes: THREE.Mesh[] = [];

  private readonly particleGeo: THREE.BufferGeometry;
  private readonly particleMat: THREE.ShaderMaterial;
  private readonly particlePoints: THREE.Points;

  private isSubmerged = false;
  private submersionBlend = 0;
  private disposed = false;

  constructor(quality: QualityProfile) {
    this.group.name = 'UnderwaterAtmosphereEffects';
    this.group.visible = false;

    const rng = createRng(9907);

    // 1. Volumetric-style underwater sun ray shafts
    this.rayGeo = new THREE.CylinderGeometry(0.42, 2.35, 22, 10, 1, true);
    this.rayMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        void main() {
          vec3 V = normalize(cameraPosition - vWorldPos);
          float edgeSoft = pow(abs(dot(normalize(vWorldNormal), V)), 1.45);
          float vertFade = smoothstep(0.0, 0.50, vUv.y) * smoothstep(1.0, 0.68, vUv.y);
          float shimmer = 0.68 + 0.32 * sin(vUv.x * 18.84 + uTime * 1.15);
          float a = edgeSoft * vertFade * shimmer * uOpacity * 0.14;
          vec3 col = vec3(0.42, 0.88, 0.96);
          gl_FragColor = vec4(col, a);
        }
      `,
    });

    const rayCount = quality.densityScale >= 0.8 ? 14 : 8;
    for (let i = 0; i < rayCount; i++) {
      const ang = (i / rayCount) * Math.PI * 2 + rng() * 0.4;
      const dist = 3.5 + rng() * 14.5;
      const mesh = new THREE.Mesh(this.rayGeo, this.rayMat);
      const scale = 0.75 + rng() * 0.75;
      mesh.scale.set(scale, 1, scale);
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.rayMeshes.push(mesh);
      this.rayOffsets.push({
        x: Math.cos(ang) * dist,
        z: Math.sin(ang) * dist,
        phase: rng() * Math.PI * 2,
        tiltX: 0.16 + (rng() - 0.5) * 0.08,
        tiltZ: -0.14 + (rng() - 0.5) * 0.08,
      });
    }

    // 2. GPU-wrapped floating marine particulates & rising bubbles
    const pCount = quality.densityScale >= 0.8 ? 420 : 220;
    const pOffsets = new Float32Array(pCount * 3);
    const pSeeds = new Float32Array(pCount * 2); // x=kind (0 silt, 1 bubble), y=phase

    for (let i = 0; i < pCount; i++) {
      pOffsets[i * 3] = (rng() - 0.5) * 28;
      pOffsets[i * 3 + 1] = (rng() - 0.5) * 16;
      pOffsets[i * 3 + 2] = (rng() - 0.5) * 28;
      pSeeds[i * 2] = rng() > 0.74 ? 1.0 : 0.0;
      pSeeds[i * 2 + 1] = rng() * Math.PI * 2;
    }

    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(pOffsets, 3));
    this.particleGeo.setAttribute('aSeed', new THREE.BufferAttribute(pSeeds, 2));

    this.particleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uCameraPos: { value: new THREE.Vector3() },
        uSurfaceY: { value: 0 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uCameraPos;
        uniform float uSurfaceY;
        attribute vec2 aSeed;
        varying float vKind;
        varying float vAlpha;

        void main() {
          vKind = aSeed.x;
          float phase = aSeed.y;
          vec3 boxSize = vec3(28.0, 16.0, 28.0);

          vec3 p = position;
          p.x += sin(uTime * 0.45 + phase) * 0.65;
          p.z += cos(uTime * 0.38 + phase * 1.3) * 0.65;
          p.y += uTime * mix(0.18, 1.35, vKind);

          // Wrap seamlessly inside box centered on camera
          vec3 rel = mod(p - uCameraPos + boxSize * 0.5, boxSize) - boxSize * 0.5;
          vec3 wp = uCameraPos + rel;

          // Fade cleanly before breaking above water surface
          vAlpha = smoothstep(uSurfaceY - 0.06, uSurfaceY - 0.65, wp.y);

          vec4 mv = modelViewMatrix * vec4(wp, 1.0);
          gl_Position = projectionMatrix * mv;
          float baseSize = mix(18.0, 32.0, vKind);
          gl_PointSize = clamp(baseSize / max(-mv.z, 0.8), 1.5, 9.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying float vKind;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r = length(c);
          if (r > 0.5) discard;
          float soft = smoothstep(0.5, 0.08, r);
          float rim = vKind > 0.5 ? smoothstep(0.14, 0.42, r) * 0.65 + 0.35 : 1.0;
          vec3 col = mix(vec3(0.45, 0.78, 0.84), vec3(0.84, 0.98, 1.0), vKind);
          gl_FragColor = vec4(col, soft * rim * vAlpha * uOpacity * mix(0.42, 0.68, vKind));
        }
      `,
    });

    this.particlePoints = new THREE.Points(this.particleGeo, this.particleMat);
    this.particlePoints.name = 'UnderwaterParticlesAndBubbles';
    this.particlePoints.frustumCulled = false;
    this.particlePoints.renderOrder = 6;
    this.group.add(this.particlePoints);
  }

  public update(
    delta: number,
    elapsedSec: number,
    cameraPos: THREE.Vector3,
  ): CameraSubmersionState {
    if (this.disposed) {
      return {
        isSubmerged: false,
        submersionBlend: 0,
        cameraDepth: 0,
        surfaceY: null,
        bodyType: null,
      };
    }

    const q = queryWaterSurfaceAt(cameraPos.x, cameraPos.z, elapsedSec);
    const state = evaluateCameraSubmersion(
      this.isSubmerged,
      this.submersionBlend,
      cameraPos.y,
      q.surfaceY,
      q.bodyType,
      delta,
    );

    this.isSubmerged = state.isSubmerged;
    this.submersionBlend = state.submersionBlend;

    const showEffects = state.submersionBlend > 0.01 && q.surfaceY !== null;
    this.group.visible = showEffects;

    if (showEffects && q.surfaceY !== null) {
      const depthFade = Math.exp(-state.cameraDepth * 0.045);
      this.rayMat.uniforms.uTime.value = elapsedSec;
      this.rayMat.uniforms.uOpacity.value = state.submersionBlend * depthFade;

      for (let i = 0; i < this.rayMeshes.length; i++) {
        const ro = this.rayOffsets[i];
        const m = this.rayMeshes[i];
        m.position.set(
          cameraPos.x + ro.x + Math.sin(elapsedSec * 0.25 + ro.phase) * 0.9,
          q.surfaceY - 10.5,
          cameraPos.z + ro.z + Math.cos(elapsedSec * 0.21 + ro.phase) * 0.9,
        );
        m.rotation.set(ro.tiltX, elapsedSec * 0.03 + ro.phase, ro.tiltZ);
      }

      this.particleMat.uniforms.uTime.value = elapsedSec;
      this.particleMat.uniforms.uOpacity.value = state.submersionBlend;
      this.particleMat.uniforms.uCameraPos.value.copy(cameraPos);
      this.particleMat.uniforms.uSurfaceY.value = q.surfaceY;
    }

    return state;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.clear();
    this.rayGeo.dispose();
    this.rayMat.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
  }
}
