import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import * as THREE from 'three';
import {
  AlertTriangle,
  ArrowLeft,
  Compass,
  Gamepad2,
  MapPin,
  RotateCcw,
  Sliders,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { thumbnailService } from '../../services/thumbnailService';
import { ThirdPersonCameraController } from '../../world/cameraController';
import {
  CharacterController,
  SPAWN_COVE_X,
  SPAWN_COVE_Z,
} from '../../world/characterController';
import { ProceduralGrassSystem } from '../../world/grass';
import { WorldLightingSystem } from '../../world/lighting';
import { WorldRegionMap } from '../../world/regions';
import { TerrainSystem } from '../../world/terrain';
import {
  DEFAULT_WORLD_CONFIG,
  QUALITY_PROFILES,
  type WorldConfig,
  type WorldLoadProgress,
} from '../../world/types';
import { UnderwaterEffectsSystem } from '../../world/underwater';
import {
  buildWorldAssetCatalog,
  VegetationSystem,
} from '../../world/vegetation';
import { WaterSystem } from '../../world/water';
import { ProceduralWaterAudio } from '../../world/waterAudio';
import { MobileControls } from './MobileControls';
import { WorldSettingsPanel } from './WorldSettingsPanel';

interface WorldViewProps {
  onExitWorld: () => void;
}

const EXPLORE_WAYPOINTS: ReadonlyArray<{
  id: string;
  label: string;
  x: number;
  z: number;
  yaw?: number;
}> = [
  { id: 'spawn-cove', label: 'Southern Spawn Cove', x: SPAWN_COVE_X, z: SPAWN_COVE_Z, yaw: 0 },
  { id: 'south-shoreline', label: 'South Beach & Ocean Swim', x: 140, z: 1476, yaw: Math.PI },
  { id: 'central-lake', label: 'Central Lake Overlook', x: -30, z: 125, yaw: 0 },
  { id: 'obsidian-grotto', label: 'Obsidian Falls & Grotto', x: -248, z: -522, yaw: 0.72 },
  { id: 'serpent-bridge', label: 'Serpent Gorge Bridge', x: -752, z: -45, yaw: 1.38 },
  { id: 'redwood-bridge', label: 'Redwood Run Bridge', x: 886, z: 80, yaw: 0.78 },
  { id: 'sunken-temple', label: 'Sunken Temple Courtyard', x: 480, z: 460, yaw: 0.2 },
  { id: 'emerald-cove', label: "Emerald Smuggler's Cove", x: 1245, z: -695, yaw: -2.1 },
  { id: 'frostfang-pass', label: 'Obsidian–Frostfang Pass', x: -250, z: -1040, yaw: 0 },
];

function detectSoftwareWebGL(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

export function WorldView({ onExitWorld }: WorldViewProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [config, setConfig] = useState<WorldConfig>(DEFAULT_WORLD_CONFIG);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [waypointsOpen, setWaypointsOpen] = useState(false);
  const [touchMode, setTouchMode] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? 'ontouchstart' in window || navigator.maxTouchPoints > 0
      : false,
  );
  const [audioMuted, setAudioMuted] = useState(false);
  const [isSwimmingTouch, setIsSwimmingTouch] = useState(false);
  const [regionLabel, setRegionLabel] = useState('Coastal Shores');
  const [coordsLabel, setCoordsLabel] = useState('140, 1340');
  const [worldError, setWorldError] = useState<string | null>(null);
  const [progress, setProgress] = useState<WorldLoadProgress>({
    stage: 'Building 4 km island terrain & water...',
    percent: 5,
    loadedAssets: 0,
    totalAssets: 1,
    instanceCount: 0,
    missingAssets: [],
    failedAssets: [],
    currentAsset: null,
    contextLost: false,
    fatalError: null,
  });

  const characterRef = useRef<CharacterController | null>(null);
  const cameraCtrlRef = useRef<ThirdPersonCameraController | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const lightingRef = useRef<WorldLightingSystem | null>(null);
  const terrainRef = useRef<TerrainSystem | null>(null);
  const regionsRef = useRef<WorldRegionMap | null>(null);
  const vegetationRef = useRef<VegetationSystem | null>(null);
  const waterRef = useRef<WaterSystem | null>(null);
  const waterAudioRef = useRef<ProceduralWaterAudio | null>(null);
  const grassRef = useRef<ProceduralGrassSystem | null>(null);
  const audioMutedRef = useRef(false);

  const handleToggleAudio = useCallback(() => {
    waterAudioRef.current?.unlock();
    setAudioMuted((prev) => {
      const next = !prev;
      audioMutedRef.current = next;
      waterAudioRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleSunChange = useCallback((azimuth: number, elevation: number) => {
    lightingRef.current?.setSunDirection(azimuth, elevation);
    waterRef.current?.setSunDirection(azimuth, elevation);
  }, []);

  const handleResetSpawn = useCallback(() => {
    if (characterRef.current && terrainRef.current && cameraCtrlRef.current) {
      characterRef.current.resetToSpawn(terrainRef.current);
      cameraCtrlRef.current.resetBehind(characterRef.current.position);
      if (cameraRef.current) {
        cameraCtrlRef.current.update(
          0.016,
          cameraRef.current,
          characterRef.current.position,
          terrainRef.current,
          vegetationRef.current?.colliderGrid ?? [],
          true,
        );
      }
      setCoordsLabel(`${SPAWN_COVE_X}, ${SPAWN_COVE_Z}`);
      if (regionsRef.current) {
        setRegionLabel(regionsRef.current.sample(SPAWN_COVE_X, SPAWN_COVE_Z).label);
      }
    }
  }, []);

  const handleSelectWaypoint = useCallback(
    (wp: (typeof EXPLORE_WAYPOINTS)[number]) => {
      setWaypointsOpen(false);
      if (!characterRef.current || !terrainRef.current || !cameraCtrlRef.current) {
        return;
      }
      // Stream immediate high-detail terrain chunks at destination before settling player
      while (terrainRef.current.update(wp.x, wp.z, 32) > 0) {
        // Ensure nearby LOD0 chunks exist instantaneously on teleport
      }
      characterRef.current.teleportTo(wp.x, wp.z, terrainRef.current);
      cameraCtrlRef.current.resetBehind(characterRef.current.position);
      if (typeof wp.yaw === 'number') {
        cameraCtrlRef.current.yaw = wp.yaw;
      }
      if (cameraRef.current) {
        cameraCtrlRef.current.update(
          0.016,
          cameraRef.current,
          characterRef.current.position,
          terrainRef.current,
          vegetationRef.current?.colliderGrid ?? [],
          true,
        );
      }
      vegetationRef.current?.updateLod(wp.x, wp.z);
      if (grassRef.current) {
        grassRef.current.update(
          0,
          characterRef.current.position,
          vegetationRef.current?.colliderGrid,
        );
      }
      lightingRef.current?.updateFollow(characterRef.current.position);
      setIsSwimmingTouch(characterRef.current.isInWater);
      cameraCtrlRef.current.setWaterMode(characterRef.current.isInWater);
      setCoordsLabel(`${Math.round(wp.x)}, ${Math.round(wp.z)}`);
      if (regionsRef.current) {
        setRegionLabel(regionsRef.current.sample(wp.x, wp.z).label);
      }
    },
    [],
  );

  // Pause offscreen gallery thumbnail rendering for the entire lifetime of WorldView
  useEffect(() => {
    thumbnailService.pause('world-view');
    return () => {
      thumbnailService.resume('world-view');
    };
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let contextLost = false;
    let appPaused = false;
    setWorldError(null);
    const isSoftwareGl = detectSoftwareWebGL();
    const isAndroidTablet =
      Capacitor.isNativePlatform() ||
      (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent));
    const quality = QUALITY_PROFILES[config.graphicsQuality];
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(58, width / height, 0.25, 4400);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl && !isAndroidTablet && config.graphicsQuality !== 'low',
      powerPreference: isAndroidTablet ? 'default' : 'high-performance',
    });
    renderer.setSize(width, height);
    const maxDpr = isAndroidTablet ? Math.min(quality.maxPixelRatio, 1.2) : quality.maxPixelRatio;
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, maxDpr),
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;
    renderer.shadowMap.enabled = !isSoftwareGl && quality.shadowsEnabled;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    // Stage 1: Fixed 4 km × 4 km 8-Biome Map, Chunked LOD Terrain & Water
    const regions = new WorldRegionMap(config);
    regionsRef.current = regions;

    const terrain = new TerrainSystem(
      config,
      quality,
      regions,
      maxAniso,
      SPAWN_COVE_X,
      SPAWN_COVE_Z,
    );
    terrainRef.current = terrain;
    scene.add(terrain.mesh);

    const water = new WaterSystem(quality, maxAniso, config);
    waterRef.current = water;
    scene.add(water.group);

    const underwater = new UnderwaterEffectsSystem(quality);
    scene.add(underwater.group);

    const waterAudio = new ProceduralWaterAudio();
    waterAudio.setMuted(audioMutedRef.current);
    waterAudioRef.current = waterAudio;

    // Stage 2: Sky, Sun & Atmospheric Fog scaled for 4 km view distances
    const lighting = new WorldLightingSystem(scene, renderer, config, quality);
    lightingRef.current = lighting;

    // Stage 3: Character Spawned at Southern Spawn Cove (140, 1340) + Third-Person Camera
    const character = new CharacterController(terrain);
    characterRef.current = character;
    scene.add(character.group);
    scene.add(character.getShadowDisc());
    lighting.updateFollow(character.position);

    const camCtrl = new ThirdPersonCameraController();
    cameraCtrlRef.current = camCtrl;
    camCtrl.update(0.016, camera, character.position, terrain, [], true);

    setRegionLabel(regions.sample(SPAWN_COVE_X, SPAWN_COVE_Z).label);
    setCoordsLabel(`${SPAWN_COVE_X}, ${SPAWN_COVE_Z}`);

    // Stage 4: Ecosystem Vegetation Distribution + Procedural 3D Grass + Staged Lazy Streaming
    const catalog = buildWorldAssetCatalog();
    const vegetation = new VegetationSystem(config, quality, catalog);
    vegetationRef.current = vegetation;
    scene.add(vegetation.root);

    const grass = new ProceduralGrassSystem(config, quality);
    grassRef.current = grass;
    scene.add(grass.root);
    // Populate sliding-ring 3D grass synchronously right away around spawn without waiting for GLTFs
    void grass.populate(terrain, regions, vegetation.colliderGrid, character.position);

    setProgress({
      stage: 'Populating 8-biome flora & streaming MegaKit models...',
      percent: 12,
      loadedAssets: 0,
      totalAssets: 1,
      instanceCount: 0,
      missingAssets: catalog.missingExpected,
      failedAssets: [],
      currentAsset: null,
      contextLost: false,
      fatalError: null,
    });

    let frameId = 0;

    const onContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);

      const active = vegetation.getCurrentLoadingAssets();
      const reason =
        active.length > 0
          ? `WebGL context lost while loading ${active.join(', ')}`
          : 'WebGL context lost during world rendering';
      console.error('[WorldView]', reason);
      if (!disposed) {
        setWorldError(reason);
        setProgress((prev) => ({
          ...prev,
          contextLost: true,
          fatalError: reason,
          currentAsset: active[0] ?? prev.currentAsset,
        }));
      }
    };

    const onContextRestored = () => {
      contextLost = false;
      if (!disposed) {
        setWorldError(null);
        setProgress((prev) => ({
          ...prev,
          contextLost: false,
          fatalError: null,
        }));
        // Cleanly rebuild WebGL buffers & restart render loop after GPU reset/sleep
        setConfig((prev) => ({ ...prev }));
      }
    };

    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener(
      'webglcontextrestored',
      onContextRestored,
    );

    vegetation
      .populate(terrain, regions, (nextProg) => {
        if (!disposed) setProgress(nextProg);
      })
      .then(() => {
        if (!disposed) {
          vegetation.updateLod(character.position.x, character.position.z);
          grass.update(0, character.position, vegetation.colliderGrid);
        }
        if (!disposed && !contextLost && !isSoftwareGl) {
          try {
            renderer.compile(scene, camera);
          } catch (compileErr) {
            const msg =
              compileErr instanceof Error
                ? compileErr.message
                : 'Shader compilation failure';
            console.error('[WorldView] Shader compile error:', compileErr);
            setWorldError(`GPU shader compile failure: ${msg}`);
          }
        }
      })
      .catch((err) => {
        if (disposed) return;
        const active = vegetation.getCurrentLoadingAssets();
        const baseMsg =
          err instanceof Error ? err.message : 'World population failed';
        const reason =
          active.length > 0
            ? `${baseMsg} (while loading ${active.join(', ')})`
            : baseMsg;
        console.error('[WorldView] World load failed:', err);
        setWorldError(reason);
        setProgress((prev) => ({
          ...prev,
          fatalError: reason,
          currentAsset: active[0] ?? prev.currentAsset,
        }));
      });

    // Desktop keyboard & mouse drag controls
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      waterAudio.unlock();
      if (
        ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(
          e.code,
        )
      ) {
        e.preventDefault();
      }
      character.setKey(e.code, true);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      character.setKey(e.code, false);
    };

    let mouseDragging = false;
    let lastMouseX = 0;
    let lastMouseY = 0;

    const onPointerDown = (e: PointerEvent) => {
      waterAudio.unlock();
      if (e.pointerType === 'touch') return;
      mouseDragging = true;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!mouseDragging || e.pointerType === 'touch') return;
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      camCtrl.rotateBy(dx, dy);
    };

    const onPointerUp = () => {
      mouseDragging = false;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camCtrl.adjustDistance(e.deltaY);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    const canvas = renderer.domElement;
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 1);
        const h = Math.max(entry.contentRect.height, 1);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    // Main simulation loop with software-WebGL afterDraw pacing
    const startTime = performance.now();
    let lastTime = startTime;
    let regionCheckTimer = 0;
    let prevSwimmingFlag = false;

    const afterDraw = (cb: () => void) => {
      if (disposed || contextLost) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync
        ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        : null;
      gl.flush();
      const poll = () => {
        if (disposed || contextLost) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync
          ? gl.getSyncParameter(sync, gl.SYNC_STATUS)
          : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed || contextLost || appPaused) return;
      const now = performance.now();
      const delta = Math.min((now - lastTime) / 1000, 0.08);
      const elapsedSec = (now - startTime) * 0.001;
      lastTime = now;

      character.update(
        delta,
        camCtrl.yaw,
        terrain,
        vegetation.colliderGrid,
        camCtrl.pitch,
        elapsedSec,
      );
      camCtrl.setWaterMode(character.isInWater);
      const swimFlag = character.isInWater;
      if (swimFlag !== prevSwimmingFlag) {
        prevSwimmingFlag = swimFlag;
        setIsSwimmingTouch(swimFlag);
      }

      camCtrl.update(
        delta,
        camera,
        character.position,
        terrain,
        vegetation.colliderGrid,
      );
      terrain.update(character.position.x, character.position.z);

      const uwState = underwater.update(delta, elapsedSec, camera.position);
      lighting.updateWaterAtmosphere(
        uwState.submersionBlend,
        uwState.cameraDepth,
        renderer,
      );
      terrain.updateShaderState(elapsedSec, uwState.submersionBlend);
      water.update(
        elapsedSec,
        lighting.currentFogColor,
        lighting.currentFogDensity,
        uwState.submersionBlend,
      );
      lighting.updateFollow(character.position);
      vegetation.updateLod(character.position.x, character.position.z);
      grass.update(elapsedSec, character.position, vegetation.colliderGrid);
      waterAudio.update(
        delta,
        elapsedSec,
        uwState.submersionBlend,
        character.nearWaterFactor,
        character.currentSpeed,
      );

      regionCheckTimer += delta;
      if (regionCheckTimer > 0.25) {
        regionCheckTimer = 0;
        const reg = regions.sample(character.position.x, character.position.z);
        setRegionLabel(reg.label);
        setCoordsLabel(
          `${Math.round(character.position.x)}, ${Math.round(character.position.z)}`,
        );
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    const scheduleTick = () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      if (disposed || contextLost || appPaused) return;
      lastTime = performance.now();
      if (isSoftwareGl) {
        frameId = window.setTimeout(tick, 16);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    const setSimulationPaused = (paused: boolean) => {
      if (disposed || appPaused === paused) return;
      appPaused = paused;
      waterAudio.setPaused(paused);
      if (paused) {
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
      } else {
        scheduleTick();
      }
    };

    const onVisibilityChange = () => {
      setSimulationPaused(document.hidden);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    let appStateHandle: PluginListenerHandle | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        setSimulationPaused(!isActive);
      }).then((listener) => {
        if (disposed) {
          void listener.remove();
        } else {
          appStateHandle = listener;
        }
      });
    }

    scheduleTick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (appStateHandle) {
        void appStateHandle.remove();
      }

      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      characterRef.current = null;
      cameraCtrlRef.current = null;
      cameraRef.current = null;
      lightingRef.current = null;
      terrainRef.current = null;
      regionsRef.current = null;
      vegetationRef.current = null;
      waterRef.current = null;
      waterAudioRef.current = null;
      grassRef.current = null;

      try {
        scene.remove(grass.root);
        grass.dispose();
        scene.remove(vegetation.root);
        vegetation.dispose();
      } finally {
        try {
          scene.remove(underwater.group);
          underwater.dispose();
          waterAudio.dispose();
          scene.remove(water.group);
          water.dispose();
          scene.remove(terrain.mesh);
          terrain.dispose();
          scene.remove(character.group);
          scene.remove(character.getShadowDisc());
          character.dispose();
          lighting.dispose(scene);
        } finally {
          renderer.dispose();
          if (canvas.parentNode === container) {
            container.removeChild(canvas);
          }
        }
      }
    };
  }, [config]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Slim Top Navigation & Waypoint Bar (outside the 3D canvas) */}
      <header className="relative z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-950 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onExitWorld}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Asset Library</span>
          </button>

          <div className="flex min-w-0 items-center gap-1.5 rounded-md bg-slate-900 px-2.5 py-1 text-xs">
            <Compass className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span className="truncate font-medium text-slate-100">
              {regionLabel}
            </span>
          </div>

          <span className="hidden shrink-0 rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-400 md:inline">
            ({coordsLabel})
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="hidden text-[11px] text-slate-400 xl:inline">
            WASD move • Space jump/up • C dive • Shift sprint • Drag look
          </span>

          <div className="relative">
            <button
              type="button"
              onClick={() => setWaypointsOpen((prev) => !prev)}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                waypointsOpen
                  ? 'border-emerald-600/60 bg-emerald-950/70 text-emerald-300'
                  : 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
              title="Travel to Island Landmarks"
            >
              <MapPin className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Landmarks</span>
            </button>

            {waypointsOpen && (
              <div className="absolute right-0 top-10 w-56 rounded-lg border border-slate-700 bg-slate-950 py-1 shadow-xl">
                {EXPLORE_WAYPOINTS.map((wp) => (
                  <button
                    key={wp.id}
                    type="button"
                    onClick={() => handleSelectWaypoint(wp)}
                    className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                  >
                    <span className="truncate">{wp.label}</span>
                    <span className="ml-2 font-mono text-[10px] text-slate-400">
                      {wp.x},{wp.z}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleResetSpawn}
            className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            title="Reset to Southern Spawn Cove"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Spawn</span>
          </button>

          <button
            type="button"
            onClick={handleToggleAudio}
            className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
              audioMuted
                ? 'border-slate-800 bg-slate-900 text-slate-400 hover:bg-slate-800'
                : 'border-cyan-600/50 bg-cyan-950/60 text-cyan-200 hover:bg-cyan-900/60'
            }`}
            title={audioMuted ? 'Unmute Water Audio' : 'Mute Water Audio'}
          >
            {audioMuted ? (
              <VolumeX className="h-3.5 w-3.5" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setTouchMode((prev) => !prev)}
            className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
              touchMode
                ? 'border-emerald-600/60 bg-emerald-950/70 text-emerald-300'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
            title="Toggle Mobile Touch Controls"
          >
            <Gamepad2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Touch</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
              settingsOpen
                ? 'border-emerald-600/60 bg-emerald-950/70 text-emerald-300'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Sliders className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">World Settings</span>
          </button>
        </div>
      </header>

      {/* Main World Stage + Optional Right World Settings Drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative min-w-0 flex-1 overflow-hidden">
          <div ref={mountRef} className="h-full w-full" />

          {/* Slim top-edge streaming bar only while assets stream in */}
          {progress.percent < 100 && !worldError && (
            <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col">
              <div className="h-1 w-full bg-slate-900/70">
                <div
                  className="h-full bg-emerald-500 transition-all duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
              <div className="mx-auto mt-2 rounded-md bg-slate-950/85 px-3 py-1 text-[11px] font-medium text-slate-200 shadow">
                {progress.stage} ({progress.percent}%)
              </div>
            </div>
          )}

          {/* Explicit WebGL / Asset Failure Alert Banner */}
          {(worldError ||
            progress.failedAssets.length > 0 ||
            progress.missingAssets.length > 0) && (
            <div className="absolute inset-x-3 top-3 z-20 mx-auto flex max-w-2xl items-start justify-between gap-3 rounded-lg border border-rose-500/60 bg-slate-950/95 px-3.5 py-2.5 text-xs text-rose-200 shadow-lg">
              <div className="flex min-w-0 items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <div className="min-w-0 space-y-0.5">
                  {worldError && (
                    <p className="font-semibold text-rose-100">{worldError}</p>
                  )}
                  {progress.failedAssets.length > 0 && (
                    <p className="break-words text-[11px] text-rose-300">
                      Failed assets: {progress.failedAssets.join(' | ')}
                    </p>
                  )}
                  {progress.missingAssets.length > 0 && (
                    <p className="break-words text-[11px] text-rose-300">
                      Missing assets: {progress.missingAssets.join(', ')}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev }))}
                className="shrink-0 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
              >
                Retry
              </button>
            </div>
          )}

          {touchMode && (
            <MobileControls
              isSwimming={isSwimmingTouch}
              onJoystickMove={(x, y) => {
                waterAudioRef.current?.unlock();
                characterRef.current?.setJoystick(x, y);
              }}
              onCameraRotate={(dx, dy) => {
                cameraCtrlRef.current?.rotateBy(dx, dy, 0.0065);
              }}
              onJump={() => {
                waterAudioRef.current?.unlock();
                characterRef.current?.triggerJump();
              }}
              onAscendChange={(held) => {
                waterAudioRef.current?.unlock();
                characterRef.current?.setTouchAscend(held);
              }}
              onDiveChange={(held) => {
                waterAudioRef.current?.unlock();
                characterRef.current?.setTouchDive(held);
              }}
            />
          )}
        </div>

        {settingsOpen && (
          <div className="h-full w-72 shrink-0 sm:w-80">
            <WorldSettingsPanel
              config={config}
              progress={progress}
              onApplyConfig={(next) => {
                setConfig(next);
              }}
              onSunChange={handleSunChange}
              onClose={() => setSettingsOpen(false)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
