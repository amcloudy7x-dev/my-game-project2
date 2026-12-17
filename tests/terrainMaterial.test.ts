import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createProceduralTerrainMaterial,
  createProceduralTerrainTextures,
} from '../src/world/terrainMaterial';
import { WorldRegionMap } from '../src/world/regions';
import { TerrainSystem } from '../src/world/terrain';
import { DEFAULT_WORLD_CONFIG, QUALITY_PROFILES } from '../src/world/types';

test('procedural terrain textures generate seamless 512x512 RGBA data with rich channel variance', () => {
  const t0 = performance.now();
  const textures = createProceduralTerrainTextures(16);
  const elapsedMs = performance.now() - t0;

  assert.ok(elapsedMs < 3000, `Expected procedural generation < 3000ms, took ${elapsedMs.toFixed(1)}ms`);

  for (const tex of [textures.detailDataTex, textures.detailNormalTex]) {
    const img = tex.image as unknown as { data: Uint8Array; width: number; height: number };
    assert.equal(img.width, 512);
    assert.equal(img.height, 512);
    assert.equal(img.data.length, 512 * 512 * 4);
    assert.equal(tex.colorSpace, THREE.NoColorSpace);
    assert.equal(tex.wrapS, THREE.RepeatWrapping);
    assert.equal(tex.wrapT, THREE.RepeatWrapping);
    assert.equal(tex.anisotropy, 8);

    for (let ch = 0; ch < 4; ch++) {
      let minV = 255;
      let maxV = 0;
      for (let i = ch; i < img.data.length; i += 4 * 17) {
        const val = img.data[i];
        if (val < minV) minV = val;
        if (val > maxV) maxV = val;
      }
      assert.ok(maxV - minV >= 35, `Channel ${ch} has too little dynamic range (${minV}..${maxV})`);
    }
  }

  const data = (textures.detailDataTex.image as unknown as { data: Uint8Array }).data;
  let maxEdgeDiff = 0;
  for (let y = 0; y < 512; y += 8) {
    const leftIdx = (y * 512 + 0) * 4;
    const rightIdx = (y * 512 + 511) * 4;
    for (let ch = 0; ch < 3; ch++) {
      maxEdgeDiff = Math.max(maxEdgeDiff, Math.abs(data[leftIdx + ch] - data[rightIdx + ch]));
    }
  }
  assert.ok(maxEdgeDiff <= 28, `Expected smooth periodic horizontal wrap, max edge delta was ${maxEdgeDiff}`);

  textures.dispose();
});

test('procedural terrain ShaderLib.standard patches apply cleanly for island and bridge materials', () => {
  const textures = createProceduralTerrainTextures(4);

  const islandMat = createProceduralTerrainMaterial(textures);
  const bridgeMat = createProceduralTerrainMaterial(textures, { isBridge: true });

  assert.equal(islandMat.vertexColors, true);
  assert.equal(bridgeMat.vertexColors, false);
  assert.notEqual(islandMat.customProgramCacheKey(), bridgeMat.customProgramCacheKey());

  const runOnBeforeCompile = (mat: THREE.MeshStandardMaterial) => {
    const shader = {
      uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    return shader;
  };

  const islandShader = runOnBeforeCompile(islandMat);
  assert.ok(islandShader.vertexShader.includes('attribute vec4 aTerrainMeta;'));
  assert.ok(islandShader.vertexShader.includes('vec4 tWorldPos4 = modelMatrix * vec4(transformed, 1.0);'));
  assert.ok(islandShader.fragmentShader.includes('sampleDualDetail'));
  assert.ok(islandShader.fragmentShader.includes('tTriWeights'));
  assert.ok(islandShader.fragmentShader.includes('roughnessFactor = clamp(tComputedRoughness'));
  assert.ok(islandShader.fragmentShader.includes('(viewMatrix * vec4(worldPerturb, 0.0)).xyz'));

  const bridgeShader = runOnBeforeCompile(bridgeMat);
  assert.ok(bridgeShader.vertexShader.includes('#define TERRAIN_IS_BRIDGE 1'));
  assert.ok(bridgeShader.fragmentShader.includes('#define TERRAIN_IS_BRIDGE 1'));

  islandMat.dispose();
  bridgeMat.dispose();
  textures.dispose();
});

test('TerrainSystem builds 16x16 chunk grid with surface shader attributes and matching chunk boundaries', () => {
  const config = { ...DEFAULT_WORLD_CONFIG, graphicsQuality: 'medium' as const };
  const quality = QUALITY_PROFILES.medium;
  const regions = new WorldRegionMap(config);
  const terrain = new TerrainSystem(config, quality, regions, 8);

  const stats = terrain.getChunkStats();
  assert.equal(stats.totalChunks, 256);
  assert.equal(stats.gridCount, 16);

  const spawnChunk = terrain.getChunk(8, 13)!;
  assert.ok(spawnChunk);
  assert.ok(spawnChunk.geometry.getAttribute('aTerrainMeta'));
  assert.ok(spawnChunk.geometry.getAttribute('aTerrainExtra'));
  assert.ok(spawnChunk.geometry.getAttribute('color'));

  const chunkA = terrain.getChunk(8, 13)!;
  const chunkB = terrain.getChunk(9, 13)!;
  const posA = chunkA.geometry.getAttribute('position');
  const posB = chunkB.geometry.getAttribute('position');
  const colsA = chunkA.segments + 1;

  const idxA = colsA - 1;
  const idxB = 0;
  assert.ok(Math.abs(posA.getX(idxA) - posB.getX(idxB)) < 1e-4);
  assert.ok(Math.abs(posA.getY(idxA) - posB.getY(idxB)) < 1e-4);
  assert.ok(Math.abs(posA.getZ(idxA) - posB.getZ(idxB)) < 1e-4);

  terrain.dispose();
});
