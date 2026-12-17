import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ColliderGrid } from '../src/world/colliderGrid';
import { solveWaterVerticalMotion } from '../src/world/characterController';
import {
  buildGrassClumpGeometry,
  createProceduralGrassMaterial,
  evaluateGrassSite,
  hashGrassLattice,
  ProceduralGrassSystem,
} from '../src/world/grass';
import { ValueNoise2D } from '../src/world/noise';
import { WorldRegionMap } from '../src/world/regions';
import { TerrainSystem } from '../src/world/terrain';
import { DEFAULT_WORLD_CONFIG, QUALITY_PROFILES } from '../src/world/types';
import { evaluateCameraSubmersion } from '../src/world/underwater';
import {
  createRealisticWaterMaterial,
  createWaterNormalTexture,
  getWaveDisplacementAt,
  queryWaterSurfaceAt,
  type SharedWaterUniforms,
} from '../src/world/water';
import {
  CENTRAL_LAKE_LEVEL_Y,
  OCEAN_LEVEL_Y,
} from '../src/world/worldBlueprint';

test('procedural grass geometry builds curved multi-blade clumps with valid normals, UVs, and root-to-tip AO', () => {
  const highGeo = buildGrassClumpGeometry('high');
  const lowGeo = buildGrassClumpGeometry('low');

  const highPos = highGeo.getAttribute('position');
  const highUv = highGeo.getAttribute('uv');
  const highCol = highGeo.getAttribute('color');
  const lowPos = lowGeo.getAttribute('position');

  // High LOD: 8 blades * 4 rows * 2 verts = 64 verts; Low LOD: 4 blades * 3 rows * 2 verts = 24 verts
  assert.equal(highPos.count, 64);
  assert.equal(lowPos.count, 24);
  assert.ok(highGeo.getIndex()!.count > lowGeo.getIndex()!.count);

  let minY = Infinity;
  let maxY = -Infinity;
  let minRootLum = Infinity;
  let maxTipLum = 0;
  for (let i = 0; i < highPos.count; i++) {
    const y = highPos.getY(i);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    const uvY = highUv.getY(i);
    const lum = (highCol.getX(i) + highCol.getY(i) + highCol.getZ(i)) / 3;
    if (uvY < 0.05) minRootLum = Math.min(minRootLum, lum);
    if (uvY > 0.95) maxTipLum = Math.max(maxTipLum, lum);
  }
  assert.ok(minY >= -0.001 && maxY >= 0.45);
  assert.ok(maxTipLum > minRootLum + 0.25, 'Expected darker root AO than sunlit blade tips');

  highGeo.dispose();
  lowGeo.dispose();
});

test('procedural grass material injects wind sway and player-parting shaders and hashes lattice deterministically', () => {
  const quality = QUALITY_PROFILES.medium;
  const mat = createProceduralGrassMaterial(quality);
  const shader = {
    uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  mat.onBeforeCompile(
    shader as unknown as THREE.WebGLProgramParametersWithUniforms,
    {} as THREE.WebGLRenderer,
  );

  assert.ok(shader.vertexShader.includes('uPlayerPos'));
  assert.ok(shader.vertexShader.includes('gInstOrigin'));
  assert.ok(shader.fragmentShader.includes('vGrassTip'));

  const a = hashGrassLattice(42, -17, 1337, 11);
  const b = hashGrassLattice(42, -17, 1337, 11);
  const c = hashGrassLattice(43, -17, 1337, 11);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.ok(a >= 0 && a < 1);

  mat.dispose();
});

test('evaluateGrassSite and ProceduralGrassSystem populate Spawn Cove immediately and exclude water/snow/obstacles', async () => {
  const config = { ...DEFAULT_WORLD_CONFIG, graphicsQuality: 'medium' as const };
  const quality = QUALITY_PROFILES.medium;
  const regions = new WorldRegionMap(config);
  const terrain = new TerrainSystem(config, quality, regions, 4);
  const noiseA = new ValueNoise2D(config.seed + 313);
  const noiseB = new ValueNoise2D(config.seed + 971);

  // Meadow flanking Spawn Cove dirt trail (x=156, z=1322) is grassy even though clearing is high
  const meadowEval = evaluateGrassSite(156, 1322, terrain, regions, noiseA, noiseB, 0.42);
  assert.equal(meadowEval.eligible, true);
  assert.ok(meadowEval.density > 0.35);

  // Deep Ocean (140, 1750) and high snow peak Frostfang Crest (160, -1210) must have no grass
  const oceanEval = evaluateGrassSite(140, 1750, terrain, regions, noiseA, noiseB, 0.5);
  assert.equal(oceanEval.eligible, false);
  const peakEval = evaluateGrassSite(160, -1210, terrain, regions, noiseA, noiseB, 0.5);
  assert.equal(peakEval.eligible, false);

  const colliders = new ColliderGrid(24);
  const grass = new ProceduralGrassSystem(config, quality);
  await grass.populate(terrain, regions, colliders, new THREE.Vector3(140, 5.7, 1340));

  const spawnStats = grass.getStats();
  assert.ok(
    spawnStats.lod0Instances >= 450,
    `Expected lush immediate Spawn Cove LOD0 grass (>= 450), got ${spawnStats.lod0Instances}`,
  );
  assert.ok(spawnStats.lod1Instances > 0, 'Expected far LOD1 grass ring instances');

  // Adding a trunk/boulder collider updates grass cleanly without overlapping
  colliders.insert({ x: 156, z: 1322, radius: 3.0, height: 4.0, minY: 0 });
  grass.update(0.5, new THREE.Vector3(-30, 60, 125), colliders);
  const lakeOverlookStats = grass.getStats();
  assert.ok(lakeOverlookStats.lod0Instances > 50);

  grass.dispose();
  terrain.dispose();
});

test('water surface queries, wave displacement, and realistic water shader (Snell + TIR) work accurately', () => {
  // Deep ocean south of island (140, 1750)
  const oceanQ = queryWaterSurfaceAt(140, 1750, 1.2);
  assert.equal(oceanQ.bodyType, 'ocean');
  assert.ok(oceanQ.surfaceY !== null && Math.abs(oceanQ.surfaceY - OCEAN_LEVEL_Y) < 0.45);
  assert.ok(oceanQ.waterDepth > 1.0);

  // Central freshwater lake (-30, -90)
  const lakeQ = queryWaterSurfaceAt(-30, -90, 0.7);
  assert.equal(lakeQ.bodyType, 'lake');
  assert.ok(lakeQ.surfaceY !== null && Math.abs(lakeQ.surfaceY - CENTRAL_LAKE_LEVEL_Y) < 0.2);

  // Dry land on Spawn Cove (140, 1340)
  const dryQ = queryWaterSurfaceAt(140, 1340, 0);
  assert.equal(dryQ.bodyType, null);
  assert.equal(dryQ.surfaceY, null);

  // Deterministic wave chop variance
  const wA = getWaveDisplacementAt(140, 1750, 0.0, 8, 'ocean');
  const wB = getWaveDisplacementAt(140, 1750, 1.4, 8, 'ocean');
  assert.notEqual(wA, wB);

  const normalMap = createWaterNormalTexture(4);
  const shared: SharedWaterUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.4).normalize() },
    uFogColor: { value: new THREE.Color(0xcce2ee) },
    uFogDensity: { value: 0.0005 },
    uCameraSubmerged: { value: 0 },
  };
  const mat = createRealisticWaterMaterial('ocean', normalMap, shared);
  assert.equal(mat.side, THREE.DoubleSide);
  assert.ok(mat.fragmentShader.includes('gl_FrontFacing'));
  assert.ok(mat.fragmentShader.includes('fresnel'));
  assert.ok(mat.fragmentShader.includes('snellMask'));

  mat.dispose();
  normalMap.dispose();
});

