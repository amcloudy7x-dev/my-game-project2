import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  cloneGltfScene,
  loadGltfWithCache,
  releaseCacheOwner,
} from '../services/assetCache';
import { thumbnailService } from '../services/thumbnailService';
import type {
  AnimationClipInfo,
  AssetRegistryEntry,
  AssetVerificationReport,
  CameraPreset,
  DependencyCheck,
  MaterialInspection,
  TextureInspection,
} from '../types/assetReport';

interface ModelViewportProps {
  asset: AssetRegistryEntry;
  showGrid: boolean;
  autoRotate: boolean;
  animPlaying: boolean;
  activeAnimIndex: number;
  cameraPreset: CameraPreset;
  presetTrigger: number;
  reloadTrigger: number;
  loadingProgressPercent: number | null;
  onReportChange: (report: AssetVerificationReport) => void;
}

const _targetPos = new THREE.Vector3();
const _targetLookAt = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  const probeCanvas = document.createElement('canvas');
  const gl = probeCanvas.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

function createGroundTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#55654e';
    ctx.fillRect(0, 0, size, size);

    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 6500; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 0.6 + rand() * 1.8;
      const shade = rand();
      ctx.fillStyle =
        shade > 0.65
          ? 'rgba(116, 134, 98, 0.2)'
          : shade > 0.3
            ? 'rgba(72, 86, 62, 0.22)'
            : 'rgba(56, 64, 48, 0.18)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.06,
      size / 2,
      size / 2,
      size * 0.48,
    );
    grad.addColorStop(0, 'rgba(14, 20, 14, 0.5)');
    grad.addColorStop(0.55, 'rgba(14, 20, 14, 0.2)');
    grad.addColorStop(1, 'rgba(14, 20, 14, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface SceneHandles {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  keyLight: THREE.DirectionalLight;
  gridHelper: THREE.GridHelper;
  contactShadowPlane: THREE.Mesh;
  modelRoot: THREE.Group;
  isSoftwareGl: boolean;
  maxAniso: number;
  requestRender: () => void;
  setPreset: (preset: CameraPreset, instant?: boolean) => void;
  setModelMetrics: (centerY: number, radius: number, footprint: number) => void;
  setAnimations: (
    root: THREE.Object3D,
    clips: THREE.AnimationClip[],
  ) => void;
  updatePlayback: (
    playing: boolean,
    clipIndex: number,
    autoRotate: boolean,
  ) => void;
}

