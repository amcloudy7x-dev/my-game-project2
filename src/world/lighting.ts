import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { QualityProfile, WorldConfig } from './types';

export class WorldLightingSystem {
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly skyDome: THREE.Mesh;
  public readonly currentFogColor: THREE.Color;
  public currentFogDensity: number;
  private readonly envTarget: THREE.WebGLRenderTarget;
  private readonly sunOffset = new THREE.Vector3();
  private readonly skyGeo: THREE.SphereGeometry;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly sceneRef: THREE.Scene;
  private readonly baseFogColor: THREE.Color;
  private readonly baseFogDensity: number;
  private readonly uwShallowColor = new THREE.Color(0x0d5364);
  private readonly uwDeepColor = new THREE.Color(0x042331);
  private readonly uwTintScratch = new THREE.Color();
  private readonly daySkyColor = new THREE.Color(0xd4ebff);
  private readonly dayGroundColor = new THREE.Color(0x4c5d3d);
  private readonly uwSkyColor = new THREE.Color(0x2d879b);
  private readonly uwGroundColor = new THREE.Color(0x082834);
  private readonly daySunColor = new THREE.Color(0xfff4de);
  private readonly uwSunColor = new THREE.Color(0x5ec6d8);

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    config: WorldConfig,
    quality: QualityProfile,
  ) {
    const horizonHex = 0xd2e2ea;
    this.sceneRef = scene;
    this.baseFogColor = new THREE.Color(horizonHex);
    this.baseFogDensity = quality.fogDensity;
    this.currentFogColor = this.baseFogColor.clone();
    this.currentFogDensity = this.baseFogDensity;

    scene.background = this.currentFogColor;
    scene.fog = new THREE.FogExp2(horizonHex, quality.fogDensity);

    // Procedural daylight PBR environment map
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    this.envTarget = pmrem.fromScene(room, 0.04);
    scene.environment = this.envTarget.texture;
    room.dispose();
    pmrem.dispose();

    // Large procedural sky dome enclosing the 4 km x 4 km island without clipping distant peaks
    this.skyGeo = new THREE.SphereGeometry(3600, 28, 18);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x4d8ec9) },
        midColor: { value: new THREE.Color(0x94c3e4) },
        horizonColor: { value: new THREE.Color(horizonHex) },
      },
      vertexShader: `
        varying vec3 vWorldPosition;
        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPosition.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPosition;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        varying vec3 vWorldPosition;
        void main() {
          float h = normalize(vWorldPosition - cameraPosition).y;
          float t1 = smoothstep(-0.04, 0.22, h);
          float t2 = smoothstep(0.16, 0.76, h);
          vec3 col = mix(horizonColor, midColor, t1);
          col = mix(col, topColor, t2);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(this.skyGeo, this.skyMat);
    this.skyDome.frustumCulled = false;
    scene.add(this.skyDome);

    // Hemisphere sky/ground bounce light
    this.hemiLight = new THREE.HemisphereLight(0xd4ebff, 0x4c5d3d, 0.78);
    this.hemiLight.position.set(0, 250, 0);
    scene.add(this.hemiLight);

    // Directional sunlight with player-following shadow frustum
    this.sunLight = new THREE.DirectionalLight(0xfff4de, 1.82);
    this.sunLight.castShadow = quality.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(
      quality.shadowMapSize,
      quality.shadowMapSize,
    );
    const shadowHalf = 62;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 260;
    this.sunLight.shadow.camera.left = -shadowHalf;
    this.sunLight.shadow.camera.right = shadowHalf;
    this.sunLight.shadow.camera.top = shadowHalf;
    this.sunLight.shadow.camera.bottom = -shadowHalf;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.035;

    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.setSunDirection(config.sunAzimuth, config.sunElevation);
  }

  public setSunDirection(azimuthDeg: number, elevationDeg: number): void {
    const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
    const theta = THREE.MathUtils.degToRad(azimuthDeg);
    const dist = 120;

    this.sunOffset.setFromSphericalCoords(dist, phi, theta);
    this.sunLight.position.copy(this.sunOffset);
  }

  public updateFollow(playerPos: THREE.Vector3): void {
    this.skyDome.position.copy(playerPos);
    this.sunLight.target.position.set(playerPos.x, playerPos.y, playerPos.z);
    this.sunLight.position.copy(playerPos).add(this.sunOffset);
    this.sunLight.target.updateMatrixWorld();
  }

  public updateWaterAtmosphere(
    submersionBlend: number,
    cameraDepth: number,
    renderer: THREE.WebGLRenderer,
  ): void {
    const b = THREE.MathUtils.clamp(submersionBlend, 0, 1);
    const depthT = THREE.MathUtils.clamp(cameraDepth / 18, 0, 1);

    this.uwTintScratch.copy(this.uwShallowColor).lerp(this.uwDeepColor, depthT);
    this.currentFogColor.copy(this.baseFogColor).lerp(this.uwTintScratch, b);

    const uwFogDensity = THREE.MathUtils.lerp(0.024, 0.044, depthT);
    this.currentFogDensity = THREE.MathUtils.lerp(
      this.baseFogDensity,
      uwFogDensity,
      b,
    );

    const fog = this.sceneRef.fog;
    if (fog instanceof THREE.FogExp2) {
      fog.color.copy(this.currentFogColor);
      fog.density = this.currentFogDensity;
    }

    this.skyDome.visible = b < 0.08;
    this.hemiLight.color.copy(this.daySkyColor).lerp(this.uwSkyColor, b);
    this.hemiLight.groundColor.copy(this.dayGroundColor).lerp(this.uwGroundColor, b);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.78, 0.62 - depthT * 0.16, b);

    this.sunLight.color.copy(this.daySunColor).lerp(this.uwSunColor, b);
    this.sunLight.intensity = THREE.MathUtils.lerp(1.82, 0.86 - depthT * 0.34, b);
    renderer.toneMappingExposure = THREE.MathUtils.lerp(0.98, 0.86, b);
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.skyDome);
    scene.remove(this.hemiLight);
    scene.remove(this.sunLight);
    scene.remove(this.sunLight.target);
    this.skyGeo.dispose();
    this.skyMat.dispose();
    this.envTarget.dispose();
  }
}