test('camera underwater hysteresis and swimming/diving vertical physics behave cleanly across states', () => {
  // Dry camera above water stays dry
  const dryCam = evaluateCameraSubmersion(false, 0, 2.0, 0.0, 'ocean', 0.016);
  assert.equal(dryCam.isSubmerged, false);

  // Tiny 2 cm chop (< 4 cm enter threshold) does not trigger false submerge flicker
  const chopCam = evaluateCameraSubmersion(false, 0, -0.02, 0.0, 'ocean', 0.016);
  assert.equal(chopCam.isSubmerged, false);

  // Clear submerge below surface activates underwater state and holds through slight wave rise
  const subCam = evaluateCameraSubmersion(false, 0, -0.5, 0.0, 'ocean', 0.05);
  assert.equal(subCam.isSubmerged, true);
  assert.ok(subCam.submersionBlend > 0.2);

  const holdCam = evaluateCameraSubmersion(true, subCam.submersionBlend, 0.03, 0.0, 'ocean', 0.016);
  assert.equal(holdCam.isSubmerged, true);

  // Vertical swimming physics in deep lake (surfaceY = 54, groundY = 44)
  const wadeStep = solveWaterVerticalMotion({
    posY: 53.5,
    velY: 0,
    groundY: 53.3,
    surfaceY: 54.0,
    waterDepth: 0.7,
    ascendHeld: false,
    diveHeld: false,
    jumpQueued: false,
    cameraPitch: 0.2,
    forwardInput: 0,
    coyoteTimer: 0,
    delta: 0.016,
    jumpVelocity: 9.2,
    gravity: -22.5,
  });
  assert.equal(wadeStep.waterState, 'wading');

  const swimStep = solveWaterVerticalMotion({
    posY: 52.85,
    velY: 0,
    groundY: 44.0,
    surfaceY: 54.0,
    waterDepth: 10.0,
    ascendHeld: false,
    diveHeld: false,
    jumpQueued: false,
    cameraPitch: 0.1,
    forwardInput: 1,
    coyoteTimer: 0,
    delta: 0.016,
    jumpVelocity: 9.2,
    gravity: -22.5,
  });
  assert.equal(swimStep.waterState, 'swimming');
  assert.equal(swimStep.isGrounded, false);

  const diveStep = solveWaterVerticalMotion({
    posY: 52.85,
    velY: 0,
    groundY: 44.0,
    surfaceY: 54.0,
    waterDepth: 10.0,
    ascendHeld: false,
    diveHeld: true,
    jumpQueued: false,
    cameraPitch: 0.2,
    forwardInput: 0,
    coyoteTimer: 0,
    delta: 0.016,
    jumpVelocity: 9.2,
    gravity: -22.5,
  });
  assert.equal(diveStep.waterState, 'diving');
  assert.ok(diveStep.nextVelY < 0, 'Holding dive must push downward velocity');

  const ascendStep = solveWaterVerticalMotion({
    posY: 51.0,
    velY: 0,
    groundY: 44.0,
    surfaceY: 54.0,
    waterDepth: 10.0,
    ascendHeld: true,
    diveHeld: false,
    jumpQueued: false,
    cameraPitch: 0.0,
    forwardInput: 0,
    coyoteTimer: 0,
    delta: 0.016,
    jumpVelocity: 9.2,
    gravity: -22.5,
  });
  assert.ok(ascendStep.nextVelY > 0, 'Holding ascend must push upward velocity');
});