export function ModelViewport({
  asset,
  showGrid,
  autoRotate,
  animPlaying,
  activeAnimIndex,
  cameraPreset,
  presetTrigger,
  reloadTrigger,
  loadingProgressPercent,
  onReportChange,
}: ModelViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const handlesRef = useRef<SceneHandles | null>(null);
  const onReportRef = useRef(onReportChange);
  onReportRef.current = onReportChange;

  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const animPlayingRef = useRef(animPlaying);
  animPlayingRef.current = animPlaying;
  const activeAnimIndexRef = useRef(activeAnimIndex);
  activeAnimIndexRef.current = activeAnimIndex;

  // Initialize persistent WebGL context and stage ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;

    const scene = new THREE.Scene();
    const skyColor = new THREE.Color(0xd5e0d9);
    scene.background = skyColor;
    scene.fog = new THREE.Fog(0xd5e0d9, 18, 48);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.02, 160);
    camera.position.set(2.4, 1.75, 2.7);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2),
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // Balanced outdoor daylight rig (avoids overexposing saturated textures)
    const hemiLight = new THREE.HemisphereLight(0xebf4ff, 0x4b5640, 0.78);
    hemiLight.position.set(0, 16, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.7);
    keyLight.position.set(5.5, 9.0, 4.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 36;
    keyLight.shadow.camera.left = -4;
    keyLight.shadow.camera.right = 4;
    keyLight.shadow.camera.top = 4;
    keyLight.shadow.camera.bottom = -4;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc8deff, 0.5);
    fillLight.position.set(-5.0, 3.5, 3.0);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xfff0d6, 0.55);
    rimLight.position.set(-2.0, 4.5, -5.5);
    scene.add(rimLight);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const groundTex = createGroundTexture(maxAniso);
    const groundGeo = new THREE.CircleGeometry(28, 64);
    const groundMat = new THREE.MeshStandardMaterial({
      map: groundTex,
      roughness: 0.94,
      metalness: 0.0,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.position.y = 0;
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);

    const gridHelper = new THREE.GridHelper(16, 32, 0x3b4d3f, 0x6f8072);
    gridHelper.position.y = 0.004;
    gridHelper.visible = showGridRef.current;
    const gridMats = Array.isArray(gridHelper.material)
      ? gridHelper.material
      : [gridHelper.material];
    for (const gm of gridMats) {
      gm.transparent = true;
      gm.opacity = 0.32;
      gm.polygonOffset = true;
      gm.polygonOffsetFactor = -1;
      gm.polygonOffsetUnits = -1;
    }
    scene.add(gridHelper);

    const contactShadowTex = createContactShadowTexture();
    const contactShadowGeo = new THREE.PlaneGeometry(1, 1);
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.6,
    });
    const contactShadowPlane = new THREE.Mesh(
      contactShadowGeo,
      contactShadowMat,
    );
    contactShadowPlane.rotation.x = -Math.PI / 2;
    contactShadowPlane.position.y = 0.002;
    scene.add(contactShadowPlane);

    const modelRoot = new THREE.Group();
    scene.add(modelRoot);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.autoRotate = !isSoftwareGl && autoRotateRef.current;
    controls.autoRotateSpeed = 1.6;
    controls.minDistance = 0.35;
    controls.maxDistance = 30;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.target.set(0, 0.75, 0);
    controls.update();

    let modelCenterY = 0.75;
    let modelRadius = 1.25;
    let transitionActive = false;

    let mixer: THREE.AnimationMixer | null = null;
    let currentClips: THREE.AnimationClip[] = [];
    let activeAction: THREE.AnimationAction | null = null;
    let currentAnimIdx = 0;

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;
    let lastTime = performance.now();

    const computePresetPose = (preset: CameraPreset) => {
      const dist = Math.max(modelRadius * 2.25, 0.8);
      switch (preset) {
        case 'front':
          _targetPos.set(0, modelCenterY + dist * 0.25, dist);
          _targetLookAt.set(0, modelCenterY, 0);
          break;
        case 'top':
          _targetPos.set(0.01, modelCenterY + dist * 1.3, dist * 0.22);
          _targetLookAt.set(0, modelCenterY * 0.5, 0);
          break;
        case 'detail':
          _targetPos.set(dist * 0.5, modelCenterY + dist * 0.2, dist * 0.54);
          _targetLookAt.set(0, modelCenterY + modelRadius * 0.08, 0);
          break;
        case 'hero':
        default:
          _targetPos.set(dist * 0.76, modelCenterY + dist * 0.42, dist * 0.86);
          _targetLookAt.set(0, modelCenterY, 0);
          break;
      }
    };

    const afterDraw = (cb: () => void) => {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync
        ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        : null;
      gl.flush();
      const poll = () => {
        if (disposed) {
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

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        if (disposed) return;
        const delta = Math.min((now - lastTime) / 1000, 0.1);
        lastTime = now;
        renderDirty = false;

        let needsMoreFrames = false;

        if (mixer && animPlayingRef.current && currentClips.length > 0) {
          mixer.update(delta);
          needsMoreFrames = true;
        }

        if (transitionActive) {
          if (isSoftwareGl) {
            camera.position.copy(_targetPos);
            controls.target.copy(_targetLookAt);
            transitionActive = false;
          } else {
            const lambda = 7.5;
            camera.position.x = THREE.MathUtils.damp(
              camera.position.x,
              _targetPos.x,
              lambda,
              delta,
            );
            camera.position.y = THREE.MathUtils.damp(
              camera.position.y,
              _targetPos.y,
              lambda,
              delta,
            );
            camera.position.z = THREE.MathUtils.damp(
              camera.position.z,
              _targetPos.z,
              lambda,
              delta,
            );
            controls.target.x = THREE.MathUtils.damp(
              controls.target.x,
              _targetLookAt.x,
              lambda,
              delta,
            );
            controls.target.y = THREE.MathUtils.damp(
              controls.target.y,
              _targetLookAt.y,
              lambda,
              delta,
            );
            controls.target.z = THREE.MathUtils.damp(
              controls.target.z,
              _targetLookAt.z,
              lambda,
              delta,
            );
            if (
              camera.position.distanceTo(_targetPos) < 0.005 &&
              controls.target.distanceTo(_targetLookAt) < 0.005
            ) {
              camera.position.copy(_targetPos);
              controls.target.copy(_targetLookAt);
              transitionActive = false;
            } else {
              needsMoreFrames = true;
            }
          }
        }

        const dampingMoved = controls.update();
        if (
          (dampingMoved || (controls.autoRotate && !isSoftwareGl)) &&
          !isSoftwareGl
        ) {
          needsMoreFrames = true;
        }

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsMoreFrames) {
            requestRender();
          }
        };

        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      });
    };

    controls.addEventListener('change', requestRender);
    controls.addEventListener('start', () => {
      transitionActive = false;
    });

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 1);
        const h = Math.max(entry.contentRect.height, 1);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    resizeObserver.observe(container);

    handlesRef.current = {
      scene,
      camera,
      renderer,
      controls,
      keyLight,
      gridHelper,
      contactShadowPlane,
      modelRoot,
      isSoftwareGl,
      maxAniso,
      requestRender,
      setPreset: (preset: CameraPreset, instant = false) => {
        computePresetPose(preset);
        if (instant || isSoftwareGl) {
          camera.position.copy(_targetPos);
          controls.target.copy(_targetLookAt);
          controls.update();
          transitionActive = false;
        } else {
          transitionActive = true;
        }
        requestRender();
      },
      setModelMetrics: (centerY: number, radius: number, footprint: number) => {
        modelCenterY = centerY;
        modelRadius = radius;
        controls.minDistance = Math.max(radius * 0.45, 0.25);
        controls.maxDistance = Math.max(radius * 9, 12);

        const shadowBound = Math.max(radius * 1.6, 2.5);
        keyLight.shadow.camera.left = -shadowBound;
        keyLight.shadow.camera.right = shadowBound;
        keyLight.shadow.camera.top = shadowBound;
        keyLight.shadow.camera.bottom = -shadowBound;
        keyLight.shadow.camera.updateProjectionMatrix();

        contactShadowPlane.scale.set(footprint, footprint, 1);
      },
      setAnimations: (root: THREE.Object3D, clips: THREE.AnimationClip[]) => {
        mixer?.stopAllAction();
        mixer = clips.length > 0 ? new THREE.AnimationMixer(root) : null;
        currentClips = clips;
        activeAction = null;
        currentAnimIdx = Math.min(
          activeAnimIndexRef.current,
          Math.max(clips.length - 1, 0),
        );
        if (mixer && clips[currentAnimIdx]) {
          activeAction = mixer.clipAction(clips[currentAnimIdx]);
          if (animPlayingRef.current) {
            activeAction.play();
          }
        }
      },
      updatePlayback: (
        playing: boolean,
        clipIndex: number,
        rotate: boolean,
      ) => {
        controls.autoRotate = !isSoftwareGl && rotate;
        if (mixer && currentClips.length > 0) {
          const safeIdx = Math.min(clipIndex, currentClips.length - 1);
          if (safeIdx !== currentAnimIdx || !activeAction) {
            activeAction?.stop();
            currentAnimIdx = safeIdx;
            activeAction = mixer.clipAction(currentClips[safeIdx]);
            if (playing) activeAction.play();
          }
          if (activeAction) {
            activeAction.paused = !playing;
            if (playing && !activeAction.isRunning()) {
              activeAction.play();
            }
          }
        }
        requestRender();
      },
    };

    requestRender();

    return () => {
      disposed = true;
      handlesRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      mixer?.stopAllAction();

      groundGeo.dispose();
      groundMat.dispose();
      groundTex.dispose();
      contactShadowGeo.dispose();
      contactShadowMat.dispose();
      contactShadowTex.dispose();
      gridHelper.dispose();
      envTarget.dispose();

      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Sync grid visibility
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    h.gridHelper.visible = showGrid;
    h.requestRender();
  }, [showGrid]);

  // Sync animation playback & auto-rotate
  useEffect(() => {
    const h = handlesRef.current;
    if (!h) return;
    h.updatePlayback(animPlaying, activeAnimIndex, autoRotate);
  }, [animPlaying, activeAnimIndex, autoRotate]);

  // Trigger camera preset transition
  useEffect(() => {
    if (presetTrigger === 0) return;
    handlesRef.current?.setPreset(cameraPreset, false);
  }, [cameraPreset, presetTrigger]);

  // Load selected asset lazily (using shared LRU cache)
  useEffect(() => {
    const handles = handlesRef.current;
    if (!handles) return;

    let cancelled = false;
    const loadStartTime = performance.now();
    const errors: string[] = [];
    const warnings: string[] = [];

    const dependencyMap = new Map<string, DependencyCheck>();
    dependencyMap.set(asset.url, {
      uri: asset.fileName,
      resolvedUrl: asset.url,
      kind: asset.format,
      status: 'pending',
    });

    for (const dep of asset.dependencies) {
      dependencyMap.set(dep.resolvedUrl, {
        uri: dep.uri,
        resolvedUrl: dep.resolvedUrl,
        kind: dep.kind,
        status: dep.exists ? 'pending' : 'error',
        detail: dep.exists
          ? `${(dep.sizeBytes / 1024).toFixed(1)} KB`
          : 'Missing on disk',
      });
      if (!dep.exists) {
        errors.push(`Missing dependency on disk: ${dep.uri}`);
      }
    }

    if (asset.parseError) {
      errors.push(`GLTF parse error: ${asset.parseError}`);
    }

    // Clear previous model clone from stage immediately (cached resources remain in LRU cache)
    while (handles.modelRoot.children.length > 0) {
      const child = handles.modelRoot.children[0];
      handles.modelRoot.remove(child);
    }
    handles.setAnimations(handles.modelRoot, []);
    handles.requestRender();

    let bytesLoaded = 0;
    let bytesTotal = asset.totalSizeBytes;
    let loadedItems = 0;
    let totalItems = Math.max(1 + asset.dependencies.length, 1);

    const emitReport = (partial: Partial<AssetVerificationReport>) => {
      if (cancelled) return;
      onReportRef.current({
        status: partial.status ?? 'loading',
        requestedPath: asset.relativePath,
        resolvedPath: asset.relativePath,
        progressPercent: partial.progressPercent ?? 0,
        loadedItems: partial.loadedItems ?? loadedItems,
        totalItems: partial.totalItems ?? totalItems,
        bytesLoaded: partial.bytesLoaded ?? bytesLoaded,
        bytesTotal: partial.bytesTotal ?? bytesTotal,
        loadTimeMs: partial.loadTimeMs ?? null,
        fromCache: partial.fromCache ?? false,
        generator: partial.generator ?? null,
        gltfVersion: partial.gltfVersion ?? null,
        meshCount: partial.meshCount ?? asset.meshCount,
        vertexCount: partial.vertexCount ?? 0,
        triangleCount: partial.triangleCount ?? 0,
        boundingBox: partial.boundingBox ?? asset.estimatedBounds,
        dependencies: Array.from(dependencyMap.values()),
        materials: partial.materials ?? [],
        textures: partial.textures ?? [],
        animations: partial.animations ?? [],
        warnings: [...warnings],
        errors: [...errors],
      });
    };

    emitReport({ status: 'loading', progressPercent: 5 });

    // Pause background thumbnails under viewport holder so the selected model gets priority
    const ownerId = `model-viewport-${asset.id}-${reloadTrigger}-${Date.now()}`;
    thumbnailService.pause('model-viewport');

    loadGltfWithCache(
      asset.url,
      {
        onStart: (_url, loaded, total) => {
          loadedItems = loaded;
          totalItems = Math.max(total, totalItems);
          emitReport({
            status: 'loading',
            loadedItems,
            totalItems,
            progressPercent: Math.round((loadedItems / totalItems) * 100),
          });
        },
        onManagerProgress: (url, loaded, total) => {
          loadedItems = loaded;
          totalItems = Math.max(total, totalItems);
          const dep = dependencyMap.get(url);
          if (dep && dep.status === 'pending') {
            dep.status = 'loaded';
          }
          emitReport({
            status: 'loading',
            loadedItems,
            totalItems,
            progressPercent: Math.min(
              95,
              Math.round((loadedItems / totalItems) * 100),
            ),
          });
        },
        onManagerError: (url) => {
          const dep = dependencyMap.get(url);
          if (dep) {
            dep.status = 'error';
            dep.detail = 'Failed to fetch (404 / network)';
          }
          const msg = `Failed to load dependency: ${url}`;
          if (!errors.includes(msg)) errors.push(msg);
        },
        onProgress: (evt) => {
          bytesLoaded = evt.loaded;
          bytesTotal = evt.total || bytesTotal;
          const pct =
            bytesTotal > 0
              ? Math.min(95, Math.round((bytesLoaded / bytesTotal) * 100))
              : Math.min(95, Math.round((loadedItems / totalItems) * 100));
          emitReport({
            status: 'loading',
            progressPercent: pct,
            bytesLoaded,
            bytesTotal,
          });
        },
      },
      {
        bypassCache: reloadTrigger > 0,
        ownerId,
      },
    )
      .then(({ entry, fromCache }) => {
        if (cancelled) return;

        const { gltf } = entry;
        const model = cloneGltfScene(gltf);

        const json = gltf.parser?.json as
          | { asset?: { generator?: string; version?: string } }
          | undefined;

        let meshCount = 0;
        let vertexCount = 0;
        let triangleCount = 0;
        const materialsSeen = new Map<THREE.Material, MaterialInspection>();
        const texturesSeen = new Map<THREE.Texture, TextureInspection>();

        const inspectTexture = (
          tex: THREE.Texture | null | undefined,
          fallbackName: string,
        ) => {
          if (!tex || texturesSeen.has(tex)) return;
          const img = tex.image as
            | (HTMLImageElement & { width?: number; height?: number })
            | ImageBitmap
            | undefined;
          const w = img
            ? ('naturalWidth' in img ? img.naturalWidth : img.width) ?? 0
            : 0;
          const h = img
            ? ('naturalHeight' in img ? img.naturalHeight : img.height) ?? 0
            : 0;
          const valid = w > 0 && h > 0;
          const srcUri =
            img && 'src' in img && typeof img.src === 'string'
              ? img.src.replace(window.location.origin, '')
              : tex.name || fallbackName;

          if (!valid) {
            errors.push(
              `Texture "${tex.name || fallbackName}" failed to decode or has 0x0 dimensions.`,
            );
          }

          for (const dep of dependencyMap.values()) {
            if (
              dep.kind === 'texture' &&
              (srcUri.endsWith(dep.uri) || dep.uri === tex.name)
            ) {
              dep.status = valid ? 'loaded' : 'error';
              dep.detail = valid ? `${w}×${h} px` : 'Invalid image data';
            }
          }

          if (tex.anisotropy < handles.maxAniso) {
            tex.anisotropy = handles.maxAniso;
          }

          texturesSeen.set(tex, {
            name: tex.name || fallbackName,
            uri: srcUri,
            width: w,
            height: h,
            colorSpace: tex.colorSpace || 'none',
            valid,
          });
        };

        model.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            meshCount += 1;
            child.castShadow = true;
            child.receiveShadow = true;

            const geo = child.geometry;
            if (geo) {
              const posAttr = geo.getAttribute('position');
              if (posAttr) vertexCount += posAttr.count;
              if (geo.index) {
                triangleCount += Math.floor(geo.index.count / 3);
              } else if (posAttr) {
                triangleCount += Math.floor(posAttr.count / 3);
              }
            }

            const mats = Array.isArray(child.material)
              ? child.material
              : [child.material];

            for (const mat of mats) {
              if (!mat) continue;
              if (!materialsSeen.has(mat)) {
                const std = mat as THREE.MeshStandardMaterial;
                materialsSeen.set(mat, {
                  name: mat.name || 'Unnamed Material',
                  type: mat.type,
                  transparent: mat.transparent,
                  alphaTest: mat.alphaTest ?? 0,
                  doubleSided: mat.side === THREE.DoubleSide,
                  vertexColors: Boolean(mat.vertexColors),
                  roughness:
                    typeof std.roughness === 'number' ? std.roughness : null,
                  metalness:
                    typeof std.metalness === 'number' ? std.metalness : null,
                  hasBaseColorMap: Boolean(std.map),
                  hasNormalMap: Boolean(std.normalMap),
                });

                if (std.map) inspectTexture(std.map, 'baseColorMap');
                if (std.normalMap) inspectTexture(std.normalMap, 'normalMap');
                if (std.roughnessMap)
                  inspectTexture(std.roughnessMap, 'roughnessMap');
                if (std.metalnessMap)
                  inspectTexture(std.metalnessMap, 'metalnessMap');
                if (std.alphaMap) inspectTexture(std.alphaMap, 'alphaMap');
              }
            }
          }
        });

        // Mark all existing dependencies as loaded if not errored
        for (const dep of dependencyMap.values()) {
          if (dep.status === 'pending') {
            dep.status = 'loaded';
          }
        }

        // Ground model flush at y = 0 and center X/Z
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());

        model.position.set(-center.x, -box.min.y, -center.z);
        handles.modelRoot.add(model);

        const sphere = box.getBoundingSphere(new THREE.Sphere());
        const radius = Math.max(sphere.radius, 0.35);
        const footprint = Math.max(size.x, size.z, 0.45) * 1.2;

        handles.setModelMetrics(size.y * 0.48, radius, footprint);
        handles.setPreset('hero', true);

        const clips = gltf.animations ?? [];
        const animInfo: AnimationClipInfo[] = clips.map((clip, i) => ({
          name: clip.name || `Clip ${i + 1}`,
          duration: Number(clip.duration.toFixed(2)),
          tracks: clip.tracks.length,
        }));
        handles.setAnimations(model, clips);

        if (!handles.isSoftwareGl) {
          handles.renderer.compile(handles.scene, handles.camera);
        }
        handles.requestRender();

        const loadTimeMs = Math.round(performance.now() - loadStartTime);

        emitReport({
          status: errors.length > 0 ? 'error' : 'loaded',
          progressPercent: 100,
          loadedItems: totalItems,
          totalItems,
          bytesLoaded: bytesTotal || entry.bytesLoaded,
          bytesTotal,
          loadTimeMs,
          fromCache,
          generator: json?.asset?.generator ?? null,
          gltfVersion: json?.asset?.version ?? null,
          meshCount,
          vertexCount,
          triangleCount,
          boundingBox: {
            width: Number(size.x.toFixed(3)),
            height: Number(size.y.toFixed(3)),
            depth: Number(size.z.toFixed(3)),
          },
          materials: Array.from(materialsSeen.values()),
          textures: Array.from(texturesSeen.values()),
          animations: animInfo,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        const message =
          err instanceof Error
            ? err.message
            : typeof err === 'string'
              ? err
              : 'Unknown GLTFLoader error';
        if (!errors.includes(message)) errors.push(message);
        const gltfDep = dependencyMap.get(asset.url);
        if (gltfDep) {
          gltfDep.status = 'error';
          gltfDep.detail = message;
        }
        emitReport({
          status: 'error',
          loadTimeMs: Math.round(performance.now() - loadStartTime),
        });
      })
      .finally(() => {
        thumbnailService.resume('model-viewport');
      });

    return () => {
      cancelled = true;
      thumbnailService.resume('model-viewport');
      releaseCacheOwner(ownerId);
    };
  }, [asset, reloadTrigger]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={mountRef} className="h-full w-full" />
      {/* Thin top-edge loading progress bar only (never overlaps the 3D model) */}
      {loadingProgressPercent !== null && loadingProgressPercent < 100 && (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-1 bg-slate-900/60">
          <div
            className="h-full bg-emerald-500 transition-all duration-150"
            style={{ width: `${loadingProgressPercent}%` }}
          />
        </div>
      )}
    </div>
  );
}
